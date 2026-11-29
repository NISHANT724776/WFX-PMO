# Smart Import test workbooks (made-up data, no Tegra values)

Regenerate any time: `cd backend; .venv\Scripts\python.exe -m scripts.make_test_data ..\docs\test-data`

| File | What it is | How to use it |
|---|---|---|
| `Test_A_Tracker_Style_Marlowe.xlsx` | Tegra-Tracker-shaped: a Master Sheet (12 events, 3 products with Planned/Actual dates) plus 4 list tabs and a hidden Lists tab | Smart Import > Full setup > **Convert a tracker workbook**. Open the downloaded file, replace the placeholder e-mails on the Users sheet, choose it under "Choose your workbook", Check, Create |
| `Test_B_Full_Setup_Northwind.xlsx` | The Full-setup layout with every sheet filled: masters, 5 people + a customer user, team, calendar with holidays, project, 5 milestones, 14 tasks with dependencies, details, register, rules, approvals, one free-form "Grid" sheet | Upload straight to Full setup: Check, Create. Upload it again to see the update mode (nothing duplicated) |
| `Test_C_Teggra_Layout_Orchid.xlsx` | The Teggra plan layout ("Detailed Project Plan-A") plus customer, users and project | Upload straight to Full setup: Check, Create |

All e-mail addresses use reserved example domains, so no real person can be contacted. New users get a random password shown once after Create.
