# Clear sent-reminder records for testing cycle purposes

import argparse
import os
import sqlite3
import sys
from pathlib import Path

from dotenv import load_dotenv


def main() -> int:
    load_dotenv()

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--yes",
        action="store_true",
        help="clear the table without an interactive confirmation",
    )
    args = parser.parse_args()

    db_path_value = os.getenv("DB_PATH")
    if not db_path_value:
        parser.error("DB_PATH is not set in the environment or .env file")

    db_path = Path(db_path_value).expanduser().resolve()
    if not db_path.is_file():
        parser.error(f"database file does not exist: {db_path}")

    try:
        with sqlite3.connect(db_path) as conn:
            table = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
                ("reminders_sent",),
            ).fetchone()
            if table is None:
                parser.error(f"reminders_sent table does not exist in: {db_path}")

            count = conn.execute("SELECT COUNT(*) FROM reminders_sent").fetchone()[0]
            print(f"Database: {db_path}")
            print(f"Sent reminder records to clear: {count}")

            if not args.yes:
                confirmation = input("Type 'yes' to clear these records: ")
                if confirmation != "yes":
                    print("Cancelled; no records were deleted.")
                    return 0

            conn.execute("DELETE FROM reminders_sent")
            print(f"Cleared {count} sent reminder record(s).")
    except sqlite3.Error as exc:
        print(f"Database error: {exc}", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
