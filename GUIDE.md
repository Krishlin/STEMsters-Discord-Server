# Keyword Alerts Bot: Deployment and Operations Guide

Everything about running this bot: how it works, how to set it up, how to deploy it, how to run it day to day, and how to fix it when something goes wrong. The short version of setup is in [README.md](README.md). This guide is the long version.

## Contents

1. [What the bot does](#1-what-the-bot-does)
2. [How it works](#2-how-it-works)
3. [Create the Discord application](#3-create-the-discord-application)
4. [Run it locally and test](#4-run-it-locally-and-test)
5. [Configuration reference](#5-configuration-reference)
6. [Behavior in detail](#6-behavior-in-detail)
7. [Deploying](#7-deploying)
8. [Going live in the real server](#8-going-live-in-the-real-server)
9. [Day-to-day operations](#9-day-to-day-operations)
10. [Troubleshooting](#10-troubleshooting)
11. [Security and privacy](#11-security-and-privacy)
12. [Limits and known gaps](#12-limits-and-known-gaps)
13. [Code map for developers](#13-code-map-for-developers)

---

## 1. What the bot does

It watches the channels it can see in a Discord server. When a member posts a message containing a keyword you chose, it alerts the people you chose:

- **In a private alert channel** (optionally pinging a role such as `@Officers`), and/or
- **By DM** to specific people.

Each alert shows who posted, which channel, the quoted message text, and a link that jumps to the message.

Rules are managed from inside Discord with the `/alerts` command. Officers pick channels, people and roles from Discord's own menus, so nobody copies IDs and nobody restarts anything.

## 2. How it works

```
Member posts a message in #general
        |
        v
Discord sends the message to the bot over a persistent connection (the "gateway")
        |
        v
The bot ignores it if it is from a bot, a webhook, a system event, a DM, another server,
or from one of the bot's own alert channels
        |
        v
The bot checks the text against every rule whose channel list includes this channel
(or its parent channel, for threads). Matching is whole-word and case-insensitive.
        |
        v
For every matching rule: post in its alert channel and/or DM its people.
One DM per person and one post per alert channel, however many keywords or rules matched.
```

Key facts that shape deployment:

- The bot is a **long-running process**. It must be running to see messages. If it is off, messages sent meanwhile are never alerted on (it does not look at history).
- It makes **outbound connections only**: to `discord.com` (API) and `gateway.discord.gg` (live connection). It needs no public URL, no open ports, and no web server.
- Rules live in a small JSON file (`data/rules.json`). Everything else is stateless.
- Run **exactly one copy** of the bot per token. Two copies would each send every alert, so people would get duplicates.

## 3. Create the Discord application

Everything here happens on the website <https://discord.com/developers/applications>. You do not need the Discord desktop app. You need a Discord account, and to add the bot to a server you need the **Manage Server** permission there.

### 3.1 Create the application and bot

1. Open the Developer Portal, sign in, click **New Application**, give it a name, accept the Developer Terms, and click **Create**.
2. The application automatically has a bot user (the **Bot** tab).

### 3.2 Turn on the Message Content intent

On the **Bot** tab, under **Privileged Gateway Intents**, switch on **Message Content Intent** and click **Save Changes**.

Without it Discord sends the bot messages with empty text, so no keyword can ever match. If the bot starts and then exits with `Used disallowed intents`, this switch is off. The other two intents (Presence, Server Members) stay off.

Privileged intents like this one can be switched on freely for bots in fewer than 100 servers. Beyond that Discord requires verification. This bot is meant for one server, so that does not matter here.

### 3.3 Get the bot token

On the **Bot** tab, click **Reset Token**, confirm (Discord may ask for your password or a 2FA code), and copy the token. **Discord shows it only once.** If you lose it, reset it again, which invalidates the old one.

Treat the token like a password:

- Put it only in the host's environment variables or in a local `.env` file (which is gitignored).
- Never paste it in chat, tickets, screenshots or commits.
- If it ever leaks, click **Reset Token** immediately. The old token stops working at once.

### 3.4 Make the bot private

By default anyone who obtains your invite link can add the bot to their own server. To prevent that:

1. **Installation** tab: set **Install Link** to **None** and save. (Discord will not let you make a bot private while it has a default install link.)
2. **Bot** tab: switch **Public Bot** off and save.

Only the application's owner (or a member of its Developer Portal team) can add a private bot to servers. The invite URL in 3.5 still works for them.

### 3.5 Invite the bot to a server

Build this URL, replacing `YOUR_APPLICATION_ID` with the **Application ID** from the **General Information** tab:

```
https://discord.com/oauth2/authorize?client_id=YOUR_APPLICATION_ID&scope=bot%20applications.commands&permissions=68608
```

- `scope=bot applications.commands`: **both are required.** `bot` adds the bot, and `applications.commands` lets it create the `/alerts` command.
- `permissions=68608` is the sum of three permissions: View Channels (1024), Send Messages (2048) and Read Message History (65536). These are all the bot needs. It does not need Administrator or anything else.

Open the URL while signed in, choose the server from the dropdown (it only lists servers where you have Manage Server), click **Continue**, review the permissions, and click **Authorize**. Discord may show a CAPTCHA, which you complete yourself.

To skip the dropdown, add `&guild_id=SERVER_ID&disable_guild_select=true` to the URL.

### 3.6 Developer Mode (to copy IDs)

In Discord: **User Settings, Advanced, Developer Mode** on. Then right-click a server, channel, role or person and choose **Copy ID** (or **Copy Server ID**). You need this only for `.env` values like `DISCORD_GUILD_ID`. The `/alerts` command never asks for IDs.

## 4. Run it locally and test

Requirements: Node.js 20.12 or newer (`node --version`).

```bash
git clone https://github.com/Krishlin/STEMsters-Discord-Server.git
cd STEMsters-Discord-Server
npm install
cp .env.example .env
```

Edit `.env`: set `DISCORD_TOKEN`, and set `DISCORD_GUILD_ID` to your **test** server's ID. Then:

```bash
npm start
```

A healthy start prints a line like:

```
Keyword bot YourBot#1234 is running: 0 rule(s) loaded from empty, /alerts registered in 1 server(s).
```

### Test in a private server first

1. Create a throwaway server (Discord's **+** button, **Create My Own**, **For me and my friends**).
2. Invite the bot to it (3.5).
3. Create a second text channel, for example `#leadership-alerts`.
4. In `#general`, type `/alerts add`, fill in `name`, `keywords`, and choose `alert_channel: #leadership-alerts`.
5. Post a message containing a keyword in `#general`. Within a second or two the alert should appear in `#leadership-alerts`.

Notes for testing:

- You will not get a DM about **your own** messages. To test DMs, post from a second account.
- The bot ignores messages in its own alert channels, so test from a different channel.

Run the automated tests any time with `npm test`. They use fake Discord objects and need no token or network.

## 5. Configuration reference

### 5.1 Environment variables

Set these in `.env` locally, or as environment variables on a host.

| Variable | Required | Meaning |
| --- | --- | --- |
| `DISCORD_TOKEN` | Yes | The bot token from section 3.3. |
| `DISCORD_GUILD_ID` | No | If set, the bot ignores every server except this one, both for alerts and for `/alerts`. Strongly recommended. |
| `ALERTS_ADMIN_ROLE_ID` | No | A role ID whose members may use `/alerts` in addition to anyone with Manage Server. |
| `RULES_PATH` | No | Where rules are saved. Default `data/rules.json`. On a host, point this at a persistent volume (for example `/data/rules.json`). |
| `CONFIG_PATH` | No | Path to an optional starter `config.json` (section 5.4). Default `config.json` in the project folder. |

An empty value (`DISCORD_GUILD_ID=`) counts as not set.

### 5.2 The `/alerts` command

Only people with **Manage Server** can see and use it (Discord hides it from everyone else, and the bot checks again). Replies are private to whoever ran the command. Changes apply instantly and are saved to disk.

| Subcommand | What it does |
| --- | --- |
| `/alerts add` | Create a rule. Required: `name`, `keywords` (comma-separated). Then choose who is told: `alert_channel` and/or `dm_user`. Optional: `watch_channel` (limit to one channel), `ping_role` (needs an `alert_channel`). |
| `/alerts list` | Show every rule. |
| `/alerts keywords` | Add and/or remove keywords on a rule. |
| `/alerts dm` | Add or remove a person who gets a DM for a rule. |
| `/alerts watch` | Add or remove a channel the rule watches. With none left, the rule watches all channels. |
| `/alerts remove` | Delete a rule. |

Rule names autocomplete as you type. Names are case-insensitive and must be unique.

Rules to know:

- Every rule needs at least one of `alert_channel` or a DM person. An edit that would leave a rule with nobody to notify (for example removing its only DM person) is refused and nothing changes.
- A rule can have several DM people (add them one at a time with `/alerts dm`). It has one alert channel.
- To give two channels different keywords, create two rules, each with its own `watch_channel` and `keywords`.

Example: watch `#events` for "deadline" and alert the officers, plus a separate rule for `#fundraising`:

```
/alerts add name: Deadlines keywords: deadline, due date watch_channel: #events alert_channel: #leadership-alerts ping_role: @Officers
/alerts add name: Money keywords: budget, invoice, reimbursement watch_channel: #fundraising alert_channel: #leadership-alerts
```

### 5.3 How rules are saved

Rules are stored in `data/rules.json` (or `RULES_PATH`). It is plain JSON, written atomically (a crash cannot leave a half-written file). It holds only IDs and keywords, never message text.

```json
{
  "rules": [
    {
      "name": "Deadlines",
      "keywords": ["deadline", "due date"],
      "channels": ["<channel id>"],
      "dm": [],
      "alertChannel": "<channel id>",
      "pingRoles": ["<role id>"],
      "pingUsers": []
    }
  ]
}
```

You can edit this file by hand while the bot is **stopped**. The bot loads it at startup only; editing it while running has no effect and the next `/alerts` change would overwrite it.

### 5.4 The optional starter `config.json`

If you want rules in place before anyone uses `/alerts`, copy `config.example.json` to `config.json` and fill in real IDs. On the **very first start** (when `rules.json` does not exist yet), those rules are copied in. After that `rules.json` is the source of truth and `config.json` is ignored. `config.json` is gitignored because it holds real member and channel IDs.

## 6. Behavior in detail

### Matching

- **Whole words, case-insensitive.** `help` matches "Help!" and "can someone HELP me" but not "helpful".
- **Phrases work.** `help needed` matches across extra spaces and line breaks, and does not match "help is needed".
- **Symbols work.** Keywords like `C++` or `#launch` match correctly.
- **Unicode letters count as letters.** Accents and non-Latin scripts follow the same whole-word rule.
- Matching runs on the readable form of the message, where `<@123>` mentions appear as names.

### Delivery

- **One DM per person per message.** If a message hits several keywords or several rules, each person gets a single DM listing all the keywords.
- **One post per alert channel per message**, likewise.
- **Authors are never DMed about their own message.** Alert-channel posts still happen.
- **Alert-channel posts can ping**: only the rule's `ping_role` / `ping_users`. A quoted `@everyone` or role mention inside the flagged message never pings anyone.
- Alerts quote at most 300 characters of the message and stay within Discord's 2000-character limit. Link previews are suppressed.

### What the bot ignores

- Messages from bots (including itself) and webhooks.
- System messages (joins, pins, boosts) and messages with no text (images only).
- Direct messages sent to the bot.
- Other servers, when `DISCORD_GUILD_ID` is set.
- Edited messages and deleted messages (it reacts to new messages only).
- **Its own alert channels, and threads inside them**, so an alert can never trigger another alert.

### Channels and threads

- A rule with no channels watches every channel the bot can see.
- A rule pinned to a channel also covers **threads** started inside that channel.
- Voice channel text chat and forum posts: forum channels can be watched; voice channels cannot be chosen.

### Failures

- **A person with DMs closed** cannot be DMed (Discord error 50007). The bot logs it, skips that person, and still alerts everyone else. Use an alert channel for those people.
- **An alert channel the bot cannot post in** (error 50001 Missing Access or 50013 Missing Permissions) is logged. DMs for the same message still go out.

## 7. Deploying

> **Status: no host yet.** The bot has been built and tested end to end in a private test server, but it is not deployed anywhere, so it only runs while someone starts it by hand. **STEMsters needs somewhere to host this bot (and any other bots we add) before it can watch the real server.** Someone needs to pick a host and own it. See [7.6 Hosting options checked so far](#76-hosting-options-checked-so-far).

### 7.1 What any host must provide

| Need | Why |
| --- | --- |
| **Always on** | The bot only sees messages while running. |
| **Outbound internet** to `discord.com` and `gateway.discord.gg` | Some school and campus networks block `discord.com`, which stops the bot. If your own network blocks it, host the bot elsewhere. |
| **Node 20.12+** (or Docker) | Runtime. |
| **Environment variables** | At least `DISCORD_TOKEN`. |
| **A persistent disk or volume** | So `/alerts` rules survive restarts and redeploys. Without one, rules reset to empty each time and officers would have to re-add them. |
| **One instance only** | Two copies send duplicate alerts. |

The bot is tiny (a few tens of MB of memory), so the smallest instance on any host is enough.

### 7.2 Choosing a host

| Option | Good for | Watch out for |
| --- | --- | --- |
| **A Docker platform** (Railway, Fly.io, Render) | Least maintenance; deploys from GitHub. | Persistent volumes are often a paid feature or need setup, and pricing and free tiers change often, so check each provider's current plans. |
| **A small VPS** (any provider) | Full control; cheap and predictable. | You manage updates and restarts yourself. |
| **A Raspberry Pi or spare computer** at home or school | Free. | Needs reliable power and Wi-Fi, and the network must not block Discord. |
| **Your own laptop** | Fine for testing only. | The bot stops when the laptop sleeps or closes. |

The repository includes a `Dockerfile`. It builds a small Node 22 image, installs production dependencies, and runs `node src/app.js`. It sets `RULES_PATH=/data/rules.json`, so mount your persistent volume at `/data`. The Dockerfile was written but could not be test-built on the machine used to develop this bot (no Docker there), so run one build locally before relying on it: `docker build -t keyword-alerts .`

### 7.3 Docker platforms (general recipe)

The steps are the same everywhere; only the button names differ:

1. Create a new service from the GitHub repository (use the branch or release you want to run).
2. Choose the Dockerfile build (most platforms detect it).
3. Set the environment variable `DISCORD_TOKEN`. Also set `DISCORD_GUILD_ID` and optionally `ALERTS_ADMIN_ROLE_ID`.
4. Attach a **persistent volume** mounted at `/data`.
5. Make it a **worker or background service** with **no HTTP port and no health check on a port**, because the bot runs no web server. If the platform insists on a port, pick a worker-type service instead.
6. Set the instance count to **1** and turn off autoscaling.
7. Deploy, then read the logs for the healthy start line (section 4).

Platform notes (verify against each provider's current docs):

- **Fly.io:** `fly launch` (decline the database and web service prompts), `fly volumes create data --size 1`, add a `[mounts]` section with `source = "data"` and `destination = "/data"` to `fly.toml`, `fly secrets set DISCORD_TOKEN=...`, then `fly deploy`. Keep the app to a single machine.
- **Railway:** create a service from the repo, add a Volume mounted at `/data`, set variables in the Variables tab.
- **Render:** use a **Background Worker** (not a Web Service). A persistent disk mounted at `/data` is needed for rules to survive redeploys, and may require a paid instance type.

### 7.4 A VPS, Raspberry Pi or spare computer

Install Node 22 (or 20.12+) and git, then:

```bash
git clone https://github.com/Krishlin/STEMsters-Discord-Server.git
cd STEMsters-Discord-Server
npm ci --omit=dev
cp .env.example .env     # then edit .env: set DISCORD_TOKEN and DISCORD_GUILD_ID
```

Keep it running with **systemd** so it starts on boot and restarts on crashes. Create `/etc/systemd/system/keyword-alerts.service` (adjust `User` and paths):

```ini
[Unit]
Description=STEMsters keyword alerts Discord bot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=botuser
WorkingDirectory=/home/botuser/STEMsters-Discord-Server
ExecStart=/usr/bin/node --env-file=.env src/app.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Then:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now keyword-alerts
sudo systemctl status keyword-alerts      # should say active (running)
journalctl -u keyword-alerts -f           # live logs
```

On a machine without systemd, `pm2` also works: `npm install -g pm2`, `pm2 start src/app.js --name keyword-alerts --node-args="--env-file=.env"`, `pm2 save`, `pm2 startup`.

Rules are saved in `data/rules.json` inside the project folder on these hosts, which is already persistent.

### 7.5 Updating the bot

- **Docker platform:** merge to the branch the service tracks (or redeploy), and the platform rebuilds. Rules persist if the volume is attached.
- **VPS or Pi:** `git pull && npm ci --omit=dev && sudo systemctl restart keyword-alerts`.

Updating causes a few seconds of downtime during the restart. Messages posted in that window are not alerted on.

### 7.6 Hosting options checked so far

Nothing is deployed. These are the free options looked at on 2026-12-02, from each provider's own pages. Free tiers change often, so recheck before relying on any of them.

| Host | What its pages say | Fit |
| --- | --- | --- |
| **Railway Free plan** | $0 with $1 of monthly usage credit, no card, 0.5 GB volume. A service holding a websocket stays awake. At about $10 per GB of memory per month, the bot's ~52 MB (measured without connecting) would cost roughly $0.50 a month. | Best fit on paper, but the $1 limit is tight. The account used for the attempt was told "Your trial has expired. Please select a plan", so a free plan may need to be chosen first. Not deployed. |
| **Oracle Cloud Always Free** | Always-on VMs with disk, but "idle" instances (7-day 95th percentile CPU, network and, on Arm, memory all under 20%) may be reclaimed. | Free, but a quiet bot would count as idle. Setup is more involved. |
| **Google Cloud e2-micro** | One free VM in us-west1, us-central1 or us-east1, billing account required. | Could not confirm whether its public IPv4 address is charged. |
| **Render Free** | No free background workers, and free web services have no persistent disk and spin down. | Does not work for this bot. |
| **Vercel** | Serverless functions only. | Cannot run it. Reading messages needs a long-lived gateway connection. |
| **A spare computer or Raspberry Pi** | Free. | Must stay on, and its network must not block `discord.com`. |

Open questions for whoever owns hosting: who pays (if anything), whose account it lives under, and whether the same host will run future STEMsters bots. One host can run several bots as separate processes or services, each with its own token and its own persistent volume.

## 8. Going live in the real server

Do this only after the bot works in your test server.

1. **Invite the bot** to the real server with the URL from 3.5. You need Manage Server there. The app is private, so **only the application's owner (or a member of its Developer Portal team) can authorize it**, and that person also needs Manage Server on the target server. If the server's owner is someone else, either have them use the link after you add them to the application's team, or ask them to grant the right account Manage Server.
2. **Set `DISCORD_GUILD_ID`** to the real server's ID (or clear it) and restart.
3. **Create a private alert channel**, for example `#leadership-alerts`, visible only to the higher-ups. Make sure the bot's role can **View Channel** and **Send Messages** there. Check the channel's permission overrides, because a deny override on `@everyone` also applies to the bot unless the bot is allowed explicitly.
4. **Give the bot View Channel on the channels you want watched.** If a channel is hidden from the bot (private channels, category overrides), it sees nothing there. That is also how you keep it out of channels it should not read.
5. **Decide who can run `/alerts`.** By default only members with Manage Server. To let officers without that permission use it, set `ALERTS_ADMIN_ROLE_ID` to their role. Discord also lets server admins restrict the command per role under **Server Settings, Integrations**.
6. **Create the real rules** with `/alerts add` and `/alerts list` to review them.
7. **Tell your members** the bot exists and what it flags (see section 11).
8. **Test once in the real server** with a harmless keyword, then remove the test rule.

## 9. Day-to-day operations

| Task | How |
| --- | --- |
| See what rules exist | `/alerts list` |
| Change keywords, people or channels | `/alerts keywords`, `/alerts dm`, `/alerts watch` |
| Pause a rule | Remove it (`/alerts remove`) and re-add it later. There is no pause switch. |
| Check the bot is alive | Look for it online in the member list, or check the host logs for the healthy start line. |
| Read logs | Docker platforms: the service's Logs tab. systemd: `journalctl -u keyword-alerts -f`. Logs contain keywords and IDs, not message text. |
| Restart | Restart the service on the host. Rules persist. |
| Back up the rules | Copy the `rules.json` file. It is small. To restore, stop the bot, put the file back, start the bot. |
| Rotate the token (routine or after a leak) | Developer Portal, Bot tab, Reset Token, then update `DISCORD_TOKEN` on the host and restart. The old token dies the moment you reset. |
| Hand the bot to the next officer | Add them as a **team member** on the application (Developer Portal, **Teams**) or move ownership; they then need the host login. Update who holds the token. Reset the token when someone leaves. |
| Remove the bot from a server | Server Settings, Integrations, or kick it. Rules stay saved. |

## 10. Troubleshooting

**The bot is online but no alerts arrive**

1. Is **Message Content Intent** on and saved (3.2)? This is the most common cause. Without it every message arrives empty.
2. Does the rule's keyword actually match? Matching is whole-word: `deadline` matches "the deadline moved" but not "deadlines". Add both forms.
3. Does the rule's `watch_channel` include the channel you are testing in? `/alerts list` shows it.
4. Can the bot **see** the channel (View Channel permission, category overrides)?
5. Are you testing DMs with the same account that posts? Authors are not DMed about their own messages.
6. Are you testing in the alert channel? The bot ignores its own alert channels.
7. Look at the logs: `Alert posted in ...` or `DM sent to ...` means the bot acted; an error line says why not.

**`/alerts` does not appear**

- The bot was invited without the `applications.commands` scope. Re-invite with the full URL in 3.5 (re-authorizing adds the scope without removing the bot).
- `DISCORD_GUILD_ID` is set to a different server than the one you are looking at.
- The bot is not running, or its start line said `registered in 0 server(s)`. Restart after inviting. (A bot running when it is invited registers the command itself.)
- You do not have Manage Server. Discord hides the command from members without it.
- Restart the Discord client (Ctrl/Cmd+R on the web app) to refresh the command list.

**`Used disallowed intents` on startup**: turn on Message Content Intent (3.2) and save, then restart.

**`An invalid token was provided` on startup**: the token is wrong, was reset, or has stray spaces. Reset it again and update the host's variable.

**`Missing DISCORD_TOKEN`**: the variable is not set where the bot runs. On a host, set it in the host's dashboard, not in a `.env` file (the Docker image does not include `.env`).

**DM failed with code 50007**: that person has DMs from server members turned off. Switch them to an alert channel.

**Alert channel error 50001 or 50013**: the bot lacks View Channel or Send Messages in that channel. Check channel permission overrides.

**The bot cannot connect at all (timeouts, `ETIMEDOUT`)**: the network blocks Discord. Some school and campus networks block `discord.com` while leaving `gateway.discord.gg` reachable, which looks half-working. Test with `curl -I https://discord.com/api/v10/gateway` from the host. If it hangs, host the bot on a different network.

**Rules disappeared after a redeploy**: the host has no persistent volume at `RULES_PATH`. Attach one (7.1) and re-add the rules.

**Everyone gets duplicate alerts**: two copies of the bot are running with the same token (for example an old deployment plus a new one, or a laptop left running). Stop all but one.

**An edit was refused**: the message names the reason, for example "needs dm and/or alertChannel" (a rule must always notify someone) or "same name". Fix and retry.

## 11. Security and privacy

- **Least privilege.** The bot needs only View Channels, Send Messages and Read Message History. Do not give it Administrator.
- **Token.** Only on the host and in a gitignored `.env`. Never in git, chat or screenshots. Reset it if there is any doubt. The repository's `.gitignore` excludes `.env`, `config.json` and `data/`.
- **Private app.** Public Bot off and Install Link None (3.4), so strangers cannot add it elsewhere.
- **Server pinning.** `DISCORD_GUILD_ID` makes the bot ignore every server except yours.
- **Who can change rules.** Manage Server, plus the optional `ALERTS_ADMIN_ROLE_ID`. Anyone who can use `/alerts` can make the bot read keywords across channels and DM people, so give it only to trusted officers.
- **What the bot reads.** Every message in every channel it can see. It does **not** store messages: it keeps nothing but rules (keywords and IDs), and logs only keywords and IDs. An alert copies up to 300 characters of the flagged message into the alert channel or DM, so the alert channel should be private.
- **Be open with members.** Tell them a bot flags certain words for the officers, and what the words are in general terms. Keep the keyword list focused (safety, deadlines, funds) and avoid broad words.
- **The public repository** contains no IDs, tokens or member data.

## 12. Limits and known gaps

- **Online only.** No catching up on messages posted while the bot was down.
- **New messages only.** Edits and deletions are not rechecked.
- **Whole-word matching.** No fuzzy matching, plurals or typo tolerance; add each form you care about.
- **One alert channel per rule.** Use several rules for several channels.
- **One DM at a time via `/alerts dm`.** Several DM people per rule are possible, added one by one.
- **No pause switch.** Remove and re-add a rule.
- **Single process.** No sharding or multi-instance support, which this scale does not need.
- **Rules are stored in a local file.** Moving hosts means copying `rules.json`.
- **DMs depend on the recipient's privacy settings.**
- **The Dockerfile and platform recipes** in section 7 are standard patterns but have not all been test-deployed. Check the provider's current docs.

## 13. Code map for developers

| File | Role |
| --- | --- |
| `src/app.js` | Entry point. Reads env vars, builds the store, connects to Discord, wires events. |
| `src/matcher.js` | Pure logic: keyword matching, rule validation, who-gets-what routing. No Discord calls. |
| `src/handler.js` | The new-message handler. Takes a client and a rules getter, so it is testable with fakes. |
| `src/commands.js` | The `/alerts` command definition, its handler, autocomplete, permission check, command registration. |
| `src/store.js` | Holds rules, validates every change, saves atomically to `rules.json`. |
| `test/` | Unit tests (`npm test`) using fake messages and interactions. No token or network needed. |
| `config.example.json` | Shape of the optional starter config. |
| `Dockerfile` | Container image for Docker hosts. |

Design choices worth knowing:

- Edits go through `store.mutate`, which applies a change to a copy, validates the whole result, and only then keeps and saves it. A bad edit changes nothing.
- The handler reads the current rules on every message, which is why `/alerts` changes apply with no restart.
- Pings use Discord's `allowedMentions` allow-list, so message text can never cause an unwanted ping.

To add a feature: put routing logic in `matcher.js` with a test, put Discord I/O in `handler.js` or `commands.js` with a test using the fakes in `test/`, then run `npm test`.
