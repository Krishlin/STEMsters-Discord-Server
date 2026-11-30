import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PermissionFlagsBits } from 'discord.js';
import { createStore } from '../src/store.js';
import { createCommandHandler, commandDefinitions, describeRule, registerGuildCommands } from '../src/commands.js';
import { createHandler } from '../src/handler.js';

const U1 = '111111111111111111';
const U2 = '222222222222222222';
const ALERTS = '200000000000000001';
const EVENTS = '100000000000000002';
const GENERAL = '100000000000000001';
const ROLE = '300000000000000001';
const GUILD = '400000000000000001';
const AUTHOR = '999999999999999999';

const tmpPath = () => join(mkdtempSync(join(tmpdir(), 'alerts-')), 'data', 'rules.json');

// Fake slash-command interaction. `opts` maps option name -> value.
function interaction(sub, opts = {}, { manage = true, guildId = GUILD, autocomplete = null } = {}) {
  const replies = [];
  const responded = [];
  const get = (name) => opts[name] ?? null;
  return {
    replies,
    responded,
    commandName: 'alerts',
    guildId,
    memberPermissions: { has: (p) => manage && p === PermissionFlagsBits.ManageGuild },
    isAutocomplete: () => autocomplete !== null,
    isChatInputCommand: () => autocomplete === null,
    respond: async (c) => responded.push(...c),
    reply: async (p) => replies.push(p),
    options: {
      getSubcommand: () => sub,
      getFocused: () => autocomplete,
      getString: (n, required) => {
        if (required && get(n) === null) throw new Error(`missing ${n}`);
        return get(n);
      },
      getChannel: get,
      getUser: get,
      getRole: get,
    },
  };
}

const ch = (id) => ({ id });
const user = (id) => ({ id });
const role = (id) => ({ id });

function setup() {
  const path = tmpPath();
  const store = createStore({ path });
  const onInteraction = createCommandHandler({ store, onlyGuild: GUILD });
  const run = async (sub, opts, flags) => {
    const i = interaction(sub, opts, flags);
    await onInteraction(i);
    return i;
  };
  return { path, store, run };
}

test('command definitions are valid for Discord', () => {
  const [cmd] = commandDefinitions;
  assert.equal(cmd.name, 'alerts');
  assert.deepEqual(cmd.options.map((o) => o.name), ['add', 'list', 'remove', 'keywords', 'dm', 'watch']);
  assert.equal(BigInt(cmd.default_member_permissions), PermissionFlagsBits.ManageGuild);
});

test('/alerts add creates a rule, saves it, and replies privately', async () => {
  const { path, store, run } = setup();
  const i = await run('add', {
    name: 'Urgent',
    keywords: 'urgent, help needed , urgent',
    alert_channel: ch(ALERTS),
    dm_user: user(U1),
    ping_role: role(ROLE),
    watch_channel: ch(EVENTS),
  });
  assert.match(i.replies[0].content, /Rule added/);
  assert.equal(i.replies[0].flags, 64); // ephemeral
  assert.deepEqual(i.replies[0].allowedMentions, { parse: [] });
  assert.deepEqual(store.list(), [
    {
      name: 'Urgent',
      keywords: ['urgent', 'help needed'],
      channels: [EVENTS],
      dm: [U1],
      alertChannel: ALERTS,
      pingRoles: [ROLE],
      pingUsers: [],
    },
  ]);
  assert.ok(existsSync(path));
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).rules[0].name, 'Urgent');
});

test('saved rules are reloaded on the next start', async () => {
  const { path, run } = setup();
  await run('add', { name: 'A', keywords: 'x', dm_user: user(U1) });
  const reloaded = createStore({ path });
  assert.equal(reloaded.source, 'saved rules');
  assert.equal(reloaded.compiled().length, 1);
});

test('rules from config.json seed the first start only', async () => {
  const path = tmpPath();
  const seed = [{ name: 'Seed', keywords: ['hi'], dm: [U1] }];
  const first = createStore({ path, seedRules: seed });
  assert.equal(first.source, 'config.json');
  first.mutate((rules) => rules.push({ name: 'B', keywords: ['yo'], dm: [U2] }));
  const second = createStore({ path, seedRules: seed });
  assert.deepEqual(second.list().map((r) => r.name), ['Seed', 'B']);
});

test('add needs someone to notify, a unique name, and a channel for pings', async () => {
  const { run, store } = setup();
  assert.match((await run('add', { name: 'A', keywords: 'x' })).replies[0].content, /alert_channel and\/or a dm_user/);
  assert.match((await run('add', { name: 'A', keywords: 'x', ping_role: role(ROLE), dm_user: user(U1) })).replies[0].content, /needs an alert_channel/);
  assert.match((await run('add', { name: 'A', keywords: ' , ', dm_user: user(U1) })).replies[0].content, /at least one keyword/);
  await run('add', { name: 'A', keywords: 'x', dm_user: user(U1) });
  assert.match((await run('add', { name: 'a', keywords: 'y', dm_user: user(U1) })).replies[0].content, /already exists/);
  assert.equal(store.list().length, 1);
});

test('keywords, dm and watch edit an existing rule', async () => {
  const { run, store } = setup();
  await run('add', { name: 'Urgent', keywords: 'urgent, asap', dm_user: user(U1) });
  await run('keywords', { name: 'urgent', add: 'deadline', remove: 'ASAP' });
  await run('dm', { name: 'Urgent', add: user(U2) });
  await run('watch', { name: 'Urgent', add: ch(EVENTS) });
  const [r] = store.list();
  assert.deepEqual(r.keywords, ['urgent', 'deadline']);
  assert.deepEqual(r.dm, [U1, U2]);
  assert.deepEqual(r.channels, [EVENTS]);
  await run('watch', { name: 'Urgent', remove: ch(EVENTS) });
  assert.deepEqual(store.list()[0].channels, []); // none left = watches everywhere
});

test('an edit that would leave nobody to notify is rejected and changes nothing', async () => {
  const { run, store } = setup();
  await run('add', { name: 'Solo', keywords: 'x', dm_user: user(U1) });
  const i = await run('dm', { name: 'Solo', remove: user(U1) });
  assert.match(i.replies[0].content, /❌/);
  assert.deepEqual(store.list()[0].dm, [U1]);
});

test('remove deletes a rule; unknown names give a helpful error', async () => {
  const { run, store } = setup();
  await run('add', { name: 'Gone', keywords: 'x', dm_user: user(U1) });
  assert.match((await run('remove', { name: 'nope' })).replies[0].content, /No rule named "nope"/);
  assert.match((await run('remove', { name: 'GONE' })).replies[0].content, /Removed/);
  assert.equal(store.list().length, 0);
  assert.match((await run('list')).replies[0].content, /No rules yet/);
});

test('list shows every rule with channels as mentions', async () => {
  const { run } = setup();
  await run('add', { name: 'One', keywords: 'x', alert_channel: ch(ALERTS), watch_channel: ch(EVENTS) });
  const text = (await run('list')).replies[0].content;
  assert.ok(text.includes('**One**') && text.includes(`<#${EVENTS}>`) && text.includes(`<#${ALERTS}>`));
  assert.ok(describeRule({ name: 'N', keywords: ['k'], dm: [U1] }).includes('all channels'));
});

test('people without Manage Server are refused and nothing changes', async () => {
  const { run, store } = setup();
  const i = await run('add', { name: 'Sneaky', keywords: 'x', dm_user: user(U1) }, { manage: false });
  assert.match(i.replies[0].content, /Manage Server/);
  assert.equal(store.list().length, 0);
});

test('other servers are ignored; autocomplete suggests rule names', async () => {
  const { run } = setup();
  await run('add', { name: 'Urgent', keywords: 'x', dm_user: user(U1) });
  await run('add', { name: 'Money', keywords: 'y', dm_user: user(U1) });
  const other = await run('list', {}, { guildId: '777777777777777777' });
  assert.equal(other.replies.length, 0);
  const auto = await run('remove', {}, { autocomplete: 'mo' });
  assert.deepEqual(auto.responded, [{ name: 'Money', value: 'Money' }]);
});

test('rules added with /alerts take effect on the very next message, no restart', async () => {
  const { store, run } = setup();
  const sent = [];
  const client = {
    users: { fetch: async (id) => ({ send: async (p) => sent.push({ id, ...p }) }) },
    channels: { fetch: async () => ({ isTextBased: () => true, send: async () => {} }) },
  };
  const onMessage = createHandler({ client, rules: store.compiled, log: { log() {}, error() {} } });
  const message = {
    author: { id: AUTHOR, bot: false },
    guild: {},
    guildId: GUILD,
    channelId: GENERAL,
    channel: { isThread: () => false },
    content: 'the deadline moved',
    cleanContent: 'the deadline moved',
    url: 'https://discord.com/channels/1/2/3',
  };
  await onMessage(message);
  assert.equal(sent.length, 0); // no rules yet
  await run('add', { name: 'Deadlines', keywords: 'deadline', dm_user: user(U1) });
  await onMessage(message);
  assert.deepEqual(sent.map((s) => s.id), [U1]);
  await run('remove', { name: 'Deadlines' });
  await onMessage(message);
  assert.equal(sent.length, 1); // removed rule stops firing
});

test('a server joined while running gets /alerts right away, respecting the server pin', async () => {
  const calls = [];
  const guild = { id: GUILD, commands: { set: async (defs) => calls.push(defs) } };
  assert.equal(await registerGuildCommands(guild, GUILD), true);
  assert.equal(await registerGuildCommands(guild, '777777777777777777'), false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0].name, 'alerts');
});
