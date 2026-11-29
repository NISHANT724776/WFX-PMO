"""Convert a tracker-style workbook (the Tegra Tracker is the model) into a Setup workbook for the "Full setup" import.

    python -m scripts.tegra_to_setup "C:/path/Tracker.xlsx" "docs/Setup_Workbook.xlsx"

The work is done by app.modules.setup_workbook.tracker, which the app also offers as "Convert a tracker workbook" on the Full setup screen.
"""
import sys

from app.modules.setup_workbook.tracker import convert_file

convert = convert_file

if __name__ == "__main__":
    src = sys.argv[1] if len(sys.argv) > 1 else "Tracker.xlsx"
    dst = sys.argv[2] if len(sys.argv) > 2 else "Setup_Workbook.xlsx"
    print(convert_file(src, dst))
