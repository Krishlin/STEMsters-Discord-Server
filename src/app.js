import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { alertChannelIds, compileRules, findMatches } from './matcher.js';

const configPath = process.env.CONFIG_PATH || fileURLToPath(new URL('../config.json', import.meta.url));
if (!existsSync(configPath)) {
  // config.json holds real member/channel IDs, so it is gitignored and each deployment makes its own.
  console.error(`No config at ${configPath}. Copy config.example.json to config.json and fill in real IDs (README step 5).`);
  process.exit(1);
}
const rules = compileRules(JSON.parse(readFileSync(configPath, 'utf8')));
const alertChannels = alertChannelIds(rules);

if (!process.env.DISCORD_TOKEN) {
  console.error('Missing DISCORD_TOKEN. Copy .env.example to .env and fill it in (README step 3).');
  process.exit(1);
}

// Optional safety net: ignore every server except this one.
const onlyGuild = process.env.DISCORD_GUILD_ID || null;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent, // privileged: enable it in the Developer Portal (README step 1)
  ],
});

const MAX_LEN = 2000; // Discord's hard limit per message

const quote = (text, max = 300) => {
  const short = text.length > max ? `${text.slice(0, max)}…` : text;
  return short.split('\n').map((line) => `> ${line}`).join('\n');
};

const buildBody = ({ keywords, message, rulesHit, pings }) => {
  const lines = [];
  if (pings) lines.push(pings);
  lines.push(`🔔 **Keyword alert:** **${keywords.join(', ')}** from <@${message.author.id}> in <#${message.channelId}>`);
  lines.push(quote(message.cleanContent));
  lines.push(`[Jump to message](${message.url})` + (rulesHit ? ` · rule: ${rulesHit.join(', ')}` : ''));
  return lines.join('\n').slice(0, MAX_LEN);
};

const errText = (err) => `${err.code ?? ''} ${err.message}`.trim();

client.on(Events.MessageCreate, async (message) => {
  // Only plain new messages from people in a server. Skips bots (including this one),
  // webhooks, system messages like "X joined", and DMs sent to the bot.
  if (message.author.bot || message.webhookId || message.system || !message.guild) return;
  if (onlyGuild && message.guildId !== onlyGuild) return;
  if (!message.content) return;

  const channel = message.channel;
  const parentId = channel.isThread() ? channel.parentId : null;
  // Never watch our own alert channels.
  if (alertChannels.has(message.channelId) || (parentId && alertChannels.has(parentId))) return;

  const channelIds = parentId ? [message.channelId, parentId] : [message.channelId];
  const { dms, alerts } = findMatches(message.cleanContent, channelIds, message.author.id, rules);
  if (dms.size === 0 && alerts.size === 0) return;

  // Post in alert channels. Pings are allow-listed so a quoted @everyone never pings anyone.
  for (const [alertChannelId, info] of alerts) {
    const pings = [...info.pingRoles.map((r) => `<@&${r}>`), ...info.pingUsers.map((u) => `<@${u}>`)].join(' ');
    try {
      const target = await client.channels.fetch(alertChannelId);
      await target.send({
        content: buildBody({ keywords: info.keywords, message, rulesHit: info.rules, pings }),
        allowedMentions: { parse: [], roles: info.pingRoles, users: info.pingUsers },
        flags: ['SuppressEmbeds'],
      });
      console.log(`Alert posted in ${alertChannelId} for [${info.keywords.join(', ')}]`);
    } catch (err) {
      // Usually the bot lacks View Channel / Send Messages there.
      console.error(`Alert in ${alertChannelId} failed: ${errText(err)}`);
    }
  }

  for (const [userId, keywords] of dms) {
    try {
      const user = await client.users.fetch(userId);
      await user.send({
        content: buildBody({ keywords, message }),
        allowedMentions: { parse: [] },
        flags: ['SuppressEmbeds'],
      });
      console.log(`DM sent to ${userId} for [${keywords.join(', ')}]`);
    } catch (err) {
      // One bad ID or closed DM shouldn't stop the others. 50007 = user has DMs closed.
      const hint = err.code === 50007 ? ' (DMs closed: use an alertChannel for this person)' : '';
      console.error(`DM to ${userId} failed: ${errText(err)}${hint}`);
    }
  }
});

client.once(Events.ClientReady, (c) => {
  console.log(`Keyword bot ${c.user.tag} running with ${rules.length} rule(s) in ${c.guilds.cache.size} server(s).`);
});

await client.login(process.env.DISCORD_TOKEN);
