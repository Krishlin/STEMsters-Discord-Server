import discord, os
from dotenv import load_dotenv

load_dotenv()

intents = discord.Intents.default()
intents.message_content = True

client = discord.Client(intents=intents)

# for testing purposes only ! delete in prod

@client.event
async def on_ready():
    print(f'We have logged in as {client.user}')

@client.event
async def on_message(message):
    if message.author == client.user:
        return

    if message.content.startswith('!hello'):
        await message.channel.send('Hello!')

# [planning] method: update channel list (check all the channels in the server against databse list of channels & update accordingly)

# [planing] method: daily check of each of the events within 5 days and conditionally send reminder to the appropiate chapter's channel

client.run(os.getenv('DISCORD_BOT_TOKEN'))