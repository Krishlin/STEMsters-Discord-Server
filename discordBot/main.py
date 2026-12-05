import csv
import discord
import os
import sqlite3
from datetime import date, datetime
from pathlib import Path
from dotenv import load_dotenv
from discord.ext import tasks
from db import queries

load_dotenv()

intents = discord.Intents.default()
intents.message_content = True
intents.guilds = True

client = discord.Client(intents=intents)
conn = sqlite3.connect(os.getenv('DB_PATH'))

# for testing purposes only ! delete in prod

@client.event
async def on_ready():
    print(f'We have logged in as {client.user}')
    await update_channels(conn)
    if not reminder_loop.is_running():
        reminder_loop.start()

    # for guild in client.guilds:
    #     print(f'Connected to guild: {guild.name} (id: {guild.id})')
    #     for channel in guild.channels:
    #         print(f'Channel: {channel.name} (id: {channel.id})')

@client.event
async def on_message(message):
    pass

# [planning] method: update channel list (check all the channels in the server against database list of channels & update accordingly)

async def update_channels(conn: sqlite3.Connection):
    guild = client.guilds[0]  # assuming the bot is only in one guild
    category = discord.utils.get(guild.categories, name="chapter channels")
    serverChannelIds = {str(channel.id) for channel in guild.channels}
    chapterList = queries.all_chapters(conn)
    for chapter in chapterList:
        stored_channel_id = str(chapter['discord_channel_id'])
        if stored_channel_id not in serverChannelIds:
            print(f"Channel for chapter {chapter['name']} (id: {stored_channel_id}) is missing in the server.")
            new_channel = await guild.create_text_channel(chapter['name'], category=category)
            print(f"Created channel for chapter {chapter['name']} in the server with id {new_channel.id}.")
            conn.execute(
                "UPDATE chapters SET discord_channel_id = ? WHERE id = ?",
                (str(new_channel.id), chapter['id']),
            )
            conn.commit()
            update_chapter_channel_csv(chapter['id'], str(new_channel.id))
            serverChannelIds.add(str(new_channel.id))


def update_chapter_channel_csv(chapter_id: int, discord_channel_id: str) -> None:
    csv_path = Path(__file__).resolve().parent / "db" / "csv" / "chapters.csv"
    with csv_path.open("r", newline="", encoding="utf-8") as csv_file:
        reader = csv.DictReader(csv_file)
        fieldnames = reader.fieldnames
        rows = list(reader)

    if fieldnames is None:
        raise ValueError(f"CSV has no header: {csv_path}")

    chapter_was_updated = False
    for row in rows:
        if row["id"] == str(chapter_id):
            row["discord_channel_id"] = discord_channel_id
            chapter_was_updated = True
            break

    if not chapter_was_updated:
        raise LookupError(f"No chapter with id {chapter_id} found in {csv_path}")

    with csv_path.open("w", newline="", encoding="utf-8") as csv_file:
        writer = csv.DictWriter(csv_file, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)



@tasks.loop(hours=24)
async def reminder_loop():
    await send_reminders()

async def send_reminders():
    today = date.today()
    lessons = queries.lessons_needing_reminder(conn, today)

    for lesson in lessons:
        channel_id = int(lesson["discord_channel_id"])
        channel = client.get_channel(channel_id)
        if channel is None:
            channel = await client.fetch_channel(channel_id)

        days_before = (date.fromisoformat(lesson["lesson_date"]) - today).days
        signups = lesson["signups"]
        needed = lesson["volunteers_needed"]
        remaining = needed - signups
        await channel.send(
            f"**Volunteer reminder:** __{lesson['title']}__ is in {days_before} day(s), on {lesson['lesson_date']}. It still needs **{remaining} volunteer(s)**!\n\nCurrent status: {signups}/{needed} registered."
        )

        queries.record_reminder_sent(
            conn,
            lesson["id"],
            days_before,
            datetime.now().isoformat(sep=" ", timespec="seconds"),
        )

client.run(os.getenv('DISCORD_BOT_TOKEN'))