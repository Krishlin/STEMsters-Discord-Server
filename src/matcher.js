// Pure keyword-matching logic, kept free of any Discord calls so it can be unit tested.

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Discord IDs (users, roles, channels) are "snowflakes": 17-20 digit numbers.
const SNOWFLAKE = /^\d{17,20}$/;

// Builds a case-insensitive regex that matches the keyword as a whole word or phrase.
// "help" matches "Help!" but not "helpful". Whitespace inside a phrase matches any run of whitespace.
// Lookarounds are used instead of \b so keywords like "C++" or "#launch" still work.
export function keywordRegex(keyword) {
  const body = keyword.trim().split(/\s+/).map(escapeRegex).join('\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])`, 'iu');
}

function idList(label, field, value) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${label}: "${field}" must be a list of Discord IDs`);
  for (const id of value) {
    if (typeof id !== 'string' || !SNOWFLAKE.test(id)) {
      throw new Error(
        `${label}: "${id}" in "${field}" is not a Discord ID (17-20 digits, keep it in quotes). ` +
          'Turn on Developer Mode, then right-click and choose Copy ID.',
      );
    }
  }
  return [...new Set(value)];
}

// Checks the raw config and returns rules with precompiled regexes.
// Throws with a clear message on bad config so problems show up at startup, not mid-demo.
//
// A rule says: "in THESE channels, when THESE keywords appear, tell THESE people / THIS channel".
//   keywords      words or phrases (required)
//   channels      channel IDs to watch; [] or missing = every channel the bot can see
//   dm            user IDs to DM (optional)
//   alertChannel  channel ID to post the alert in (optional)
//   pingRoles / pingUsers  roles / users to @mention in the alert channel post (optional)
// Every rule needs at least one of dm / alertChannel. Use both to get both.
export function compileRules(config) {
  if (!config || !Array.isArray(config.rules)) {
    throw new Error('config must contain a "rules" array (it can be empty: add rules later with /alerts add)');
  }
  return config.rules.map((rule, i) => {
    const label = rule.name || `rule #${i + 1}`;
    const keywords = (rule.keywords || []).filter((k) => typeof k === 'string' && k.trim());
    if (keywords.length === 0) throw new Error(`${label}: "keywords" needs at least one word or phrase`);

    const dm = idList(label, 'dm', rule.dm);
    const channels = idList(label, 'channels', rule.channels);
    const pingRoles = idList(label, 'pingRoles', rule.pingRoles);
    const pingUsers = idList(label, 'pingUsers', rule.pingUsers);
    let alertChannel = null;
    if (rule.alertChannel !== undefined) {
      alertChannel = idList(label, 'alertChannel', [rule.alertChannel])[0];
    }
    if (dm.length === 0 && !alertChannel) {
      throw new Error(`${label}: needs "dm" (people to DM) and/or "alertChannel" (a channel to post in)`);
    }

    return {
      name: label,
      keywords: keywords.map((k) => ({ text: k.trim(), regex: keywordRegex(k) })),
      channels: new Set(channels), // empty = every channel the bot can see
      dm,
      alertChannel,
      pingRoles,
      pingUsers,
    };
  });
}

// Every channel the bot posts alerts into. The bot must not treat its own alert
// channels as something to watch, or an alert could trigger another alert.
export function alertChannelIds(rules) {
  return new Set(rules.map((r) => r.alertChannel).filter(Boolean));
}

// channelIds is the message's channel plus its parent, if it is a thread, so a rule
// pinned to #general also covers threads started inside #general.
//
// Returns:
//   dms:    Map userId -> sorted keywords. One DM per person per message, even when several
//           keywords or rules hit. The message author is never DMed about their own message.
//   alerts: Map alertChannelId -> { keywords, rules, pingRoles, pingUsers }.
//           One post per alert channel per message, however many rules hit.
export function findMatches(text, channelIds, authorId, rules) {
  const dmSets = new Map();
  const alertSets = new Map();
  if (!text) return { dms: new Map(), alerts: new Map() };

  for (const rule of rules) {
    if (rule.channels.size > 0 && !channelIds.some((id) => rule.channels.has(id))) continue;
    const hits = rule.keywords.filter((k) => k.regex.test(text)).map((k) => k.text);
    if (hits.length === 0) continue;

    for (const userId of rule.dm) {
      if (userId === authorId) continue;
      const set = dmSets.get(userId) || new Set();
      hits.forEach((h) => set.add(h));
      dmSets.set(userId, set);
    }

    if (rule.alertChannel) {
      const entry = alertSets.get(rule.alertChannel) || {
        keywords: new Set(),
        rules: new Set(),
        pingRoles: new Set(),
        pingUsers: new Set(),
      };
      hits.forEach((h) => entry.keywords.add(h));
      entry.rules.add(rule.name);
      rule.pingRoles.forEach((r) => entry.pingRoles.add(r));
      rule.pingUsers.forEach((u) => entry.pingUsers.add(u));
      alertSets.set(rule.alertChannel, entry);
    }
  }

  const dms = new Map([...dmSets].map(([id, set]) => [id, [...set].sort()]));
  const alerts = new Map(
    [...alertSets].map(([id, e]) => [
      id,
      {
        keywords: [...e.keywords].sort(),
        rules: [...e.rules],
        pingRoles: [...e.pingRoles],
        pingUsers: [...e.pingUsers],
      },
    ]),
  );
  return { dms, alerts };
}
