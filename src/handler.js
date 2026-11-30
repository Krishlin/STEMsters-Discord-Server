import { alertChannelIds, findMatches } from './matcher.js';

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

// Builds the messageCreate handler. Kept separate from the Discord login so it can be
// tested with fake messages and a fake client.
export function createHandler({ client, rules, onlyGuild = null, log = console }) {
  // `rules` is an array, or a function returning the current array (so /alerts edits apply live).
  const getRules = typeof rules === 'function' ? rules : () => rules;

  return async function onMessage(message) {
    // Only plain new messages from people in a server. Skips bots (including this one),
    // webhooks, system messages like "X joined", and DMs sent to the bot.
    if (message.author.bot || message.webhookId || message.system || !message.guild) return;
    if (onlyGuild && message.guildId !== onlyGuild) return;
    if (!message.content) return;

    const currentRules = getRules();
    const alertChannels = alertChannelIds(currentRules);
    const parentId = message.channel.isThread() ? message.channel.parentId : null;
    // Never watch our own alert channels.
    if (alertChannels.has(message.channelId) || (parentId && alertChannels.has(parentId))) return;

    const channelIds = parentId ? [message.channelId, parentId] : [message.channelId];
    const { dms, alerts } = findMatches(message.cleanContent, channelIds, message.author.id, currentRules);
    if (dms.size === 0 && alerts.size === 0) return;

    // Post in alert channels. Pings are allow-listed so a quoted @everyone never pings anyone.
    for (const [alertChannelId, info] of alerts) {
      const pings = [...info.pingRoles.map((r) => `<@&${r}>`), ...info.pingUsers.map((u) => `<@${u}>`)].join(' ');
      try {
        const target = await client.channels.fetch(alertChannelId);
        if (!target?.isTextBased()) throw new Error('not a text channel the bot can post in');
        await target.send({
          content: buildBody({ keywords: info.keywords, message, rulesHit: info.rules, pings }),
          allowedMentions: { parse: [], roles: info.pingRoles, users: info.pingUsers },
          flags: ['SuppressEmbeds'],
        });
        log.log(`Alert posted in ${alertChannelId} for [${info.keywords.join(', ')}]`);
      } catch (err) {
        // Usually the bot lacks View Channel / Send Messages there.
        log.error(`Alert in ${alertChannelId} failed: ${errText(err)}`);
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
        log.log(`DM sent to ${userId} for [${keywords.join(', ')}]`);
      } catch (err) {
        // One bad ID or closed DM shouldn't stop the others. 50007 = user has DMs closed.
        const hint = err.code === 50007 ? ' (DMs closed: use an alertChannel for this person)' : '';
        log.error(`DM to ${userId} failed: ${errText(err)}${hint}`);
      }
    }
  };
}
