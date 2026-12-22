import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {createCentral} from './central.mjs';
import {localOrigin,serveLocal} from './local-ui.mjs';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const MAX_BODY = 4 * 1024 * 1024;
const MAX_FILE = 2 * 1024 * 1024;
const email = value => typeof value === 'string' && value.length <= 254 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(value);
const uuid = value => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value || '');
const failure = (status, code) => Object.assign(new Error(code), { status, code });
const equal = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

export function configFromEnv(env = process.env) {
  const origins = (env.DEMETRA_ALLOWED_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean);
  for (const origin of origins) {
    const url = new URL(origin);
    if (url.origin !== origin || url.username || url.password || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw Error('Invalid allowed origin');
  }
  const live = env.DEMETRA_GRAPH_LIVE === 'true';
  const apiToken = env.DEMETRA_API_TOKEN || '';
  const tenant = env.GRAPH_TENANT_ID || '';
  const client = env.GRAPH_CLIENT_ID || '';
  const secret = env.GRAPH_CLIENT_SECRET || '';
  const mailbox = env.GRAPH_MAILBOX || '';
  const recipients = (env.GRAPH_ALLOWED_RECIPIENTS || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean);
  if (apiToken && apiToken.length < 32) throw Error('DEMETRA_API_TOKEN must contain at least 32 characters');
  if (recipients.some(v => !email(v))) throw Error('Invalid allowed recipient');
  const localUi=env.DEMETRA_LOCAL_UI==='true';
  const host=env.HOST||'127.0.0.1';
  if(localUi&&host!=='127.0.0.1')throw Error('Local INDEX must bind to 127.0.0.1');
  if (live && (!uuid(tenant) || !uuid(client) || !secret || !email(mailbox) || apiToken.length < 32 || (!origins.length&&!localUi) || !recipients.length)) throw Error('Live mode requires tenant, client, secret, mailbox, API token, origins and allowed recipients');
  const port = Number(env.PORT || 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid PORT');
  const centralDir=env.DEMETRA_PRIVATE_DIR||'';
  const centralSend=env.DEMETRA_SEND_ENABLED==='true';
  const pollSeconds=Number(env.DEMETRA_POLL_SECONDS??(live&&centralDir?120:0));
  if(!Number.isInteger(pollSeconds)||pollSeconds<0||(pollSeconds>0&&pollSeconds<60))throw Error('Invalid poll interval');
  if((centralSend||pollSeconds)&&(!centralDir||!live))throw Error('Central live functions require private storage and Graph authorization');
  if(centralSend&&mailbox.toLowerCase()!=='office@demetrarb.com')throw Error('Central send requires the approved DEMETRA mailbox');
  return { live, apiToken, tenant, client, secret, mailbox, recipients, origins, centralDir, centralSend, pollSeconds, host, localUi, port };
}

function textField(value, name, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /\u0000/.test(value)) throw failure(400, 'invalid_' + name);
  return value.trim();
}

export function validateDraft(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw failure(400, 'invalid_body');
  const allowed = new Set(['requestId', 'recipient', 'subject', 'body', 'attachment', 'createDraft']);
  if (Object.keys(input).some(key => !allowed.has(key))) throw failure(400, 'unsupported_field');
  const requestId = textField(input.requestId, 'request_id', 100);
  if (!/^RFQ-[A-Za-z0-9-]+$/.test(requestId)) throw failure(400, 'invalid_request_id');
  if (!email(input.recipient)) throw failure(400, 'invalid_recipient');
  const subject = textField(input.subject, 'subject', 250);
  if (/[\r\n]/.test(subject) || !subject.includes(requestId)) throw failure(400, 'invalid_subject');
  const body = textField(input.body, 'message_body', 20000);
  if (input.createDraft !== undefined && typeof input.createDraft !== 'boolean') throw failure(400, 'invalid_create_draft');
  const attachment = input.attachment;
  if (!attachment || typeof attachment !== 'object' || Object.keys(attachment).some(key => !['name', 'contentBytes'].includes(key))) throw failure(400, 'invalid_attachment');
  if (attachment.name !== requestId + '.xlsx') throw failure(400, 'invalid_attachment_name');
  const encoded = attachment.contentBytes;
  if (typeof encoded !== 'string' || encoded.length > Math.ceil(MAX_FILE / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) throw failure(400, 'invalid_attachment_encoding');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length < 4 || bytes.length > MAX_FILE || !bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) throw failure(400, 'invalid_xlsx_attachment');
  return {
    requestId,
    message: {
      subject, body: { contentType: 'Text', content: body },
      toRecipients: [{ emailAddress: { address: input.recipient.toLowerCase() } }],
      attachments: [{ '@odata.type': '#microsoft.graph.fileAttachment', name: attachment.name, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', contentBytes: encoded }],
    },
    attachmentSha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

async function readBounded(stream, limit) {
  let length = 0;
  const chunks = [];
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > limit) throw failure(413, 'body_too_large');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function createGraphClient(config, fetchImpl) {
  let cached;
  let pending;
  const user = '/users/' + encodeURIComponent(config.mailbox);
  async function token() {
    if (cached && cached.until > Date.now()) return cached.value;
    if (pending) return pending;
    pending = (async () => {
      const response = await fetchImpl(`https://login.microsoftonline.com/${config.tenant}/oauth2/v2.0/token`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: config.client, client_secret: config.secret, scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }).toString(),
      });
      if (!response.ok) throw failure(502, 'graph_authorization_failed');
      const data = JSON.parse((await readBounded(response.body, 128 * 1024)).toString());
      if (typeof data.access_token !== 'string' || !Number.isFinite(Number(data.expires_in))) throw failure(502, 'graph_authorization_failed');
      cached = { value: data.access_token, until: Date.now() + Math.max(0, Number(data.expires_in) - 120) * 1000 };
      return cached.value;
    })();
    try { return await pending; } finally { pending = undefined; }
  }
  return async (path, { method = 'GET', body, limit = MAX_BODY } = {}) => {
    if (!config.live) throw failure(409, 'graph_not_activated');
    // Callers supply only fixed mailbox-relative paths, never URLs from documents or clients.
    const response = await fetchImpl(GRAPH + user + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + await token(), 'Content-Type': 'application/json', Prefer: 'IdType="ImmutableId", outlook.body-content-type="text"' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      if (response.status === 401) cached = undefined;
      const err = failure(response.status === 429 ? 429 : response.status === 404 ? 404 : 502, response.status === 429 ? 'graph_rate_limited' : 'graph_request_failed');
      const retry = response.headers.get('retry-after');
      if (retry && /^\d{1,5}$/.test(retry)) err.retryAfter = retry;
      throw err;
    }
    if(response.status===202||response.status===204)return {accepted:true};
    return JSON.parse((await readBounded(response.body, limit)).toString());
  };
}

export function createService(config, { fetchImpl = globalThis.fetch } = {}) {
  const graph = createGraphClient(config, fetchImpl);
  const activeDrafts = new Set();
  const central=createCentral(config,{graph});
  const idPart = value => {
    if (!value || value.length > 2048 || !/^[A-Za-z0-9_+=-]+$/.test(value)) throw failure(400, 'invalid_id');
    return encodeURIComponent(value);
  };
  const server=http.createServer(async (req, res) => {
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Type': 'application/json; charset=utf-8', Vary: 'Origin' };
    const send = (status, data, extra = {}) => { res.writeHead(status, { ...headers, ...extra }); res.end(JSON.stringify(data)); };
    try {
      const origin = req.headers.origin;
      const ownOrigin=config.localUi?localOrigin(req):null;
      if(config.localUi&&!ownOrigin)throw failure(403,'local_host_required');
      if (origin && (config.localUi?origin!==ownOrigin:!config.origins.includes(origin))) throw failure(403, 'origin_denied');
      if (origin) headers['Access-Control-Allow-Origin'] = origin;
      if (req.method === 'OPTIONS') {
        if (!origin) throw failure(403, 'origin_required');
        res.writeHead(204, { ...headers, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' });
        res.end(); return;
      }
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/health') return send(200, { service: 'demetra-graph', status: 'ok', sendEnabled: false, ...(config.localUi?{localUi:true}:{}) });
      if(config.localUi&&!url.pathname.startsWith('/api/')&&serveLocal(req,res,url))return;
      if (config.apiToken.length < 32) throw failure(503, 'operator_token_not_configured');
      const authorization = req.headers.authorization || '';
      if (!equal(authorization, 'Bearer ' + config.apiToken)) throw failure(401, 'unauthorized');
      if(url.pathname.startsWith('/api/central/')){
        if(!central)throw failure(503,'central_not_configured');
        let input={};if(req.method==='POST'){
          if(!(req.headers['content-type']||'').startsWith('application/json'))throw failure(415,'json_required');
          try{input=JSON.parse((await readBounded(req,MAX_BODY)).toString());}catch(e){throw e.status?e:failure(400,'invalid_json');}
        }
        return send(200,await central.handle(req.method,url,input));
      }
      // Legacy send endpoints remain unavailable; central send requires separate approval.
      if (/(?:^|\/)send(?:Mail)?(?:\/|$)/i.test(url.pathname)) throw failure(403, 'sending_not_implemented');
      if (req.method === 'GET' && url.pathname === '/api/status') return send(200, { mode: config.live ? 'live-drafts-and-read' : 'preview', graphActivated: config.live, sendEnabled: false, mailbox: config.live ? config.mailbox : null });
      if (req.method === 'POST' && url.pathname === '/api/drafts') {
        if (!(req.headers['content-type'] || '').startsWith('application/json')) throw failure(415, 'json_required');
        let input;
        try { input = JSON.parse((await readBounded(req, MAX_BODY)).toString()); } catch (err) { throw err.status ? err : failure(400, 'invalid_json'); }
        const draft = validateDraft(input);
        const summary = { requestId: draft.requestId, recipient: draft.message.toRecipients[0].emailAddress.address, subject: draft.message.subject, body: draft.message.body.content, attachment: { name: draft.message.attachments[0].name, sha256: draft.attachmentSha256 }, sent: false };
        if (!input.createDraft) return send(200, { ...summary, status: 'preview', graphCalled: false });
        if (!config.live) throw failure(409, 'graph_not_activated');
        if (!config.recipients.includes(summary.recipient)) throw failure(403, 'recipient_not_allowed');
        const key = draft.requestId + ':' + summary.recipient;
        if (activeDrafts.has(key)) throw failure(409, 'draft_creation_in_progress');
        activeDrafts.add(key);
        try {
          // Never retry POST automatically. An interrupted response can leave a draft in Outlook.
          const result = await graph('/messages', { method: 'POST', body: draft.message });
          return send(201, { ...summary, status: 'draft-created', draftId: result.id, webLink: result.webLink || null, graphCalled: true });
        } finally { activeDrafts.delete(key); }
      }
      if (req.method === 'GET' && url.pathname === '/api/messages') {
        const skip = url.searchParams.get('skip') || '0';
        if (!/^(?:0|[1-9]\d{0,4})$/.test(skip) || Number(skip) > 10000) throw failure(400, 'invalid_skip');
        const data = await graph('/mailFolders/inbox/messages?$top=25&$skip=' + skip + '&$orderby=receivedDateTime%20desc&$select=id,subject,from,receivedDateTime,hasAttachments,internetMessageId');
        return send(200, { messages: data.value || [], nextSkip: data['@odata.nextLink'] ? Number(skip) + 25 : null });
      }
      const list = /^\/api\/messages\/([^/]+)\/attachments$/.exec(url.pathname);
      if (req.method === 'GET' && list) {
        const data = await graph('/messages/' + idPart(decodeURIComponent(list[1])) + '/attachments?$select=id,name,contentType,size,isInline');
        return send(200, { attachments: data.value || [], incomplete: Boolean(data['@odata.nextLink']) });
      }
      const attachment = /^\/api\/messages\/([^/]+)\/attachments\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && attachment) {
        const data = await graph('/messages/' + idPart(decodeURIComponent(attachment[1])) + '/attachments/' + idPart(decodeURIComponent(attachment[2])), { limit: 16 * 1024 * 1024 });
        if (data['@odata.type'] !== '#microsoft.graph.fileAttachment' || !/\.(pdf|xlsx|xls|ods)$/i.test(data.name || '') || typeof data.contentBytes !== 'string') throw failure(415, 'unsupported_attachment');
        const bytes = Buffer.from(data.contentBytes, 'base64');
        if (bytes.length > 10 * 1024 * 1024) throw failure(413, 'attachment_too_large');
        return send(200, { name: data.name.replace(/[\\/\r\n]/g, '_'), contentType: data.contentType, contentBytes: data.contentBytes, sha256: createHash('sha256').update(bytes).digest('hex') });
      }
      throw failure(404, 'not_found');
    } catch (err) {
      // Do not return upstream response bodies, headers, tokens, addresses or exception text.
      if (!res.headersSent) send(err.status || 502, { error: err.code && err.status ? err.code : 'service_request_failed' }, err.retryAfter ? { 'Retry-After': err.retryAfter } : {});
      else res.end();
    }
  });
  if(central){server.on('listening',()=>central.start());server.on('close',()=>central.stop());}
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = configFromEnv();
  const server = createService(config);
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  server.maxRequestsPerSocket = 100;
  server.listen(config.port, config.host, () => console.log(`Demetra Graph listening on ${config.host}:${config.port}; mode=${config.live ? 'drafts-and-read' : 'preview'}; central sending=${config.centralSend ? "enabled" : "disabled"}`));
}
