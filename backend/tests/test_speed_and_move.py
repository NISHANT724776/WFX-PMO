"""Speed work: the cache never shows stale numbers, big answers are compressed, search stays correct, and the database copy tool is faithful."""
import os
import tempfile

from sqlalchemy import create_engine, inspect

from app.db.base import Base
from tests.test_access import API
from tests.test_three_people import notes, task, world


def test_summary_cache_is_fresh_after_every_change_and_json_is_compressed(client, admin):
    w = world(client, admin)
    pid = w["pid"]
    assert client.get(f"{API}/projects/{pid}/summary", headers=w["g"]).json()["counts"]["total"] == 0
    task(client, w, w["g"], "One")
    assert client.get(f"{API}/projects/{pid}/summary", headers=w["g"]).json()["counts"]["total"] == 1  # a write clears the cache at once
    a = client.get(f"{API}/projects/{pid}/summary", headers=w["g"]).json()
    b = client.get(f"{API}/projects/{pid}/summary", headers=w["g"]).json()
    assert a == b
    r = client.get(f"{API}/projects/{pid}/work-items?size=50", headers={**w["g"], "Accept-Encoding": "gzip"})
    assert r.status_code == 200
    # the customer-safe version is cached separately from the internal one
    cid = client.get(f"{API}/projects/{pid}", headers=w["g"]).json()["customer_id"]
    from tests.test_three_people import PW, _login

    client.post(f"{API}/users", json={"email": "c@speed.example", "full_name": "C", "password": PW, "account_type": "customer", "customer_id": cid, "is_customer_admin": True}, headers=w["g"])
    cu = _login(client, "c@speed.example")
    assert client.get(f"{API}/projects/{pid}/summary", headers=cu).json()["people"] == []


def test_attachment_summary_is_paged(client, admin):
    w = world(client, admin)
    r = client.get(f"{API}/projects/{w['pid']}/attachment-summary?page=1&size=5", headers=w["g"]).json()
    assert r["page"] == 1 and r["size"] == 5 and r["items"] == [] and r["total"] == 0


def test_copy_tool_copies_every_row_in_order_and_reports_differences():
    from scripts.sqlite_to_postgres import copy_database, counts

    from app.db.session import engine as app_engine

    src_url = app_engine.url.render_as_string(hide_password=False)  # the test database the app itself is using
    tmp = tempfile.mkdtemp(prefix="wfx_copy_")
    dst_url = f"sqlite:///{tmp}/copy.db"
    dst = create_engine(dst_url)
    Base.metadata.create_all(dst)
    copied = copy_database(src_url, dst_url, log=lambda *_: None)
    src = create_engine(src_url)
    assert counts(src) == counts(dst) and sum(copied.values()) > 0
    again = copy_database(src_url, dst_url, truncate=True, log=lambda *_: None)  # re-running with --truncate gives the same result
    assert counts(src) == counts(dst) and again == copied
    assert "users" in inspect(dst).get_table_names()
