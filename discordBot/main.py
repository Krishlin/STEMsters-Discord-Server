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
guild: discord.Guild  # set in on_ready, before anything uses it
# for testing purposes only ! delete in prod

@client.event
async def on_ready():
    global guild  # assign the module-level guild, not a new local variable
    print(f'We have logged in as {client.user}')
    guild = client.guilds[0] # assuming the bot is only in one guild

    await update_channels(conn)
    await update_roles(conn)
    if not reminder_loop.is_running():
        reminder_loop.start()

    # for guild in client.guilds:
    #     print(f'Connected to guild: {guild.name} (id: {guild.id})')
    #     for channel in guild.channels:
    #         print(f'Channel: {channel.name} (id: {channel.id})')

@client.event
async def on_message(message):
    pass

# update roles list; creates new access roles for each channel that does not already have a role, and renames a role if its name does not match the chapter's name.
async def update_roles(conn: sqlite3.Connection):
    # The DB stores no role ids, so a chapter's access role is found through its channel:
    # it is the role with a "view channel" permission overwrite on that channel.
    for chapter in queries.all_chapters(conn):
        channel = guild.get_channel(int(chapter['discord_channel_id']))
        if channel is None:
            print(f"Channel for chapter {chapter['name']} not found; skipping its role.")
            continue

        role = find_access_role(channel, chapter['name'])
        if role is None:
            role = await guild.create_role(name=chapter['name'], reason="Access role for chapter channel")
            # Only members with the role can see the channel; the bot keeps access so it can still post reminders.
            await channel.set_permissions(role, view_channel=True)
            await channel.set_permissions(guild.me, view_channel=True)
            await channel.set_permissions(guild.default_role, view_channel=False)
            print(f"Created access role '{role.name}' for channel {channel.name} (id: {channel.id}).")
        elif role.name != chapter['name']:
            old_name = role.name
            await role.edit(name=chapter['name'], reason="Chapter name changed")
            print(f"Renamed access role '{old_name}' to '{chapter['name']}'.")


def find_access_role(channel: discord.abc.GuildChannel, chapter_name: str) -> discord.Role | None:
    # Roles allowed to view this channel, skipping members, @everyone, bot-managed roles,
    # administrator roles, and roles at or above the bot's own top role (the bot can't edit those).
    bot_top_role = channel.guild.me.top_role
    candidates = [
        target for target, overwrite in channel.overwrites.items()
        if isinstance(target, discord.Role)
        and not target.is_default()
        and not target.managed
        and not target.permissions.administrator
        and target < bot_top_role
        and overwrite.view_channel is True
    ]
    if not candidates:
        return None
    # If several roles can view the channel, prefer the one already named after the chapter.
    for role in candidates:
        if role.name == chapter_name:
            return role
    return candidates[0]


# [planning] method: update channel list (check all the channels in the server against database list of channels & update accordingly)

async def update_channels(conn: sqlite3.Connection):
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
    print(f"Sending {len(lessons)} reminders... ")

    for lesson in lessons:
        channel_id = int(lesson["discord_channel_id"])
        chapter = queries.all_chapters(conn)[int(lesson["id"])]["name"]
        channel  = guild.get_channel(channel_id)
        if channel is None:
            channel = await guild.fetch_channel(channel_id)

        days_before = (date.fromisoformat(lesson["lesson_date"]) - today).days
        signups = lesson["signups"]
        needed = lesson["volunteers_needed"]
        remaining = needed - signups
        role = find_access_role(channel, chapter) # type: ignore

        message = f"{role.mention if role else ""} **Volunteer reminder 📌**\n__{lesson['title']}__ is in {days_before} day(s), on {lesson['lesson_date']}. It still needs **{remaining} volunteer(s)**!\n\nCurrent status: {signups}/{needed} registered."
        await channel.send(message) # type: ignore
        print("Sent message: "+message)

        queries.record_reminder_sent(
            conn,
            lesson["id"],
            days_before,
            datetime.now().isoformat(sep=" ", timespec="seconds"),
        )

client.run(os.getenv('DISCORD_BOT_TOKEN'))