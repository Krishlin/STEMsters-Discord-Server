import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keywordRegex, compileRules, findMatches, alertChannelIds } from '../src/matcher.js';

test('matches whole words, case-insensitive', () => {
  const re = keywordRegex('help');
  assert.ok(re.test('Help!'));
  assert.ok(re.test('can someone HELP me'));
  assert.ok(!re.test('that was helpful'));
  assert.ok(!re.test('unhelp'));
});

test('matches phrases across extra whitespace and line breaks', () => {
  const re = keywordRegex('help needed');
  assert.ok(re.test('URGENT: help   needed'));
  assert.ok(re.test('help\nneeded'));
  assert.ok(!re.test('help is needed'));
});

test('handles keywords with symbols', () => {
  assert.ok(keywordRegex('C++').test('anyone know C++?'));
  assert.ok(keywordRegex('#launch').test('see #launch today'));
  assert.ok(!keywordRegex('a.b').test('axb'));
});

// Fake Discord IDs (real ones are 17-20 digit snowflakes).
const U1 = '111111111111111111';
const U2 = '222222222222222222';
const U3 = '333333333333333333';
const AUTHOR = '999999999999999999';
const GENERAL = '100000000000000001';
const EVENTS = '100000000000000002';
const FUNDS = '100000000000000003';
const ALERTS = '200000000000000001';
const ALERTS2 = '200000000000000002';
const ROLE = '300000000000000001';

const rules = compileRules({
  rules: [
    // Server-wide: DM two people AND post in the alert channel.
    { name: 'urgent', keywords: ['urgent', 'asap'], dm: [U1, U2], alertChannel: ALERTS, pingRoles: [ROLE] },
    // Only #events: different keywords, different people.
    { name: 'events', keywords: ['deadline'], channels: [EVENTS], dm: [U2, U3] },
    // Only #fundraising: channel alert only, to a different alert channel.
    { name: 'money', keywords: ['budget'], channels: [FUNDS], alertChannel: ALERTS2 },
  ],
});

test('different channels trigger different keywords', () => {
  const inEvents = findMatches('deadline moved', [EVENTS], AUTHOR, rules);
  assert.deepEqual([...inEvents.dms.keys()], [U2, U3]);
  const inGeneral = findMatches('deadline moved', [GENERAL], AUTHOR, rules);
  assert.equal(inGeneral.dms.size, 0);
  const inFunds = findMatches('new budget', [FUNDS], AUTHOR, rules);
  assert.deepEqual([...inFunds.alerts.keys()], [ALERTS2]);
  assert.equal(findMatches('new budget', [GENERAL], AUTHOR, rules).alerts.size, 0);
});

test('one DM per person even when several keywords and rules hit', () => {
  const { dms } = findMatches('URGENT deadline asap', [EVENTS], AUTHOR, rules);
  assert.deepEqual(Object.fromEntries(dms), {
    [U1]: ['asap', 'urgent'],
    [U2]: ['asap', 'deadline', 'urgent'],
    [U3]: ['deadline'],
  });
});

test('a rule with dm and alertChannel does both', () => {
  const { dms, alerts } = findMatches('urgent', [GENERAL], AUTHOR, rules);
  assert.deepEqual([...dms.keys()], [U1, U2]);
  assert.deepEqual(alerts.get(ALERTS), {
    keywords: ['urgent'],
    rules: ['urgent'],
    pingRoles: [ROLE],
    pingUsers: [],
  });
});

test('threads match rules pinned to their parent channel', () => {
  const { dms } = findMatches('deadline', ['threadid000000001', EVENTS], AUTHOR, rules);
  assert.deepEqual([...dms.keys()], [U2, U3]);
});

test('author is not DMed about their own message', () => {
  const { dms, alerts } = findMatches('urgent', [GENERAL], U1, rules);
  assert.deepEqual([...dms.keys()], [U2]);
  assert.equal(alerts.size, 1); // channel alerts still post
});

test('no text means no matches', () => {
  const r = findMatches(undefined, [GENERAL], AUTHOR, rules);
  assert.equal(r.dms.size + r.alerts.size, 0);
});

test('alertChannelIds lists every alert channel', () => {
  assert.deepEqual([...alertChannelIds(rules)].sort(), [ALERTS, ALERTS2]);
});

test('bad config fails loudly', () => {
  assert.deepEqual(compileRules({ rules: [] }), []); // empty is fine: rules can be added with /alerts add
  assert.throws(() => compileRules({}), /"rules"/);
  assert.throws(() => compileRules({ rules: [{ keywords: [], dm: [U1] }] }), /keywords/);
  assert.throws(() => compileRules({ rules: [{ keywords: ['x'] }] }), /dm.*alertChannel/);
  assert.throws(() => compileRules({ rules: [{ keywords: ['x'], dm: ['not-an-id'] }] }), /not a Discord ID/);
  assert.throws(() => compileRules({ rules: [{ keywords: ['x'], alertChannel: 123 }] }), /not a Discord ID/);
});
