import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSlack, mapConversation, mapMatch, mpimLabel, SlackError, userName, type FetchLike } from '../src/service/slack.ts';

type Call = { url: string; params: URLSearchParams; auth: string | undefined };

const fake = (answers: Array<{ status?: number; headers?: Record<string, string>; body: unknown }>): { fetch: FetchLike; calls: Call[] } => {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, params: new URLSearchParams(init.body), auth: init.headers.authorization });
    const answer = answers.shift();
    if (answer === undefined) throw new Error('unexpected call');
    return { ok: (answer.status ?? 200) < 400, status: answer.status ?? 200, headers: { get: (name) => answer.headers?.[name.toLowerCase()] ?? null }, json: async () => answer.body };
  };
  return { fetch, calls };
};

test('auth.test sends the token as a bearer and is cached', async () => {
  const { fetch, calls } = fake([{ body: { ok: true, user_id: 'U1', team_id: 'T1', team: 'Acme' } }]);
  const slack = createSlack({ token: 'xoxp-secret', fetch });
  assert.deepEqual(await slack.authTest(), { userId: 'U1', teamId: 'T1', team: 'Acme', url: '' });
  await slack.authTest();
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, 'https://slack.com/api/auth.test');
  assert.equal(calls[0]?.auth, 'Bearer xoxp-secret');
});

test('invalid_auth is an auth error and the message never contains the token', async () => {
  const { fetch } = fake([{ body: { ok: false, error: 'invalid_auth' } }]);
  const slack = createSlack({ token: 'xoxp-secret', fetch });
  await assert.rejects(slack.authTest(), (e: unknown) => e instanceof SlackError && e.isAuth && !e.message.includes('xoxp-secret') && e.message === 'Slack auth.test failed: invalid_auth');
});

test('a 429 reads Retry-After and blocks further calls until it passes', async () => {
  let clock = 1_000_000;
  const { fetch, calls } = fake([{ status: 429, headers: { 'retry-after': '7' }, body: {} }, { body: { ok: true, user_id: 'U1', team_id: 'T1' } }]);
  const slack = createSlack({ token: 't', fetch, now: () => clock });
  await assert.rejects(slack.authTest(), (e: unknown) => e instanceof SlackError && e.code === 'ratelimited' && e.retryAfterMs === 7000);
  clock += 3000;
  await assert.rejects(slack.authTest(), (e: unknown) => e instanceof SlackError && e.code === 'ratelimited');
  assert.equal(calls.length, 1, 'no call while blocked');
  clock += 5000;
  await slack.authTest();
  assert.equal(calls.length, 2);
});

test('a network failure becomes a SlackError', async () => {
  const slack = createSlack({ token: 't', fetch: async () => { throw new Error('socket hang up'); } });
  await assert.rejects(slack.authTest(), /Slack auth\.test failed: socket hang up/);
});

test('member conversations page through the cursor and are cached for an hour', async () => {
  let clock = 0;
  const { fetch, calls } = fake([
    { body: { ok: true, channels: [{ id: 'C1', name: 'dev' }, { id: 'D1', is_im: true, user: 'U9' }], response_metadata: { next_cursor: 'abc' } } },
    { body: { ok: true, channels: [{ id: 'G1', name: 'mpdm-ann--bob--me-1', is_mpim: true }], response_metadata: { next_cursor: '' } } },
    { body: { ok: true, channels: [] } },
  ]);
  const slack = createSlack({ token: 't', fetch, now: () => clock });
  const map = await slack.memberConversations();
  assert.deepEqual([...map.values()].map((c) => [c.id, c.name, c.dm, c.mpim, c.userId]), [['C1', 'dev', false, false, null], ['D1', 'D1', true, false, 'U9'], ['G1', 'ann, bob, me', false, true, null]]);
  assert.equal(calls[0]?.params.get('types'), 'public_channel,private_channel,mpim,im');
  assert.equal(calls[1]?.params.get('cursor'), 'abc');
  await slack.memberConversations();
  assert.equal(calls.length, 2);
  clock += 3_600_001;
  await slack.memberConversations();
  assert.equal(calls.length, 3);
});

test('user names prefer display name, are cached, and survive a missing scope', async () => {
  const { fetch, calls } = fake([
    { body: { ok: true, user: { id: 'U1', name: 'ann', real_name: 'Ann Example', profile: { display_name: 'annie' } } } },
    { body: { ok: true, user: { id: 'B1', name: 'robot', is_bot: true, profile: {} } } },
    { body: { ok: false, error: 'missing_scope' } },
  ]);
  const slack = createSlack({ token: 't', fetch });
  assert.deepEqual(await slack.user('U1'), { id: 'U1', name: 'annie', bot: false });
  await slack.user('U1');
  assert.deepEqual(await slack.user('B1'), { id: 'B1', name: 'robot', bot: true });
  assert.deepEqual(await slack.user('U3'), { id: 'U3', name: 'U3', bot: false });
  assert.equal(calls.length, 3);
});

test('search asks newest first and maps matches', async () => {
  const { fetch, calls } = fake([
    { body: { ok: true, messages: { paging: { pages: 3 }, matches: [{ ts: '1.5', user: 'U1', username: 'ann', channel: { id: 'C1', name: 'dev' }, permalink: 'https://x/p1', text: 'hi' }, { nope: true }] } } },
  ]);
  const slack = createSlack({ token: 't', fetch });
  const page = await slack.searchPage('2026-11-30', 2);
  assert.equal(page.pages, 3);
  assert.deepEqual(page.matches, [{ ts: '1.5', channelId: 'C1', channelName: 'dev', userId: 'U1', username: 'ann', bot: false, permalink: 'https://x/p1', text: 'hi' }]);
  assert.equal(calls[0]?.params.get('query'), 'after:2026-11-30');
  assert.equal(calls[0]?.params.get('sort'), 'timestamp');
  assert.equal(calls[0]?.params.get('sort_dir'), 'desc');
  assert.equal(calls[0]?.params.get('page'), '2');
});

test('search can be limited to one channel', async () => {
  const { fetch, calls } = fake([{ body: { ok: true, messages: { paging: { pages: 1 }, matches: [] } } }]);
  await createSlack({ token: 't', fetch }).searchPage('2026-11-30', 1, 'C1');
  assert.equal(calls[0]?.params.get('query'), 'in:<#C1> after:2026-11-30');
});

test('replies read one thread with a cursor, map messages and build permalinks from the workspace url', async () => {
  const { fetch, calls } = fake([
    { body: { ok: true, url: 'https://acme.slack.com/', user_id: 'U1', team_id: 'T1', team: 'Acme' } },
    { body: { ok: true, messages: [{ ts: '5.000001', user: 'U2', text: 'hi' }, { ts: '6.000001', bot_id: 'B1', text: 'bot' }, { nope: true }], response_metadata: { next_cursor: 'next' } } },
  ]);
  const slack = createSlack({ token: 't', fetch });
  const page = await slack.repliesPage({ channelId: 'C1', threadTs: '5.000001', origin: null }, { oldest: 4.5, limit: 200, cursor: 'abc' });
  assert.equal(page.next, 'next');
  assert.deepEqual(page.messages.map((m) => [m.ts, m.channelId, m.bot, m.permalink]), [
    ['5.000001', 'C1', false, 'https://acme.slack.com/archives/C1/p5000001?thread_ts=5.000001&cid=C1'],
    ['6.000001', 'C1', true, 'https://acme.slack.com/archives/C1/p6000001?thread_ts=5.000001&cid=C1'],
  ]);
  assert.equal(calls[1]?.url, 'https://slack.com/api/conversations.replies');
  assert.deepEqual([calls[1]?.params.get('channel'), calls[1]?.params.get('ts'), calls[1]?.params.get('oldest'), calls[1]?.params.get('cursor'), calls[1]?.params.get('limit')], ['C1', '5.000001', '4.500000', 'abc', '200']);
});

test('a missing history scope is remembered so later checks skip conversations.replies', async () => {
  const { fetch } = fake([{ body: { ok: false, error: 'missing_scope' } }]);
  const slack = createSlack({ token: 't', fetch });
  assert.equal(slack.repliesBlocked(), false);
  await assert.rejects(slack.repliesPage({ channelId: 'C1', threadTs: '5.0', origin: 'https://acme.slack.com' }, { limit: 1 }), (e: unknown) => e instanceof SlackError && e.code === 'missing_scope');
  assert.equal(slack.repliesBlocked(), true);
});

test('a match with only attachments reads the attachment text', () => {
  assert.equal(mapMatch({ ts: '1.0', channel: { id: 'C1' }, text: '', attachments: [{ fallback: 'Deploy failed' }, { title: 'api' }, {}] })?.text, 'Deploy failed\napi');
});

test('mappers mark bots and drop rows without ids', () => {
  assert.equal(mapMatch({ ts: '1.0', bot_id: 'B1', channel: { id: 'C1' } })?.bot, true);
  assert.equal(mapMatch({ ts: '1.0', subtype: 'bot_message', channel: { id: 'C1' } })?.bot, true);
  assert.equal(mapMatch({ ts: '1.0', user: 'U1', channel: { id: 'C1' } })?.bot, false);
  assert.equal(mapMatch({ channel: { id: 'C1' } }), null);
  assert.equal(mapConversation({}), null);
  assert.equal(userName({}), null);
  assert.equal(userName({ id: 'USLACKBOT', name: 'slackbot' })?.bot, true);
  assert.equal(mpimLabel('mpdm-a--b-1'), 'a, b');
});
