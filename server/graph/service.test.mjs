import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { configFromEnv, createService, validateDraft } from './service.mjs';

const operator = 'operator-test-token-0123456789abcdef0123456789abcdef';
const origin = 'https://catalogue.example.test';
const env = {
  DEMETRA_API_TOKEN: operator, DEMETRA_ALLOWED_ORIGINS: origin,
  GRAPH_TENANT_ID: '00000000-0000-0000-0000-000000000001',
  GRAPH_CLIENT_ID: '00000000-0000-0000-0000-000000000002',
  GRAPH_CLIENT_SECRET: 'mock-client-secret-not-a-credential',
  GRAPH_MAILBOX: 'office@example.test', GRAPH_ALLOWED_RECIPIENTS: 'supplier@example.test',
};
const draft = () => ({ requestId: 'RFQ-20261217-TEST', recipient: 'supplier@example.test', subject: 'Request RFQ-20261217-TEST', body: 'Please quote the attached request.', attachment: { name: 'RFQ-20261217-TEST.xlsx', contentBytes: Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]).toString('base64') } });
const json = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers });

async function service(t, { live = false, fetchImpl = async () => { throw Error('Unexpected external network call'); }, customEnv = {} } = {}) {
  const app = createService(configFromEnv({ ...env, DEMETRA_GRAPH_LIVE: String(live), ...customEnv }), { fetchImpl });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => new Promise(resolve => { app.close(resolve); app.closeAllConnections(); }));
  return async (path, { body, headers = {}, method = body ? 'POST' : 'GET', ...other } = {}) => {
    const response = await fetch(`http://127.0.0.1:${app.address().port}${path}`, { method, headers: { Authorization: 'Bearer ' + operator, Origin: origin, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, ...(body ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}), ...other });
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
  };
}

test('configuration fails closed for short tokens, missing live settings and arbitrary origins', () => {
  assert.equal(configFromEnv({}).live, false);
  assert.throws(() => configFromEnv({ DEMETRA_API_TOKEN: 'short' }));
  assert.throws(() => configFromEnv({ DEMETRA_GRAPH_LIVE: 'true' }));
  for (const invalid of ['*', 'http://remote.test', 'https://good.test/path', 'https://good.test/']) assert.throws(() => configFromEnv({ DEMETRA_ALLOWED_ORIGINS: invalid }));
  assert.equal(configFromEnv({ DEMETRA_ALLOWED_ORIGINS: 'http://localhost:8000' }).origins[0], 'http://localhost:8000');
});

test('preview validates a complete request without Microsoft calls or send', async t => {
  const call = await service(t);
  const result = await call('/api/drafts', { body: draft() });
  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'preview');
  assert.equal(result.body.graphCalled, false);
  assert.equal(result.body.sent, false);
  assert.match(result.body.attachment.sha256, /^[a-f0-9]{64}$/);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.equal(JSON.stringify(result.body).includes('contentBytes'), false);
});

test('missing operator token disables all API access while health reveals no secrets', async t => {
  const call = await service(t, { customEnv: { DEMETRA_API_TOKEN: '' } });
  assert.equal((await call('/api/status')).status, 503);
  const health = await call('/health');
  assert.equal(health.status, 200);
  assert.deepEqual(health.body, { service: 'demetra-graph', status: 'ok', sendEnabled: false });
});

test('operator authorization and exact CORS origin are enforced', async t => {
  const call = await service(t);
  assert.equal((await call('/api/status', { headers: { Authorization: '' } })).status, 401);
  assert.equal((await call('/api/status', { headers: { Authorization: 'Bearer wrong' } })).status, 401);
  assert.equal((await call('/api/status', { headers: { Origin: origin + '.evil.test' } })).status, 403);
  const preflight = await call('/api/drafts', { method: 'OPTIONS', headers: { Authorization: '' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.equal((await call('/api/status')).body.sendEnabled, false);
});

test('live draft creation needs both live configuration and explicit createDraft', async t => {
  let calls = 0;
  const call = await service(t, { live: true, fetchImpl: async () => { calls++; throw Error('not expected'); } });
  assert.equal((await call('/api/drafts', { body: draft() })).status, 200);
  assert.equal(calls, 0);
  const disabled = await service(t);
  assert.equal((await disabled('/api/drafts', { body: { ...draft(), createDraft: true } })).status, 409);
});

test('sending remains unavailable in preview and live modes', async t => {
  for (const live of [false, true]) {
    const call = await service(t, { live });
    for (const path of ['/api/send', '/api/sendMail', '/api/drafts/id/send']) {
      const result = await call(path, { body: { authorized: true } });
      assert.equal(result.status, 403);
      assert.equal(result.body.error, 'sending_not_implemented');
    }
  }
});

test('draft validation rejects header injection, multiple recipients, unexpected fields and bad attachments', () => {
  const invalid = [
    { ...draft(), recipient: 'a@example.test,b@example.test' },
    { ...draft(), recipient: 'a@example.test\r\nBcc:b@example.test' },
    { ...draft(), subject: draft().subject + '\r\nInjected' },
    { ...draft(), requestId: '../RFQ-bad' },
    { ...draft(), subject: 'unrelated subject' },
    { ...draft(), bcc: ['a@example.test'] },
    { ...draft(), createDraft: 'true' },
    { ...draft(), attachment: { ...draft().attachment, name: '../RFQ-20261217-TEST.xlsx' } },
    { ...draft(), attachment: { ...draft().attachment, contentBytes: 'not base64!' } },
    { ...draft(), attachment: { ...draft().attachment, contentBytes: Buffer.from('executable').toString('base64') } },
    { ...draft(), attachment: { ...draft().attachment, contentBytes: Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64') } },
  ];
  for (const value of invalid) assert.throws(() => validateDraft(value), undefined, JSON.stringify(value).slice(0, 100));
});

test('invalid bodies are rejected with bounded safe errors', async t => {
  const call = await service(t);
  assert.equal((await call('/api/drafts', { body: '{broken' })).status, 400);
  assert.equal((await call('/api/drafts', { body: draft(), headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await call('/api/drafts', { body: 'x'.repeat(4 * 1024 * 1024 + 1) })).status, 413);
});

test('live draft is sent only to fixed mailbox and allowlisted recipient; token is cached', async t => {
  const requests = [];
  const call = await service(t, { live: true, fetchImpl: async (url, options) => {
    requests.push({ url, options });
    if (url.startsWith('https://login.microsoftonline.com/')) return json({ access_token: 'mock-access-token', expires_in: 3600 });
    assert.equal(url, 'https://graph.microsoft.com/v1.0/users/office%40example.test/messages');
    assert.equal(options.method, 'POST');
    const message = JSON.parse(options.body);
    assert.equal(message.body.contentType, 'Text');
    assert.equal(message.toRecipients.length, 1);
    assert.equal(message.toRecipients[0].emailAddress.address, 'supplier@example.test');
    return json({ id: 'draft-id', webLink: 'https://outlook.office.com/mail/draft-id' }, 201);
  } });
  const bad = await call('/api/drafts', { body: { ...draft(), recipient: 'other@example.test', createDraft: true } });
  assert.equal(bad.status, 403);
  assert.equal(requests.length, 0);
  for (let i = 0; i < 2; i++) {
    const result = await call('/api/drafts', { body: { ...draft(), createDraft: true } });
    assert.equal(result.status, 201);
    assert.equal(result.body.sent, false);
    assert.equal(result.body.draftId, 'draft-id');
    assert.equal(JSON.stringify(result.body).includes('mock-access-token'), false);
  }
  assert.equal(requests.filter(r => r.url.startsWith('https://login.')).length, 1);
  assert.equal(requests.some(r => r.url.endsWith('/send')), false);
});

test('Graph throttling and failure are surfaced without retrying or leaking upstream contents', async t => {
  let posts = 0;
  const call = await service(t, { live: true, fetchImpl: async url => {
    if (url.startsWith('https://login.')) return json({ access_token: 'mock-secret-token', expires_in: 3600 });
    posts++;
    return json({ error: 'secret-token-and-mailbox-in-debug' }, 429, { 'Retry-After': '30' });
  } });
  const result = await call('/api/drafts', { body: { ...draft(), createDraft: true } });
  assert.equal(result.status, 429);
  assert.equal(result.headers.get('retry-after'), '30');
  assert.deepEqual(result.body, { error: 'graph_rate_limited' });
  assert.equal(posts, 1);
});

test('inbox pagination stays mailbox scoped and attachment responses include SHA-256', async t => {
  const requests = [];
  const bytes = Buffer.from('%PDF-1.7 fixture');
  const call = await service(t, { live: true, fetchImpl: async url => {
    requests.push(url);
    if (url.startsWith('https://login.')) return json({ access_token: 'mock-token', expires_in: 3600 });
    if (url.includes('/mailFolders/inbox/messages?')) return json({ value: [{ id: 'message-1', subject: 'Quote' }], '@odata.nextLink': 'https://untrusted.example/ignored' });
    if (url.includes('/attachments?')) return json({ value: [{ id: 'file-1', name: 'quote.pdf', size: bytes.length }] });
    return json({ '@odata.type': '#microsoft.graph.fileAttachment', name: 'quote.pdf', contentType: 'application/pdf', contentBytes: bytes.toString('base64') });
  } });
  assert.equal((await call('/api/messages?skip=https://evil.test')).status, 400);
  const inbox = await call('/api/messages?skip=25');
  assert.equal(inbox.status, 200);
  assert.equal(inbox.body.nextSkip, 50);
  assert.equal((await call('/api/messages/message-1/attachments')).body.incomplete, false);
  const attachment = await call('/api/messages/message-1/attachments/file-1');
  assert.equal(attachment.status, 200);
  assert.equal(Buffer.from(attachment.body.contentBytes, 'base64').toString(), bytes.toString());
  assert.match(attachment.body.sha256, /^[a-f0-9]{64}$/);
  assert.equal(requests.some(url => url.startsWith('https://untrusted.')), false);
  assert.equal(requests.filter(url => url.startsWith('https://graph.')).every(url => url.startsWith('https://graph.microsoft.com/v1.0/users/office%40example.test/')), true);
});

test('unsupported attachment types cannot be forwarded to the browser', async t => {
  const call = await service(t, { live: true, fetchImpl: async url => url.startsWith('https://login.')
    ? json({ access_token: 'mock-token', expires_in: 3600 })
    : json({ '@odata.type': '#microsoft.graph.fileAttachment', name: 'quote.exe', contentBytes: 'UEsDBA==' }) });
  assert.equal((await call('/api/messages/message-1/attachments/file-1')).status, 415);
});
