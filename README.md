# Discord Keyword Alerts

A Discord bot that watches your server's channels for keywords. When one shows up, it can **DM chosen people**, **post in an alert channel** (optionally pinging a role such as `@Officers`), or both. Each alert shows who posted, the channel, the message text and a jump link.

- **Managed from inside Discord** with the `/alerts` command: pick channels, people and roles from menus. No IDs to copy and no restarts.
- Each rule has its own channels and keywords, so `#events` can watch "deadline" while `#fundraising` watches "budget".
- Real time, no polling. Free. Needs only Node.js 20.12 or newer and a computer that stays on.
- No public URL needed: the bot connects out to Discord.

You do **not** need the Discord desktop app. The bot is created on the Developer Portal website, and everything else works in the browser at <https://discord.com/app>.

For the full deployment and operations guide (hosting, configuration reference, troubleshooting, security), see [GUIDE.md](GUIDE.md).

## Setup (about 10 minutes)

**1. Create the bot (website only).**
1. Go to <https://discord.com/developers/applications> and log in with your Discord account → **New Application**.
2. **Bot** tab → under **Privileged Gateway Intents**, turn on **Message Content Intent** and save. Without it the bot sees empty messages.
3. **Bot** tab → **Reset Token** → copy it. Treat it like a password.

**2. Add it to your server.** **OAuth2 → URL Generator** → tick **both** `bot` and `applications.commands`. Under bot permissions tick **View Channels**, **Send Messages** and **Read Message History**. Open the generated URL and pick your server (you need Manage Server permission there).

**3. Add the token.**

```bash
cp .env.example .env
```

Paste the token as `DISCORD_TOKEN`. Optionally set `DISCORD_GUILD_ID` (right-click the server icon → Copy Server ID, needs Developer Mode) so the bot ignores any other server. Never commit `.env`; it is already in `.gitignore`.

**4. Install and run.**

```bash
npm install
```

```bash
npm start
```

The terminal prints `Keyword bot <name> is running: … /alerts registered in 1 server(s).` once it is connected.

**5. Create rules in Discord with `/alerts`.** Type `/alerts` in any channel. Only people with the **Manage Server** permission can see and use it (you can also allow one extra role with `ALERTS_ADMIN_ROLE_ID`). Replies are private to whoever ran the command.

| Command | What it does |
| --- | --- |
| `/alerts add` | Create a rule. Give a `name` and `keywords` (comma-separated), then choose who is told: an `alert_channel` (optionally with a `ping_role`) and/or a `dm_user`. Add `watch_channel` to limit the rule to one channel; leave it out to watch all channels. |
| `/alerts list` | Show every rule. |
| `/alerts keywords` | Add or remove keywords on a rule. |
| `/alerts dm` | Add or remove a person who gets a DM for a rule. |
| `/alerts watch` | Add or remove a channel a rule watches. With none left, the rule watches all channels. |
| `/alerts remove` | Delete a rule. |

Example: to watch `#events` for "deadline" and alert the officers, run
`/alerts add name: Deadlines keywords: deadline, due date watch_channel: #events alert_channel: #leadership-alerts ping_role: @Officers`.
Then add a second rule for `#fundraising` with different keywords. Rules take effect immediately.

How alerts behave:
- One message that hits several keywords or rules gives each person **one** DM and each alert channel **one** post.
- Nobody is DMed about their own message (the alert channel still posts).
- The bot never watches its own alert channels, so alerts can't trigger alerts.
- Mentions inside the quoted text never ping anyone. Only the rule's `ping_role` does.
- An edit that would leave a rule with nobody to notify is refused.

## Where rules are saved

Rules are saved to `data/rules.json` (gitignored) so they survive restarts. Set `RULES_PATH` to put the file elsewhere, for example on a persistent volume on your host. On a host without persistent storage the file is lost on every redeploy, so rules would reset.

`config.json` is **optional**. If it exists on the very first start, its rules are copied in as a starting set (copy `config.example.json` and use real IDs). After that, `data/rules.json` is the source of truth and `config.json` is ignored. Its format is documented in `config.example.json`: each rule has `keywords`, optional `channels`, `dm` (user IDs), `alertChannel`, and `pingRoles` / `pingUsers`. IDs are 17-20 digit numbers in quotes (Developer Mode → right-click → Copy ID).

## Channel visibility

The bot only sees channels where its role has **View Channel**. To keep it out of a private channel, don't give it access. To make it watch one, grant it. For the alert channel it also needs **Send Messages**; keep that channel private to your higher-ups.

## Test it

Create a rule, then post one of its keywords in a watched channel from an account that is not the DM recipient. The alert should land in a second or two. Run the unit tests with:

```bash
npm test
```

## Keeping it running

> **Needs a host.** This bot is not deployed anywhere yet. STEMsters needs somewhere to host it (and any future bots) before it can watch the real server. Options checked so far are in [GUIDE.md section 7.6](GUIDE.md#76-hosting-options-checked-so-far).

The bot only works while `npm start` is running. For always-on use, run it on any machine or small host that runs Node (Railway, Render, Fly.io, a Raspberry Pi), set `DISCORD_TOKEN` as an environment variable there, and give it a persistent volume for `RULES_PATH`.

## Limits

- DMs fail if the person has DMs from server members turned off. The log says so (error 50007). Use an `alert_channel` for those people.
- Ignores edited messages, bot messages and webhooks.
- The bot reads every message in channels it can see. Tell your members it exists and keep the keyword list focused.
