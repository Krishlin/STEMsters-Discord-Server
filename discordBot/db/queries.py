"""Reference queries for the dashboards and the bot.

Not a required API — just shows the role scoping and the reminder rule
against the schema so both teams test against the same definitions.
"""

import csv
import sqlite3
from datetime import date, timedelta
from pathlib import Path

REMINDER_DAYS = (5, 3, 1)


def record_reminder_sent(
    conn: sqlite3.Connection,
    lesson_id: int,
    days_before: int,
    sent_at: str,
    csv_path: Path | None = None,
) -> None:
    """Record a sent reminder in SQLite and its CSV mirror."""
    if csv_path is None:
        csv_path = Path(__file__).resolve().parent / "csv" / "reminders_sent.csv"

    conn.execute(
        "INSERT INTO reminders_sent (lesson_id, days_before, sent_at) VALUES (?, ?, ?)",
        (lesson_id, days_before, sent_at),
    )

    try:
        with csv_path.open("r", newline="", encoding="utf-8") as csv_file:
            reader = csv.DictReader(csv_file)
            fieldnames = reader.fieldnames

        expected_fieldnames = ["lesson_id", "days_before", "sent_at"]
        if fieldnames != expected_fieldnames:
            raise ValueError(
                f"Unexpected CSV header in {csv_path}: expected {expected_fieldnames}"
            )

        with csv_path.open("a", newline="", encoding="utf-8") as csv_file:
            writer = csv.DictWriter(csv_file, fieldnames=fieldnames)
            writer.writerow(
                {
                    "lesson_id": lesson_id,
                    "days_before": days_before,
                    "sent_at": sent_at,
                }
            )
    except Exception:
        conn.rollback()
        raise

    conn.commit()


def visible_chapter_ids(conn: sqlite3.Connection, user_id: int) -> list[int]:
    """Chapters a user may see: own chapter, linked chapters, or all (admin)."""
    row = conn.execute(
        "SELECT role, chapter_id FROM users WHERE id = ?", (user_id,)
    ).fetchone()
    if row is None:
        raise LookupError(f"no user with id {user_id}")
    role, chapter_id = row

    if role == "admin":
        rows = conn.execute("SELECT id FROM chapters ORDER BY id").fetchall()
    elif role == "management_officer":
        rows = conn.execute(
            "SELECT chapter_id FROM officer_chapters WHERE officer_id = ? ORDER BY chapter_id",
            (user_id,),
        ).fetchall()
    else:
        return [chapter_id]
    return [r[0] for r in rows]


def all_chapters(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    """All chapters, including every chapter field, ordered by id."""
    conn.row_factory = sqlite3.Row
    return conn.execute("SELECT * FROM chapters ORDER BY id").fetchall()


def visible_lessons(conn: sqlite3.Connection, user_id: int) -> list[sqlite3.Row]:
    """Lessons (with signup counts) in every chapter the user can see."""
    ids = visible_chapter_ids(conn, user_id)
    if not ids:
        return []
    placeholders = ",".join("?" * len(ids))
    conn.row_factory = sqlite3.Row
    return conn.execute(
        f"""
        SELECT l.*, c.name AS chapter_name, COUNT(s.id) AS signups
        FROM lessons l
        JOIN chapters c ON c.id = l.chapter_id
        LEFT JOIN volunteer_signups s ON s.lesson_id = l.id
        WHERE l.chapter_id IN ({placeholders})
        GROUP BY l.id
        ORDER BY l.lesson_date, l.start_time
        """,
        ids,
    ).fetchall()


def lessons_needing_reminder(conn: sqlite3.Connection, today: date) -> list[sqlite3.Row]:
    """Scheduled, under-filled lessons exactly 5, 3 or 1 days out with no reminder sent yet."""
    targets = {(today + timedelta(days=d)).isoformat(): d for d in REMINDER_DAYS}
    placeholders = ",".join("?" * len(targets))
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        f"""
        SELECT l.id, l.title, l.lesson_date, l.start_time, l.volunteers_needed,
               c.name AS chapter_name, c.discord_channel_id,
               COUNT(s.id) AS signups
        FROM lessons l
        JOIN chapters c ON c.id = l.chapter_id
        LEFT JOIN volunteer_signups s ON s.lesson_id = l.id
        WHERE l.status = 'scheduled' AND l.lesson_date IN ({placeholders})
        GROUP BY l.id
        HAVING COUNT(s.id) < l.volunteers_needed
        ORDER BY l.lesson_date, l.id
        """,
        list(targets),
    ).fetchall()

    sent = {
        (r[0], r[1])
        for r in conn.execute("SELECT lesson_id, days_before FROM reminders_sent")
    }
    return [r for r in rows if (r["id"], targets[r["lesson_date"]]) not in sent]
