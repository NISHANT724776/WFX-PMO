"""Makes three test workbooks with made-up values (no Tegra data) for trying Smart Import:

  A  Test_A_Tracker_Style_Marlowe.xlsx          a tracker-style workbook like the Tegra Tracker (master sheet with products + other tabs)
                                                -> use "Convert a tracker workbook", review the Users sheet, then "Full setup"
  B  Test_B_Full_Setup_Northwind.xlsx           the fresh Full-setup layout, every sheet filled (people, calendar, plan, rules, approvals, grids ...) -> upload straight to "Full setup"
  C  Test_C_Teggra_Layout_Orchid.xlsx           the Teggra plan layout (Detailed Project Plan-A) plus customer, users and project -> upload straight to "Full setup"

    python -m scripts.make_test_data ../docs/test-data
"""
import os
import sys
from datetime import date, timedelta

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill

NAVY = PatternFill("solid", fgColor="231C4F")


def _sheet(wb, name, rows, hidden=False):
    ws = wb.create_sheet(name)
    for r in rows:
        ws.append(r)
    if hidden:
        ws.sheet_state = "hidden"
    return ws


def _head(ws, row=1):
    for c in ws[row]:
        if c.value is not None:
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = NAVY
            c.alignment = Alignment(wrap_text=True, vertical="center")
    for i, col in enumerate(ws.columns, 1):
        w = max((len(str(c.value)) for c in col[:50] if c.value is not None), default=8)
        ws.column_dimensions[openpyxl.utils.get_column_letter(i)].width = min(max(w + 2, 10), 44)


def d(y, m, dd):
    return date(y, m, dd)


# ---------------------------------------------------------------------------------------------------------------------------- A
def tracker_style(path: str) -> None:
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    ms = wb.create_sheet("Master Sheet")
    ms.append(["Marlowe Project Tracker", None, None, "PLM", None, "ERP", None, "CRM", None])
    ms.merge_cells("D1:E1")
    ms.merge_cells("F1:G1")
    ms.merge_cells("H1:I1")
    ms.append(["Events", "Responsibility", "SPOC", "Planned Date", "Actual Date", "Planned Date2", "Actual Date2", "Planned Date3", "Actual Date3"])
    ev = [
        ("Discovery Workshops", "WFX", "Priya S", [(d(2027, 1, 12), d(2027, 1, 14)), (d(2027, 1, 12), d(2027, 1, 14)), (d(2027, 1, 19), d(2027, 1, 21))]),
        ("Requirements Submission", "WFX", "Priya S", [(d(2027, 2, 5), d(2027, 2, 5)), (d(2027, 2, 5), d(2027, 2, 8)), (d(2027, 2, 12), None)]),
        ("Requirements Sign off", "Marlowe", "Neha K", [(d(2027, 2, 19), d(2027, 2, 24)), (d(2027, 2, 19), None), (d(2027, 2, 26), None)]),
        ("Design - Prototype Build", "WFX", "Rohan M", [(d(2027, 3, 12), None), (d(2027, 3, 19), None), (d(2027, 3, 26), None)]),
        ("Design - Prototype Review", "Marlowe", "Neha K", [(d(2027, 3, 26), None), (d(2027, 4, 2), None), (d(2027, 4, 9), None)]),
        ("Build - Development", "WFX", "Rohan M + Meena T", [(d(2027, 4, 30), None), (d(2027, 5, 14), None), (d(2027, 5, 28), None)]),
        ("Build - QA", "WFX", "Meena T", [(d(2027, 5, 14), None), (d(2027, 5, 28), None), (d(2027, 6, 11), None)]),
        ("Training Sessions", "WFX", "Priya S", [(d(2027, 6, 18), None), (d(2027, 6, 18), None), (d(2027, 6, 25), None)]),
        ("UAT Execution", "Marlowe", "Neha K", [(d(2027, 7, 9), None), (d(2027, 7, 9), None), (d(2027, 7, 16), None)]),
        ("UAT Sign off", "Marlowe", "Neha K", [(d(2027, 7, 23), None), (d(2027, 7, 23), None), (d(2027, 7, 30), None)]),
        ("Go-Live Readiness", "WFX", "Priya S", [(d(2027, 8, 6), None), (d(2027, 8, 6), None), (d(2027, 8, 13), None)]),
        ("Go-Live", "WFX", "Priya S + Rohan M", [(d(2027, 8, 20), None), (d(2027, 8, 20), None), (d(2027, 8, 27), None)]),
    ]
    for title, party, spoc, pairs in ev:
        row = [title, party, spoc]
        for p, a in pairs:
            row += [p, a]
        ms.append(row)
    _head(ms, 2)

    s = wb.create_sheet("Requirements Signoff")
    s.append(["Marlowe: requirements sign-off by department"])
    s.append([])
    s.append(["Department/Team", "Mapping Date", "Submission Date", "Sign-Off Date", "Status", "Remarks"])
    for i, (dept, st) in enumerate([("Sales", "Approved"), ("Merchandising", "Approved"), ("Finance", "In review"), ("Warehouse", "Pending"), ("IT and Security", "Approved"), ("Customer Service", "Pending")]):
        s.append([dept, d(2027, 1, 20) + timedelta(days=i * 2), d(2027, 2, 5), d(2027, 2, 24) if st == "Approved" else None, st, "Comments shared by email" if st == "In review" else None])
    _head(s, 3)

    it = wb.create_sheet("Issue Tracker")
    it.append(["Marlowe issue log"])
    it.append(["S.No.", "Issue ID", "Event", "Team", "Module", "Description", "Priority", "Category", "Responsibility", "Target Date", "Actual Date", "Status"])
    teams = ["Sales", "Merchandising", "Finance", "Warehouse", "IT and Security"]
    mods = ["Orders", "Catalog", "Billing", "Inventory", "Access"]
    people = ["Rohan", "Meena", "Priya", "Rohan", "Meena"]
    prio = ["High", "Critical", "Med", "High", "High"]
    for i in range(40):
        it.append([i + 1, 7000 + i, "Design" if i % 3 else "Requirements", teams[i % 5], mods[i % 5], f"Marlowe needs {mods[i % 5].lower()} screen {i + 1} to support customer-specific rules and a printable summary.",
                   prio[i % 5], "New Development" if i % 4 else "Configuration", people[i % 5], d(2027, 4, 1) + timedelta(days=i * 3), d(2027, 4, 10) + timedelta(days=i * 3) if i % 7 == 0 else None, "Done" if i % 7 == 0 else "Open"])
    _head(it, 2)

    ts = wb.create_sheet("Test Scenarios")
    ts.append(["Marlowe UAT scenarios"])
    ts.append([])
    ts.append(["Module", "Scenario ID", "Scenario Title", "Expected Results", "UAT Role (Executor)", "Status (Pass/Fail)"])
    for i in range(25):
        ts.append([mods[i % 5], f"MW-{100 + i}", f"{mods[i % 5]} scenario {i + 1}", "The system saves the record, shows a confirmation and logs who did it.", ["Sales lead", "Finance clerk", "Warehouse lead"][i % 3], "-"])
    _head(ts, 3)

    ig = wb.create_sheet("Integrations")
    ig.append(["Marlowe integrations"])
    ig.append([])
    ig.append(["System", "Direction", "Technology", "Status", "Notes"])
    for i, (sy, tech, st) in enumerate([("Payroll", "API", "In Progress"), ("Bank feed", "SFTP", "Currently In Use"), ("E-commerce store", "API", "Required - not implemented"), ("Courier", "Webhook", "In Progress"),
                                        ("Tax portal", "API", "Currently In Use"), ("Email gateway", "SMTP", "Currently In Use")]):
        ig.append([sy, "Outbound" if i % 2 else "Bi-directional", tech, st, "Owner: IT and Security"])
    _head(ig, 3)
    _sheet(wb, "Lists", [["Product", "Event", "Yes/No"], ["PLM", "Discovery", "Yes"], ["ERP", "Design", "No"]], hidden=True)
    wb.save(path)


# ---------------------------------------------------------------------------------------------------------------------------- B
def full_setup(path: str) -> None:
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    _head(_sheet(wb, "Customers", [["Code", "Name", "Country", "Contact name", "Contact email", "Active"], ["NWT", "Northwind Textiles", "India", "Meera Joshi", "meera.joshi@northwind.example", "Yes"]]))
    _head(_sheet(wb, "Products", [["Code", "Name", "Description", "Active"], ["NW-ERP", "Northwind ERP", "Orders, stock and finance", "Yes"], ["NW-WMS", "Northwind WMS", "Warehouse management", "Yes"]]))
    _head(_sheet(wb, "Locations", [["Code", "Name", "Country", "Time zone", "Active"], ["NW-PUN", "Northwind HQ - Pune", "India", "Asia/Kolkata", "Yes"], ["NW-SUR", "Northwind Unit - Surat", "India", "Asia/Kolkata", "Yes"]]))
    _head(_sheet(wb, "Departments", [["Code", "Name", "Active"], ["NW-SAL", "Sales and Merchandising", "Yes"], ["NW-FIN", "Finance", "Yes"], ["NW-OPS", "Operations", "Yes"]]))
    users = [["Name", "E-mail", "Account type", "Role", "Designation", "WhatsApp", "Customer"],
             ["Aditi Rao", "aditi.rao@wfx-test.example", "internal", "project_manager", "PM", "+919800000001", ""],
             ["Karan Shah", "karan.shah@wfx-test.example", "internal", "team_member", "Consultant", "", ""],
             ["Isha Patel", "isha.patel@wfx-test.example", "internal", "team_member", "Developer", "", ""],
             ["Vikram Das", "vikram.das@wfx-test.example", "internal", "assistant_pm", "APM", "", ""],
             ["Meera Joshi", "meera.joshi@northwind.example", "customer", "customer_user", "Customer contact", "", "NWT"]]
    _head(_sheet(wb, "Users", users))
    _head(_sheet(wb, "Team", [["Team", "Level", "Person", "Reports to"], ["Northwind rollout team", "Manager", "aditi.rao@wfx-test.example", ""], ["Northwind rollout team", "Lead", "vikram.das@wfx-test.example", "aditi.rao@wfx-test.example"],
                              ["Northwind rollout team", "Team", "karan.shah@wfx-test.example", "vikram.das@wfx-test.example"], ["Northwind rollout team", "Team", "isha.patel@wfx-test.example", "vikram.das@wfx-test.example"]]))
    _head(_sheet(wb, "Calendar", [["Calendar", "Weekly offs", "Holiday date", "Holiday name", "Location"], ["Northwind week", "Sat, Sun", d(2027, 1, 26), "Republic Day", ""], ["Northwind week", "", d(2027, 8, 15), "Independence Day", ""],
                                  ["Northwind week", "", d(2027, 11, 5), "Diwali", "Northwind Unit - Surat"]]))
    _head(_sheet(wb, "Project", [["Code", "Name", "Customer", "Owner", "Team", "Calendar", "Products", "Sites", "Departments", "Start", "Go-live", "Grace days", "Date rule", "Status", "Description", "Stage", "Primary site"],
                                 ["NW-ERP-1", "Northwind ERP and warehouse rollout", "NWT", "aditi.rao@wfx-test.example", "Northwind rollout team", "Northwind week", "NW-ERP, NW-WMS", "Northwind HQ - Pune, Northwind Unit - Surat",
                                  "Sales and Merchandising, Finance, Operations", d(2027, 2, 1), "", 2, "pm_applies", "ACTIVE", "Test project built from the Northwind setup workbook", "Blueprint", "Northwind HQ - Pune"]]))
    _head(_sheet(wb, "Milestones", [["Milestone"], ["Blueprint"], ["Configuration"], ["Data migration"], ["Testing"], ["Go-live"]]))
    t = [["Milestone", "Task", "Parent task", "Responsible", "Notification users", "Owner type", "Product", "Start", "Finish", "Duration (days)", "Status", "Remarks", "Location", "Mode", "Actual start", "Actual finish", "Percent done", "Depends on"],
         ["Blueprint", "Kick-off meeting", "", "aditi.rao@wfx-test.example", "meera.joshi@northwind.example", "WFX", "", d(2027, 2, 1), "", 1, "done", "", "Northwind HQ - Pune", "Onsite", d(2027, 2, 1), d(2027, 2, 1), 100, ""],
         ["Blueprint", "Collect requirements", "", "karan.shah@wfx-test.example", "aditi.rao@wfx-test.example", "WFX", "NW-ERP", "", "", 10, "in_progress", "", "Northwind HQ - Pune", "Onsite", d(2027, 2, 2), "", 40, "Kick-off meeting"],
         ["Blueprint", "Finance requirements", "Collect requirements", "karan.shah@wfx-test.example", "", "WFX", "NW-ERP", "", "", 4, "in_progress", "", "", "Remote", "", "", 50, ""],
         ["Blueprint", "Warehouse requirements", "Collect requirements", "isha.patel@wfx-test.example", "", "WFX", "NW-WMS", "", "", 4, "not_started", "", "Northwind Unit - Surat", "Onsite", "", "", "", ""],
         ["Blueprint", "Blueprint sign-off", "", "meera.joshi@northwind.example", "aditi.rao@wfx-test.example", "Customer", "", "", "", 3, "not_started", "Needs the customer", "", "Remote", "", "", "", "Collect requirements"],
         ["Configuration", "Configure masters", "", "karan.shah@wfx-test.example", "", "WFX", "NW-ERP", "", "", 12, "not_started", "", "", "Remote", "", "", "", "Blueprint sign-off"],
         ["Configuration", "Configure finance", "", "karan.shah@wfx-test.example", "", "WFX", "NW-ERP", "", "", 10, "not_started", "", "", "Remote", "", "", "", "Configure masters"],
         ["Configuration", "Configure warehouse", "", "isha.patel@wfx-test.example", "", "WFX", "NW-WMS", "", "", 10, "not_started", "", "", "Remote", "", "", "", "Configure masters"],
         ["Data migration", "Extract legacy data", "", "isha.patel@wfx-test.example", "", "Customer", "", "", "", 8, "not_started", "", "", "Remote", "", "", "", "Blueprint sign-off"],
         ["Data migration", "Load opening balances", "", "karan.shah@wfx-test.example", "", "WFX", "NW-ERP", "", "", 5, "not_started", "", "", "Remote", "", "", "", "Extract legacy data; Configure finance"],
         ["Testing", "Integration testing", "", "vikram.das@wfx-test.example", "", "WFX", "", "", "", 10, "not_started", "", "", "Remote", "", "", "", "Configure warehouse; Load opening balances"],
         ["Testing", "User acceptance testing", "", "meera.joshi@northwind.example", "aditi.rao@wfx-test.example", "Customer", "", "", "", 10, "not_started", "", "Northwind HQ - Pune", "Onsite", "", "", "", "Integration testing"],
         ["Go-live", "Cut-over rehearsal", "", "aditi.rao@wfx-test.example", "", "WFX", "", "", "", 3, "not_started", "", "", "Onsite", "", "", "", "User acceptance testing +2"],
         ["Go-live", "Go-live", "", "aditi.rao@wfx-test.example", "vikram.das@wfx-test.example; meera.joshi@northwind.example", "WFX", "", "", "", 1, "not_started", "", "", "Onsite", "", "", "", "Cut-over rehearsal"]]
    _head(_sheet(wb, "Tasks", t))
    _head(_sheet(wb, "Details", [["Task", "Item", "Responsibility", "Planned date", "Actual date", "Status", "Remarks"],
                                 ["Collect requirements", "Sales order flow", "karan.shah@wfx-test.example", d(2027, 2, 9), "", "In progress", ""],
                                 ["Collect requirements", "Purchase flow", "karan.shah@wfx-test.example", d(2027, 2, 12), "", "Open", ""],
                                 ["Collect requirements", "Month-end close", "vikram.das@wfx-test.example", d(2027, 2, 16), "", "Open", "Finance team to attend"]]))
    _head(_sheet(wb, "Register", [["Kind", "Title", "Owner", "Impact", "Likelihood", "Due", "Mitigation", "Task"],
                                  ["risk", "Legacy data quality is unknown", "isha.patel@wfx-test.example", "high", "medium", d(2027, 3, 15), "Profile the data before extraction starts", "Extract legacy data"],
                                  ["risk", "Customer approvals may be slow", "aditi.rao@wfx-test.example", "medium", "medium", d(2027, 2, 26), "Agree a sign-off date at kick-off", "Blueprint sign-off"],
                                  ["decision", "Use the standard chart of accounts", "aditi.rao@wfx-test.example", "", "", "", "Agreed with Finance", ""],
                                  ["assumption", "Warehouse scanners are already in place", "vikram.das@wfx-test.example", "low", "", "", "Confirm on site", ""]]))
    _head(_sheet(wb, "Rules", [["Name", "When", "Status becomes", "Moved later by (days)", "Milestone", "Action", "Tell", "Message", "On"],
                               ["Tell the PM when work is blocked", "status changed", "blocked", "", "", "notify", "aditi.rao@wfx-test.example", "A task is blocked", "yes"],
                               ["Flag a risk when a date slips 3 days", "finish moved later", "", 3, "", "flag risk", "", "Schedule slipped", "yes"]]))
    _head(_sheet(wb, "Approvals", [["Task", "Approver", "Note"], ["Blueprint sign-off", "vikram.das@wfx-test.example", "Please confirm the blueprint is complete"], ["Go-live", "aditi.rao@wfx-test.example", "Final go / no-go"]]))
    g = [["Task", "Checklist item", "Owner", "Source system", "Records", "Planned date", "Status", "Notes"]]
    for i, (item, sysn, n_) in enumerate([("Customers", "Legacy ERP", 1200), ("Suppliers", "Legacy ERP", 340), ("Items", "Spreadsheet", 5200), ("Opening stock", "Warehouse files", 5200), ("Open orders", "Legacy ERP", 410),
                                          ("Chart of accounts", "Finance sheet", 180), ("Opening balances", "Finance sheet", 180), ("Price lists", "Spreadsheet", 36), ("Employees", "HR sheet", 95), ("Bank accounts", "Finance sheet", 8)]):
        g.append(["Extract legacy data", item, ["isha.patel@wfx-test.example", "karan.shah@wfx-test.example"][i % 2], sysn, n_, d(2027, 5, 3) + timedelta(days=i * 2), ["Open", "In progress", "Done"][i % 3], "Check duplicates" if i % 4 == 0 else ""])
    _head(_sheet(wb, "Grid - Data migration checklist", g))
    note = wb.create_sheet("Read me", 0)
    for ln in ["Test B: the Full setup layout, every sheet filled with made-up Northwind data.", "Upload it under Smart Import > Full setup: Check the file, then Create everything.",
               "All e-mail addresses use the reserved .example domain, so nothing can be sent and no real person is contacted.",
               "Expect: 5 people + 1 customer user, 1 team, 1 calendar with 3 holidays, 1 project, 5 milestones, 14 tasks, dependencies, 3 detail lines, 4 register items, 2 rules, 2 approvals, 1 free-form grid of 10 rows."]:
        note.append([ln])
    note.column_dimensions["A"].width = 140
    wb.save(path)


# ---------------------------------------------------------------------------------------------------------------------------- C
def teggra_layout(path: str) -> None:
    from app.modules.excel_intel import teggra_template

    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    _head(_sheet(wb, "Customers", [["Code", "Name", "Country", "Contact name", "Contact email", "Active"], ["ORC", "Orchid Garments", "Bangladesh", "Nadia Rahman", "nadia.rahman@orchid.example", "Yes"]]))
    _head(_sheet(wb, "Users", [["Name", "E-mail", "Account type", "Role", "Designation", "WhatsApp", "Customer"],
                               ["Sana Iqbal", "sana.iqbal@wfx-test.example", "internal", "project_manager", "PM", "", ""],
                               ["Dev Malhotra", "dev.malhotra@wfx-test.example", "internal", "team_member", "Consultant", "", ""],
                               ["Farah Khan", "farah.khan@wfx-test.example", "internal", "team_member", "Developer", "", ""]]))
    _head(_sheet(wb, "Project", [["Code", "Name", "Customer", "Owner", "Start", "Status", "Description", "Stage"],
                                 ["ORC-PLM-1", "Orchid PLM implementation", "ORC", "sana.iqbal@wfx-test.example", d(2027, 3, 1), "ACTIVE", "Teggra-layout plan for Orchid Garments (test data)", "Planning"]]))
    ws = wb.create_sheet(teggra_template.SHEET)
    ws.append(["Orchid Garments: PLM implementation plan"])
    ws.append(teggra_template.HEADINGS)
    rows = [
        ("Planning", None, None, None, None, None, None, None, None, None, None, None, None, None, None),
        ("Planning", "Project kick-off", "JOINT", "Dhaka HQ", d(2027, 3, 1), d(2027, 3, 2), 2, d(2027, 3, 1), d(2027, 3, 2), "Onsite", "Done", "", "", "Sana Iqbal", "Held at head office"),
        ("Planning", "Detailed project plan", "WFX", "Remote", d(2027, 3, 3), d(2027, 3, 9), 5, d(2027, 3, 3), "-", "Remote", "In-Progress", "Project kick-off", "", "Sana Iqbal, Dev Malhotra", ""),
        ("Planning", "Plan approval", "Orchid Garments", "Dhaka HQ", d(2027, 3, 10), d(2027, 3, 12), 3, "-", "-", "Onsite", "Not Started", "Detailed project plan", "", "", "Customer sign-off"),
        ("Build", None, None, None, None, None, None, None, None, None, None, None, None, None, None),
        ("Build", "Style and BOM setup", "WFX", "Remote", d(2027, 3, 15), d(2027, 4, 2), 15, "-", "-", "Remote", "Not Started", "Plan approval", "", "Dev Malhotra", ""),
        ("Build", "Tech pack workflow", "WFX", "Remote", d(2027, 4, 5), d(2027, 4, 23), 15, "-", "-", "Remote", "Not Started", "Style and BOM setup", "", "Farah Khan", "Includes PDF uploads"),
        ("Build", "Sample request flow", "WFX", "Remote", d(2027, 4, 5), d(2027, 4, 16), 10, "-", "-", "Remote", "Not Started", "Style and BOM setup", "", "Farah Khan, Dev Malhotra", ""),
        ("Build", "Costing sheet", "WFX", "Remote", d(2027, 4, 26), d(2027, 5, 7), 10, "-", "-", "Remote", "Not Started", "Tech pack workflow, Sample request flow", "", "Dev Malhotra", ""),
        ("Go-live", None, None, None, None, None, None, None, None, None, None, None, None, None, None),
        ("Go-live", "User training", "JOINT", "Dhaka HQ", d(2027, 5, 10), d(2027, 5, 14), 5, "-", "-", "Onsite", "Not Started", "Costing sheet", "", "Sana Iqbal", ""),
        ("Go-live", "User acceptance testing", "Orchid Garments", "Dhaka HQ", d(2027, 5, 17), d(2027, 5, 28), 10, "-", "-", "Onsite", "Not Started", "User training", "", "", "Customer executes the scenarios"),
        ("Go-live", "Go-live", "WFX", "Dhaka HQ", d(2027, 6, 1), d(2027, 6, 1), 1, "-", "-", "Onsite", "Not Started", "User acceptance testing", "", "Sana Iqbal", ""),
    ]
    for r in rows:
        ws.append(list(r))
    for c in ws[2]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = NAVY
    for i, col in enumerate(ws.columns, 1):
        w = max((len(str(c.value)) for c in col[:30] if c.value is not None), default=8)
        ws.column_dimensions[openpyxl.utils.get_column_letter(i)].width = min(max(w + 2, 10), 40)
    note = wb.create_sheet("Read me", 0)
    for ln in ["Test C: the Teggra plan layout (sheet 'Detailed Project Plan-A') with made-up Orchid Garments data.", "Upload under Smart Import > Full setup: Check the file, then Create everything.",
               "Phase-only rows become milestones, other rows tasks. 'Resource Name' is matched to the Users sheet; Dependencies text that names a task becomes a real dependency.",
               "Expect: 1 customer, 3 users, 1 project, 3 milestones, 10 tasks and 10 dependencies between them."]:
        note.append([ln])
    note.column_dimensions["A"].width = 140
    wb.save(path)


def make_all(folder: str) -> list[str]:
    os.makedirs(folder, exist_ok=True)
    paths = [os.path.join(folder, "Test_A_Tracker_Style_Marlowe.xlsx"), os.path.join(folder, "Test_B_Full_Setup_Northwind.xlsx"), os.path.join(folder, "Test_C_Teggra_Layout_Orchid.xlsx")]
    tracker_style(paths[0])
    full_setup(paths[1])
    teggra_layout(paths[2])
    return paths


if __name__ == "__main__":
    for p in make_all(sys.argv[1] if len(sys.argv) > 1 else "test-data"):
        print(p)
