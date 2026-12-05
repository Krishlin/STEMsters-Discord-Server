"""Build a SQLite database full of fake STEMsters data for local testing.

    python db/seed.py                          # writes db/stemsters_dev.db + db/csv/
    python db/seed.py --anchor-date 2026-12-13 # pretend "today" is another day

Lesson dates are relative to the anchor date (default: today), so the bot's
5/3/1-day reminder cases are always live no matter when you re-run it. The
output is deterministic for a given --seed and --anchor-date.

Every account's password is "password123". All emails use example.com and all
names/Discord IDs are made up.
"""

import argparse
import csv
import hashlib
import random
import sqlite3
import sys
from datetime import date, datetime, time, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCHEMA = HERE / "schema.sql"
DEV_PASSWORD = "password123"

CHAPTERS = [
    ("Northside", "Northside Elementary", "Austin"),
    ("Lakeview", "Lakeview Middle School", "Austin"),
    ("Cedar Park", "Cedar Park Library", "Cedar Park"),
    ("Riverbend", "Riverbend Community Center", "Round Rock"),
    ("Hillcrest", "Hillcrest Elementary", "Pflugerville"),
    ("Oak Hollow", "Oak Hollow Middle School", "Georgetown"),
    ("Westgate", "Westgate Boys & Girls Club", "San Marcos"),
    ("Pine Ridge", "Pine Ridge Elementary", "Leander"),
]

# Officer index -> chapter indexes (0-based). Lakeview/Cedar Park overlap on
# purpose, and Pine Ridge has no officer so only admins can see it.
OFFICER_CHAPTERS = [[0, 1, 2], [2, 3, 4], [5, 6]]

FIRST = [
    "Aarav", "Maya", "Ethan", "Priya", "Lucas", "Sofia", "Noah", "Aisha", "Leo",
    "Hannah", "Mateo", "Zara", "Owen", "Ananya", "Caleb", "Lily", "Ravi", "Grace",
    "Diego", "Mei", "Isaac", "Nora", "Jayden", "Elena", "Samir", "Chloe", "Tyler",
    "Fatima", "Ben", "Ivy", "Arjun", "Ruby", "Marcus", "Tara", "Kai", "Leah",
]
LAST = [
    "Patel", "Nguyen", "Garcia", "Kim", "Johnson", "Shah", "Lopez", "Chen",
    "Williams", "Reddy", "Martinez", "Okafor", "Brown", "Singh", "Rivera", "Park",
    "Davis", "Iyer", "Hernandez", "Wong", "Miller", "Khan", "Torres", "Lee",
]

LESSON_TEMPLATES = [
    ("Build a Paper Circuit", "Electronics", "LED + copper tape greeting cards."),
    ("Egg Drop Challenge", "Engineering", "Design a contraption to protect an egg."),
    ("Intro to Scratch", "Coding", "Make a sprite move and talk."),
    ("Density Rainbow", "Chemistry", "Layer liquids by density."),
    ("Balloon Rockets", "Physics", "Newton's third law with string and straws."),
    ("Extract Strawberry DNA", "Biology", "Soap, salt and rubbing alcohol."),
    ("Marshmallow Towers", "Engineering", "Tallest freestanding tower wins."),
    ("Solar Ovens", "Energy", "Pizza-box ovens that melt s'mores."),
    ("Binary Bracelets", "Coding", "Spell your initials in beads."),
    ("Volcano Reactions", "Chemistry", "Acid-base reactions, safely messy."),
    ("Build a Lever", "Physics", "Simple machines with rulers and coins."),
    ("Water Filters", "Environmental", "Sand, gravel and charcoal filters."),
    ("Robot Arm from Syringes", "Engineering", "Hydraulics with cardboard."),
    ("Constellation Viewers", "Astronomy", "Pinhole star projectors."),
]

START_TIMES = ["15:30", "16:00", "16:30", "10:00", "13:00"]

# Hand-placed cases for the reminder bot: (days out, chapter idx, needed,
# signups, status, expected). Random lessons never land on 1/3/5 days out, so
# these are the only lessons the bot should remind about on the anchor date.
BOT_CASES = [
    (5, 0, 4, 1, "scheduled", "REMIND: 5 days out, 1/4 filled"),
    (5, 1, 3, 3, "scheduled", "NO REMINDER: 5 days out but filled"),
    (3, 2, 3, 0, "scheduled", "REMIND: 3 days out, 0/3 filled"),
    (3, 3, 5, 4, "scheduled", "REMIND: 3 days out, 4/5 filled (one short)"),
    (1, 4, 2, 1, "scheduled", "REMIND: 1 day out, 1/2 filled"),
    (1, 5, 3, 3, "scheduled", "NO REMINDER: 1 day out but filled"),
    (1, 6, 3, 0, "cancelled", "NO REMINDER: 1 day out but cancelled"),
    (2, 7, 3, 0, "scheduled", "NO REMINDER: 2 days out is not a reminder day"),
    (4, 0, 2, 0, "scheduled", "NO REMINDER: 4 days out is not a reminder day"),
]


def hash_password(password: str, salt: str) -> str:
    """PBKDF2 in a Django-style string so a real auth layer can verify it."""
    iterations = 100_000
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), iterations)
    return f"pbkdf2_sha256${iterations}${salt}${digest.hex()}"


def fake_snowflake(rng: random.Random) -> str:
    """18-digit number shaped like a Discord ID; not a real one."""
    return str(rng.randint(10**17, 10**18 - 1))


def ts(d: date, hour: int = 12, minute: int = 0) -> str:
    return datetime.combine(d, time(hour, minute)).isoformat(sep=" ")


class Seeder:
    def __init__(self, conn: sqlite3.Connection, rng: random.Random, today: date):
        self.conn = conn
        self.rng = rng
        self.today = today
        self.used_names: set[str] = set()
        self.used_ids: set[str] = set()
        self.chapter_ids: list[int] = []
        self.members: dict[int, list[int]] = {}  # chapter id -> regular user ids
        self.bot_cases: list[tuple[int, str]] = []

    def snowflake(self) -> str:
        while True:
            value = fake_snowflake(self.rng)
            if value not in self.used_ids:
                self.used_ids.add(value)
                return value

    def unique_name(self) -> str:
        while True:
            name = f"{self.rng.choice(FIRST)} {self.rng.choice(LAST)}"
            if name not in self.used_names:
                self.used_names.add(name)
                return name

    def add_user(self, name: str, role: str, chapter_id: int | None, email: str | None = None) -> int:
        email = email or name.lower().replace(" ", ".") + "@example.com"
        joined = self.today - timedelta(days=self.rng.randint(30, 400))
        cur = self.conn.execute(
            """INSERT INTO users (email, password_hash, full_name, discord_user_id,
                                  role, chapter_id, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (email, hash_password(DEV_PASSWORD, email), name, self.snowflake(),
             role, chapter_id, ts(joined)),
        )
        return cur.lastrowid

    def seed_chapters(self) -> None:
        for name, school, city in CHAPTERS:
            founded = self.today - timedelta(days=self.rng.randint(400, 900))
            cur = self.conn.execute(
                """INSERT INTO chapters (name, school, city, discord_channel_id, created_at)
                   VALUES (?, ?, ?, ?, ?)""",
                (name, school, city, self.snowflake(), ts(founded)),
            )
            self.chapter_ids.append(cur.lastrowid)

    def seed_users(self) -> None:
        # Fixed, memorable logins for each role so testers don't have to look them up.
        self.add_user("Admin One", "admin", None, "admin1@example.com")
        self.add_user("Admin Two", "admin", None, "admin2@example.com")

        for i, chapter_idxs in enumerate(OFFICER_CHAPTERS, start=1):
            officer = self.add_user(f"Officer {i}", "management_officer", None, f"officer{i}@example.com")
            for idx in chapter_idxs:
                self.conn.execute(
                    "INSERT INTO officer_chapters (officer_id, chapter_id) VALUES (?, ?)",
                    (officer, self.chapter_ids[idx]),
                )

        for n, chapter_id in enumerate(self.chapter_ids, start=1):
            ids = [self.add_user(f"Test User {n}", "user", chapter_id, f"user{n}@example.com")]
            for _ in range(self.rng.randint(5, 8)):
                ids.append(self.add_user(self.unique_name(), "user", chapter_id))
            self.members[chapter_id] = ids

    def add_lesson(self, chapter_id: int, lesson_date: date, needed: int,
                   filled: int, status: str, note: str | None = None) -> int:
        title, subject, blurb = self.rng.choice(LESSON_TEMPLATES)
        members = self.members[chapter_id]
        created = min(self.today, lesson_date - timedelta(days=self.rng.randint(7, 25)))
        description = f"{blurb} [Bot test: {note}]" if note else blurb
        cur = self.conn.execute(
            """INSERT INTO lessons (chapter_id, created_by, title, subject, description,
                                    location, lesson_date, start_time, volunteers_needed,
                                    status, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (chapter_id, self.rng.choice(members), title, subject, description,
             f"Room {self.rng.randint(100, 250)}", lesson_date.isoformat(),
             self.rng.choice(START_TIMES), needed, status, ts(created)),
        )
        lesson_id = cur.lastrowid

        # Signups happen between lesson creation and now (or the lesson, if past).
        latest = min(self.today, lesson_date)
        window = max((latest - created).days, 0)
        for user_id in self.rng.sample(members, min(filled, len(members))):
            signed = created + timedelta(days=self.rng.randint(0, window))
            self.conn.execute(
                "INSERT INTO volunteer_signups (lesson_id, user_id, signed_up_at) VALUES (?, ?, ?)",
                (lesson_id, user_id, ts(signed, self.rng.randint(8, 21), self.rng.randint(0, 59))),
            )
        return lesson_id

    def seed_lessons(self) -> None:
        for days_out, idx, needed, filled, status, note in BOT_CASES:
            lesson_id = self.add_lesson(self.chapter_ids[idx], self.today + timedelta(days=days_out),
                                        needed, filled, status, note)
            self.bot_cases.append((lesson_id, note))

        reminder_days = {1, 3, 5}
        future_days = [d for d in range(6, 45)] + [0, 2, 4]
        assert not reminder_days & set(future_days)

        for chapter_id in self.chapter_ids:
            # Past lessons: mostly completed and full, one occasionally short.
            for _ in range(self.rng.randint(3, 5)):
                needed = self.rng.randint(2, 5)
                filled = needed if self.rng.random() < 0.8 else needed - 1
                d = self.today - timedelta(days=self.rng.randint(3, 60))
                self.add_lesson(chapter_id, d, needed, filled, "completed")

            # Upcoming lessons with a mix of fill levels.
            for _ in range(self.rng.randint(3, 6)):
                needed = self.rng.randint(2, 6)
                filled = self.rng.randint(0, needed)
                status = "cancelled" if self.rng.random() < 0.08 else "scheduled"
                d = self.today + timedelta(days=self.rng.choice(future_days))
                self.add_lesson(chapter_id, d, needed, filled, status)


def export_csv(conn: sqlite3.Connection, out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    tables = [r[0] for r in conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
    for table in tables:
        cur = conn.execute(f"SELECT * FROM {table}")
        with open(out_dir / f"{table}.csv", "w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow([c[0] for c in cur.description])
            writer.writerows(cur)


def build(db_path: Path, today: date, seed: int) -> Seeder:
    if db_path.exists():
        db_path.unlink()  # generated file; always rebuild from scratch
    conn = sqlite3.connect(db_path)
    try:
        conn.execute("PRAGMA foreign_keys = ON")
        conn.executescript(SCHEMA.read_text(encoding="utf-8"))
        seeder = Seeder(conn, random.Random(seed), today)
        seeder.seed_chapters()
        seeder.seed_users()
        seeder.seed_lessons()
        conn.commit()
    except Exception:
        conn.close()
        db_path.unlink(missing_ok=True)  # don't leave a half-built DB behind
        raise
    conn.close()
    return seeder


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=HERE / "stemsters_dev.db")
    parser.add_argument("--csv-dir", type=Path, default=HERE / "csv")
    parser.add_argument("--no-csv", action="store_true")
    parser.add_argument("--anchor-date", type=date.fromisoformat, default=date.today(),
                        help="treat this YYYY-MM-DD as today (default: real today)")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    try:
        seeder = build(args.out, args.anchor_date, args.seed)
    except (OSError, sqlite3.Error) as exc:
        print(f"seed failed: {exc}", file=sys.stderr)
        return 1

    conn = sqlite3.connect(args.out)
    counts = {t: conn.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
              for t in ("chapters", "users", "officer_chapters", "lessons", "volunteer_signups")}
    if not args.no_csv:
        export_csv(conn, args.csv_dir)
    conn.close()

    print(f"Wrote {args.out} (anchor date {args.anchor_date})")
    for table, n in counts.items():
        print(f"  {table:<18} {n}")
    print(f"\nLogins (password '{DEV_PASSWORD}'): admin1@, officer1-3@, user1-{len(CHAPTERS)}@example.com")
    print("\nBot test lessons:")
    for lesson_id, note in seeder.bot_cases:
        print(f"  lesson {lesson_id:>3}: {note}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
