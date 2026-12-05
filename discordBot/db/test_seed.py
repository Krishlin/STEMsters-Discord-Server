import csv
import sqlite3
from datetime import date
from pathlib import Path

import pytest

from discordBot.db.queries import (
    all_chapters,
    lessons_needing_reminder,
    record_reminder_sent,
    visible_chapter_ids,
    visible_lessons,
)
from discordBot.db.seed import BOT_CASES, CHAPTERS, OFFICER_CHAPTERS, build

TODAY = date(2026, 12, 13)


@pytest.fixture
def conn(tmp_path: Path):
    db = tmp_path / "test.db"
    build(db, TODAY, seed=42)
    c = sqlite3.connect(db)
    c.execute("PRAGMA foreign_keys = ON")
    yield c
    c.close()


def user_id(conn: sqlite3.Connection, email: str) -> int:
    return conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()[0]


def test_integrity(conn):
    assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
    # No lesson is over-subscribed.
    over = conn.execute("""
        SELECT l.id FROM lessons l JOIN volunteer_signups s ON s.lesson_id = l.id
        GROUP BY l.id HAVING COUNT(*) > l.volunteers_needed""").fetchall()
    assert over == []
    # Volunteers only sign up for their own chapter's lessons.
    cross = conn.execute("""
        SELECT s.id FROM volunteer_signups s
        JOIN users u ON u.id = s.user_id JOIN lessons l ON l.id = s.lesson_id
        WHERE u.chapter_id != l.chapter_id""").fetchall()
    assert cross == []


def test_role_scoping(conn):
    assert visible_chapter_ids(conn, user_id(conn, "admin1@example.com")) == list(range(1, len(CHAPTERS) + 1))
    for i, idxs in enumerate(OFFICER_CHAPTERS, start=1):
        assert visible_chapter_ids(conn, user_id(conn, f"officer{i}@example.com")) == [x + 1 for x in idxs]
    uid = user_id(conn, "user3@example.com")
    assert visible_chapter_ids(conn, uid) == [3]
    assert {row["chapter_id"] for row in visible_lessons(conn, uid)} == {3}


def test_all_chapters_returns_every_field_in_id_order(conn):
    rows = all_chapters(conn)

    assert [row["id"] for row in rows] == list(range(1, len(CHAPTERS) + 1))
    assert set(rows[0].keys()) == {
        "id", "name", "school", "city", "discord_channel_id", "is_trial", "created_at"
    }


def test_bot_reminders_match_hand_placed_cases(conn):
    due = lessons_needing_reminder(conn, TODAY)
    expected = sum(1 for case in BOT_CASES if case[5].startswith("REMIND"))
    assert len(due) == expected
    assert all("REMIND:" in conn.execute("SELECT description FROM lessons WHERE id = ?",
                                        (r["id"],)).fetchone()[0] for r in due)

    # Marking one as sent removes it from the queue.
    first = due[0]
    days_before = (date.fromisoformat(first["lesson_date"]) - TODAY).days
    conn.execute("INSERT INTO reminders_sent VALUES (?, ?, '2026-12-13 09:00:00')",
                 (first["id"], days_before))
    assert len(lessons_needing_reminder(conn, TODAY)) == expected - 1


def test_record_reminder_sent_updates_database_and_csv(conn, tmp_path: Path):
    first = lessons_needing_reminder(conn, TODAY)[0]
    days_before = (date.fromisoformat(first["lesson_date"]) - TODAY).days
    csv_path = tmp_path / "reminders_sent.csv"
    csv_path.write_text(
        "lesson_id,days_before,sent_at\n",
        encoding="utf-8",
    )

    record_reminder_sent(
        conn,
        first["id"],
        days_before,
        "2026-12-13 09:00:00",
        csv_path,
    )

    assert conn.execute(
        "SELECT lesson_id, days_before, sent_at FROM reminders_sent"
    ).fetchall() == [(first["id"], days_before, "2026-12-13 09:00:00")]

    with csv_path.open("r", newline="", encoding="utf-8") as csv_file:
        rows = list(csv.DictReader(csv_file))

    assert rows == [{
        "lesson_id": str(first["id"]),
        "days_before": str(days_before),
        "sent_at": "2026-12-13 09:00:00",
    }]
