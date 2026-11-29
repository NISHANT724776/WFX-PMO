"""The working-day utility: weekends, holidays, grace days, a holiday on go-live, start equal to end, cross-year ranges, merge rules."""
from datetime import date
from types import SimpleNamespace as NS

import pytest

from app.core import workdays as wd

WEEKEND = frozenset({5, 6})
PLAIN = wd.WorkCal(WEEKEND, {})
# 2026: 1 Jan is a Thursday; 2 Jan Friday; 5 Jan Monday. 25 Dec is a Friday, 28 Dec Monday.
FRI, SAT, SUN, MON, TUE, WED = date(2026, 1, 2), date(2026, 1, 3), date(2026, 1, 4), date(2026, 1, 5), date(2026, 1, 6), date(2026, 1, 7)


def cal(*holidays, offs=WEEKEND):
    return wd.WorkCal(offs, {d: ("PUBLIC", "H") for d in holidays})


def test_weekdays_are_working_and_weekends_are_not():
    assert wd.is_working_day(FRI, PLAIN) and not wd.is_working_day(SAT, PLAIN) and not wd.is_working_day(SUN, PLAIN) and wd.is_working_day(MON, PLAIN)


def test_add_working_days_skips_weekends():
    assert wd.add_working_days(FRI, 1, PLAIN) == MON
    assert wd.add_working_days(FRI, 5, PLAIN) == date(2026, 1, 9)
    assert wd.add_working_days(SAT, 1, PLAIN) == MON  # starting on a weekend
    assert wd.add_working_days(MON, 0, PLAIN) == MON and wd.add_working_days(SAT, 0, PLAIN) == SAT
    assert wd.add_working_days(MON, -1, PLAIN) == FRI
    assert wd.add_working_days(TUE, -2, PLAIN) == FRI


def test_holidays_are_skipped_too():
    c = cal(MON)
    assert wd.add_working_days(FRI, 1, c) == TUE
    assert not wd.is_working_day(MON, c)
    assert wd.next_working_day(FRI, c) == TUE
    assert wd.add_working_days(FRI, 2, cal(MON, TUE)) == date(2026, 1, 8)  # Mon and Tue are holidays: Wed is the first, Thu the second


def test_working_days_between_is_half_open_and_signed():
    fri2 = date(2026, 1, 9)  # the following Friday
    assert wd.working_days_between(MON, MON, PLAIN) == 0  # start equal to end
    assert wd.working_days_between(FRI, MON, PLAIN) == 1
    assert wd.working_days_between(MON, fri2, PLAIN) == 4  # Tue, Wed, Thu, Fri
    assert wd.working_days_between(MON, date(2026, 1, 12), PLAIN) == 5
    assert wd.working_days_between(fri2, MON, PLAIN) == -4  # an earlier end is negative
    assert wd.working_days_between(FRI, MON, cal(MON)) == 0  # the Monday is a holiday


def test_add_and_between_agree():
    for n in range(0, 40):
        d = wd.add_working_days(date(2026, 3, 13), n, cal(date(2026, 3, 17), date(2026, 4, 3)))
        assert wd.working_days_between(date(2026, 3, 13), d, cal(date(2026, 3, 17), date(2026, 4, 3))) == n


def test_count_working_days_is_inclusive():
    assert wd.count_working_days(MON, MON, PLAIN) == 1  # start equal to end, a working day
    assert wd.count_working_days(SAT, SAT, PLAIN) == 0  # start equal to end, a weekend
    assert wd.count_working_days(MON, date(2026, 1, 9), PLAIN) == 5
    assert wd.count_working_days(FRI, MON, PLAIN) == 2
    assert wd.count_working_days(MON, date(2026, 1, 9), cal(WED)) == 4
    assert wd.count_working_days(MON, date(2026, 1, 9), PLAIN) == 5 and wd.count_working_days(date(2026, 1, 9), MON, PLAIN) == 0  # an end before the start counts nothing


def test_cross_year_range_and_a_holiday_on_go_live():
    c = cal(date(2026, 12, 25), date(2027, 1, 1))
    assert wd.count_working_days(date(2026, 12, 21), date(2027, 1, 8), c) == 13  # 15 weekdays between 21 Dec and 8 Jan, minus 25 Dec and 1 Jan
    start, golive = date(2026, 12, 24), date(2026, 12, 25)  # go-live falls on a holiday
    assert not wd.is_working_day(golive, c)
    assert wd.count_working_days(start, golive, c) == 1
    assert wd.add_working_days(date(2026, 12, 24), 1, c) == date(2026, 12, 28)  # the 25th (holiday), 26th and 27th (weekend) are skipped
    assert wd.add_working_days(date(2026, 12, 30), 2, c) == date(2027, 1, 4)  # 31 Dec, then 1 Jan holiday, 2-3 Jan weekend


def test_grace_days_are_working_days():
    c = cal(MON)
    # target Friday, 2 grace working days over a weekend and a holiday Monday: threshold is Wednesday
    assert wd.calculate_delay(date(2026, 1, 7), FRI, 2, c)["working_day_delay"] == 0
    r = wd.calculate_delay(date(2026, 1, 9), FRI, 2, c)  # Friday: two working days after the Wednesday threshold (Thu, Fri)
    assert r["working_day_delay"] == 2 and r["threshold"] == date(2026, 1, 7)
    assert r["calendar_day_delay"] == 2


def test_calculate_delay_returns_both_numbers_and_is_never_negative():
    r = wd.calculate_delay(date(2026, 1, 12), FRI, 0, PLAIN)  # Friday 2 Jan to Monday 12 Jan: 6 working days, 10 calendar days
    assert r["working_day_delay"] == 6 and r["calendar_day_delay"] == 10
    assert wd.calculate_delay(FRI, date(2026, 1, 12), 0, PLAIN) == {"working_day_delay": 0, "calendar_day_delay": 0, "threshold": date(2026, 1, 12)}  # early
    assert wd.calculate_delay(MON, FRI, 0, PLAIN)["working_day_delay"] == 1 and wd.calculate_delay(MON, FRI, 0, PLAIN)["calendar_day_delay"] == 3
    assert wd.calculate_delay(FRI, FRI, 3, PLAIN)["working_day_delay"] == 0  # on time


def test_merge_rules_apply_only_what_belongs_to_the_project():
    rows = [NS(date=date(2026, 3, 2), name="Public", type="PUBLIC", customer_id=None, location_id=None, project_id=None),
            NS(date=date(2026, 3, 3), name="Cust A", type="CUSTOMER", customer_id="A", location_id=None, project_id=None),
            NS(date=date(2026, 3, 4), name="Cust B", type="CUSTOMER", customer_id="B", location_id=None, project_id=None),
            NS(date=date(2026, 3, 5), name="Loc 1", type="LOCATION", customer_id=None, location_id="L1", project_id=None),
            NS(date=date(2026, 3, 6), name="Loc 2", type="LOCATION", customer_id=None, location_id="L2", project_id=None),
            NS(date=date(2026, 3, 9), name="Proj P", type="PROJECT", customer_id=None, location_id=None, project_id="P"),
            NS(date=date(2026, 3, 10), name="Proj Q", type="PROJECT", customer_id=None, location_id=None, project_id="Q")]
    c = wd.merge([5, 6], rows, customer_id="A", location_ids=["L1"], project_id="P")
    assert set(c.holidays) == {date(2026, 3, 2), date(2026, 3, 3), date(2026, 3, 5), date(2026, 3, 9)}
    assert wd.merge([5, 6], rows).holidays.keys() == {date(2026, 3, 2)}  # no context: public holidays only
    assert wd.day_type(date(2026, 3, 3), c) == ("CUSTOMER", "Cust A") and wd.day_type(date(2026, 3, 7), c) == ("WEEKLY_OFF", None) and wd.day_type(date(2026, 3, 11), c) == ("WORKING", None)


def test_a_holiday_on_a_weekend_and_precedence():
    rows = [NS(date=SAT, name="Public on Saturday", type="PUBLIC", customer_id=None, location_id=None, project_id=None),
            NS(date=MON, name="Cust", type="CUSTOMER", customer_id="A", location_id=None, project_id=None),
            NS(date=MON, name="Pub", type="PUBLIC", customer_id=None, location_id=None, project_id=None)]
    c = wd.merge([5, 6], rows, customer_id="A")
    assert wd.day_type(SAT, c)[0] == "PUBLIC"  # a holiday wins over the weekly off in the day type
    assert wd.day_type(MON, c) == ("PUBLIC", "Pub")  # public outranks customer when both fall on a day


def test_other_weekly_offs_and_the_all_days_off_guard():
    friday_saturday = wd.WorkCal(frozenset({4, 5}), {})  # a Middle-East style week
    assert wd.add_working_days(date(2026, 1, 1), 1, friday_saturday) == SUN  # Thursday -> Sunday
    assert wd.count_working_days(MON, date(2026, 1, 11), friday_saturday) == 5
    with pytest.raises(ValueError):
        wd.WorkCal(frozenset(range(7)), {})
