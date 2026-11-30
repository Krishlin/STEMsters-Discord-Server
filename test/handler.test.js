import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileRules } from '../src/matcher.js';
import { createHandler } from '../src/handler.js';

const U1 = '111111111111111111';
const U2 = '222222222222222222';
const AUTHOR = '999999999999999999';
const GENERAL = '100000000000000001';
const EVENTS = '100000000000000002';
const ALERTS = '200000000000000001';
const ROLE = '300000000000000001';
const GUILD = '400000000000000001';

const rules = compileRules({
  rules: [
    { name: 'urgent', keywords: ['urgent'], dm: [U1, U2], alertChannel: ALERTS, pingRoles: [ROLE] },
    { name: 'events', keywords: ['deadline'], channels: [EVENTS], dm: [U1] },
  ],
});

// A fake Discord client that records everything the bot would send.
function setup({ failDmFor = {}, alertIsText = true, onlyGuild = null } = {}) {
  const sent = { dms: [], alerts: [] };
  const logs = { log: [], error: [] };
  const client = {
    users: {
      fetch: async (id) => ({
        send: async (payload) => {
          if (failDmFor[id]) throw Object.assign(new Error('Cannot send messages to this user'), { code: failDmFor[id] });
          sent.dms.push({ id, ...payload });
        },
      }),
    },
    channels: {
      fetch: async (id) => ({
        isTextBased: () => alertIsText,
        send: async (payload) => sent.alerts.push({ id, ...payload }),
      }),
    },
  };
  const handler = createHandler({
    client,
    rules,
    onlyGuild,
    log: { log: (m) => logs.log.push(m), error: (m) => logs.error.push(m) },
  });
  return { handler, sent, logs };
}

const msg = (content, overrides = {}) => ({
  author: { id: AUTHOR, bot: false },
  webhookId: null,
  system: false,
  guild: { id: GUILD },
  guildId: GUILD,
  channelId: GENERAL,
  channel: { isThread: () => false, parentId: null },
  content,
  cleanContent: content,
  url: 'https://discord.com/channels/1/2/3',
  ...overrides,
});

test('keyword in a main channel DMs people and posts in the alert channel, pinging the role', async () => {
  const { handler, sent } = setup();
  await handler(msg('this is urgent'));
  assert.deepEqual(sent.dms.map((d) => d.id), [U1, U2]);
  assert.equal(sent.alerts.length, 1);
  const a = sent.alerts[0];
  assert.equal(a.id, ALERTS);
  assert.ok(a.content.startsWith(`<@&${ROLE}>`));
  assert.ok(a.content.includes('**urgent**') && a.content.includes(`<@${AUTHOR}>`) && a.content.includes(`<#${GENERAL}>`));
  assert.ok(a.content.includes('[Jump to message](https://discord.com/channels/1/2/3)'));
  assert.deepEqual(a.allowedMentions, { parse: [], roles: [ROLE], users: [] });
  assert.deepEqual(sent.dms[0].allowedMentions, { parse: [] });
});

test('a quoted @everyone cannot ping anyone', async () => {
  const { handler, sent } = setup();
  await handler(msg('urgent @everyone'));
  assert.deepEqual(sent.alerts[0].allowedMentions.parse, []);
  assert.deepEqual(sent.dms[0].allowedMentions.parse, []);
});

test('channel-specific rule only fires in its channel', async () => {
  const a = setup();
  await a.handler(msg('deadline friday', { channelId: GENERAL }));
  assert.equal(a.sent.dms.length, 0);
  const b = setup();
  await b.handler(msg('deadline friday', { channelId: EVENTS }));
  assert.deepEqual(b.sent.dms.map((d) => d.id), [U1]);
  assert.equal(b.sent.alerts.length, 0);
});

test('a thread inside a watched channel counts as that channel', async () => {
  const { handler, sent } = setup();
  await handler(msg('deadline', { channelId: '500000000000000009', channel: { isThread: () => true, parentId: EVENTS } }));
  assert.deepEqual(sent.dms.map((d) => d.id), [U1]);
});

test('ignores bots, webhooks, system messages, DMs, empty text and other servers', async () => {
  const { handler, sent } = setup({ onlyGuild: GUILD });
  await handler(msg('urgent', { author: { id: AUTHOR, bot: true } }));
  await handler(msg('urgent', { webhookId: '1' }));
  await handler(msg('urgent', { system: true }));
  await handler(msg('urgent', { guild: null }));
  await handler(msg('', { cleanContent: '' }));
  await handler(msg('urgent', { guildId: '777777777777777777' }));
  assert.equal(sent.dms.length + sent.alerts.length, 0);
});

test('does not watch its own alert channel, or threads under it', async () => {
  const { handler, sent } = setup();
  await handler(msg('urgent', { channelId: ALERTS }));
  await handler(msg('urgent', { channelId: '500000000000000009', channel: { isThread: () => true, parentId: ALERTS } }));
  assert.equal(sent.dms.length + sent.alerts.length, 0);
});

test('author is not DMed about their own message', async () => {
  const { handler, sent } = setup();
  await handler(msg('urgent', { author: { id: U1, bot: false } }));
  assert.deepEqual(sent.dms.map((d) => d.id), [U2]);
  assert.equal(sent.alerts.length, 1);
});

test('a closed DM is logged and the other recipients still get theirs', async () => {
  const { handler, sent, logs } = setup({ failDmFor: { [U1]: 50007 } });
  await handler(msg('urgent'));
  assert.deepEqual(sent.dms.map((d) => d.id), [U2]);
  assert.ok(logs.error.some((e) => e.includes(U1) && e.includes('DMs closed')));
});

test('an unusable alert channel is logged and DMs still go out', async () => {
  const { handler, sent, logs } = setup({ alertIsText: false });
  await handler(msg('urgent'));
  assert.equal(sent.alerts.length, 0);
  assert.deepEqual(sent.dms.map((d) => d.id), [U1, U2]);
  assert.ok(logs.error.some((e) => e.includes(ALERTS)));
});

test('very long messages are truncated to fit Discord limits', async () => {
  const { handler, sent } = setup();
  await handler(msg(`urgent ${'x'.repeat(5000)}`));
  assert.ok(sent.alerts[0].content.length <= 2000);
  assert.ok(sent.dms[0].content.length <= 2000);
});
