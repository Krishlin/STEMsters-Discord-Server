# Discord Keyword Alerts

A Discord bot that watches your server's channels for keywords. When one shows up, it can **DM chosen people**, **post in an alert channel** (optionally pinging a role such as `@Officers`), or both. Each alert shows who posted, the channel, the message text and a jump link.

- Each rule has its own channels and keywords, so `#events` can watch "deadline" while `#fundraising` watches "budget".
- Real time, no polling. Free. Needs only Node.js 20.12 or newer and a computer that stays on.
- No public URL needed: the bot connects out to Discord.

## Setup (about 10 minutes)

**1. Create the bot.**
1. Go to <https://discord.com/developers/applications> → **New Application**.
2. **Bot** tab → under **Privileged Gateway Intents**, turn on **Message Content Intent** and save. Without it the bot sees empty messages.
3. **Bot** tab → **Reset Token** → copy it.

**2. Add it to your server.** **OAuth2 → URL Generator** → tick `bot`. Under bot permissions tick **View Channels**, **Send Messages** and **Read Message History**. Open the generated URL and pick your server (you need Manage Server permission).

**3. Add the token.**

```bash
cp .env.example .env
```

Paste the token as `DISCORD_TOKEN`. Optionally set `DISCORD_GUILD_ID` so the bot ignores any other server. Never commit `.env`; it is already in `.gitignore`.

**4. Get the IDs you need.** In Discord: **User Settings → Advanced → Developer Mode**. Then right-click a user, channel or role → **Copy ID**. Keep every ID in quotes in `config.json`.

**5. Set up rules.** Copy `config.example.json` to `config.json` (it is gitignored, so real IDs never reach the public repo) and edit it:

```bash
cp config.example.json config.json
```

```json
{
  "rules": [
    {
      "name": "Urgent anywhere",
      "keywords": ["urgent", "asap", "help needed"],
      "dm": ["111111111111111111"],
      "alertChannel": "222222222222222222",
      "pingRoles": ["333333333333333333"]
    },
    {
      "name": "Deadlines in #events",
      "keywords": ["deadline", "due date"],
      "channels": ["444444444444444444"],
      "dm": ["111111111111111111"]
    }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `keywords` | Words or phrases. Matching ignores case and only counts whole words ("help" does not match "helpful"). Required. |
| `channels` | Channel IDs this rule watches. Threads inside a listed channel count too. Leave it out (or `[]`) to watch every channel the bot can see. |
| `dm` | User IDs to DM. Optional. |
| `alertChannel` | Channel ID to post the alert in. Optional. |
| `pingRoles` / `pingUsers` | Role / user IDs to @mention in the alert channel post. Optional. |

Every rule needs `dm`, `alertChannel`, or both. Add as many rules as you like.

How alerts behave:
- One message that hits several keywords or rules gives each person **one** DM and each alert channel **one** post.
- Nobody is DMed about their own message (the alert channel still posts).
- The bot never watches its own alert channels, so alerts can't trigger alerts.
- Mentions inside the quoted text never ping anyone. Only `pingRoles` / `pingUsers` do.

**6. Install and run.**

```bash
npm install
```

```bash
npm start
```

The terminal prints `Keyword bot <name> running…` once it is connected.

## Channel visibility

The bot only sees channels where its role has **View Channel**. To keep it out of a private channel, don't give it access. To make it watch one, grant it. For the alert channel it also needs **Send Messages**; keep that channel private to your higher-ups.

## Test it

Post a message with one of your keywords in a watched channel, from an account that is not in `dm`. The alert should land in a second or two. Run the unit tests with:

```bash
npm test
```

## Keeping it running

The bot only works while `npm start` is running. For always-on use, run it on any machine or small host that runs Node (Railway, Render, Fly.io, a Raspberry Pi) and set `DISCORD_TOKEN` as an environment variable there.

## Limits

- DMs fail if the person has DMs from server members turned off. The log says so (error 50007). Use an `alertChannel` for those people.
- Ignores edited messages, bot messages and webhooks.
- Restart the bot after you change `config.json`.
- The bot reads every message in channels it can see. Tell your members it exists and keep the keyword list focused.
