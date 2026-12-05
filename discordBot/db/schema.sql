-- STEMsters lesson platform schema (SQLite; kept close to portable SQL so it
-- moves to Postgres with minor type changes).

PRAGMA foreign_keys = ON;

CREATE TABLE chapters (
    id                 INTEGER PRIMARY KEY,
    name               TEXT    NOT NULL UNIQUE,
    school             TEXT    NOT NULL,
    city               TEXT    NOT NULL,
    -- Where the bot posts reminders for this chapter.
    discord_channel_id TEXT    NOT NULL UNIQUE,
    -- Trial chapters come later; the flag is here so we don't need a migration.
    is_trial           INTEGER NOT NULL DEFAULT 0 CHECK (is_trial IN (0, 1)),
    created_at         TEXT    NOT NULL
);

CREATE TABLE users (
    id              INTEGER PRIMARY KEY,
    email           TEXT    NOT NULL UNIQUE,
    password_hash   TEXT    NOT NULL,
    full_name       TEXT    NOT NULL,
    discord_user_id TEXT    UNIQUE,
    role            TEXT    NOT NULL CHECK (role IN ('user', 'management_officer', 'admin')),
    -- The chapter a regular user picked. NULL for admins and officers, whose
    -- access comes from their role / officer_chapters instead.
    chapter_id      INTEGER REFERENCES chapters(id),
    created_at      TEXT    NOT NULL,
    CHECK (role != 'user' OR chapter_id IS NOT NULL)
);

-- A management officer can oversee more than one chapter.
CREATE TABLE officer_chapters (
    officer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
    PRIMARY KEY (officer_id, chapter_id)
);

CREATE TABLE lessons (
    id                INTEGER PRIMARY KEY,
    chapter_id        INTEGER NOT NULL REFERENCES chapters(id),
    created_by        INTEGER NOT NULL REFERENCES users(id),
    title             TEXT    NOT NULL,
    subject           TEXT    NOT NULL,
    description       TEXT,
    location          TEXT    NOT NULL,
    -- Separate date/time so "N days before" is a plain date comparison.
    lesson_date       TEXT    NOT NULL,  -- YYYY-MM-DD
    start_time        TEXT    NOT NULL,  -- HH:MM, chapter-local
    volunteers_needed INTEGER NOT NULL CHECK (volunteers_needed > 0),
    status            TEXT    NOT NULL DEFAULT 'scheduled'
                      CHECK (status IN ('scheduled', 'cancelled', 'completed')),
    created_at        TEXT    NOT NULL
);

CREATE TABLE volunteer_signups (
    id           INTEGER PRIMARY KEY,
    lesson_id    INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    signed_up_at TEXT    NOT NULL,
    UNIQUE (lesson_id, user_id)
);

-- Suggested for the bot: records which reminders went out so a restart
-- doesn't double-post. Empty in the seed data.
CREATE TABLE reminders_sent (
    lesson_id   INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
    days_before INTEGER NOT NULL CHECK (days_before IN (5, 3, 1)),
    sent_at     TEXT    NOT NULL,
    PRIMARY KEY (lesson_id, days_before)
);

CREATE INDEX idx_lessons_chapter_date ON lessons (chapter_id, lesson_date);
CREATE INDEX idx_signups_lesson       ON volunteer_signups (lesson_id);
CREATE INDEX idx_users_chapter        ON users (chapter_id);
