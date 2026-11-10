// Local test of POST /api/waitlist (the hidden /os page) with a fake Notion and a fake Resend. Sends nothing real.
//   node scripts/waitlist-test.mjs
import http from 'node:http';
import { spawn } from 'node:child_process';
import worker from '../worker/index.js';

const NOTION = 'http://127.0.0.1:8798';
const emails = [];
const resend = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => { emails.push(JSON.parse(b)); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"id":"x"}'); });
}).listen(8811);
const notionProc = spawn('node', ['scripts/fake-notion.mjs'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 700));

const env = { ASSETS: { fetch: async () => new Response('asset') }, NOTION_TOKEN: 'x', NOTION_QUIZ_DB_ID: 'db', NOTION_BASE_URL: `${NOTION}/v1`, RESEND_API_KEY: 'x', LEAD_EMAIL_FROM: 'from@example.com', LEAD_EMAIL_TO: 'owner@example.com', RESEND_BASE_URL: 'http://127.0.0.1:8811', GUIDE_URL: 'https://example.com/guide.pdf', GUIDE_UNSUB_SECRET: 's', GUIDE_NOTION_PROPS: '1' };

let n = 0, bad = 0;
const ok = (name, cond, extra = '') => { n++; if (!cond) bad++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`); };
async function call(e, method, path, body, ip = '9.9.9.9', origin = 'https://ensemble-ai.io') {
  const pending = [];
  const res = await worker.fetch(new Request(`https://ensemble-ai.io${path}`, { method, headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, origin }, body: body ? JSON.stringify(body) : undefined }), e, { waitUntil: (p) => pending.push(p) });
  await Promise.all(pending);
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
const dump = async () => (await (await fetch(`${NOTION}/_dump`)).json());
const good = (o = {}) => ({ name: 'Dana Test', contact: 'dana@example.com', businessType: 'Health and wellness', teamSize: '2 to 10', firstTask: 'Answer the same WhatsApp questions', consentAt: new Date().toISOString(), website: '', ...o });
const post = (body, ip, e = env) => call(e, 'POST', '/api/waitlist', body, ip);

// 1. a valid email signup
let r = await post(good(), '1.0.0.1');
ok('valid email signup returns ok', r.status === 200 && r.json?.ok === true, JSON.stringify(r));
let rows = await dump();
let row = rows.find((p) => p.email === 'dana@example.com');
ok('row: status os-waitlist, name, consent', row?.status === 'os-waitlist' && row?.name === 'Dana Test' && row?.consent === true, JSON.stringify(row));
ok('row: the three answers are in the pain field', row?.pain === '[OS waitlist] First task: Answer the same WhatsApp questions | Business type: Health and wellness | Team size: 2 to 10', row?.pain);
ok('row: utm_source is "os", phone empty', row?.utm_source === 'os' && row?.phone === null, JSON.stringify(row));
ok('row: session_id is a valid UUID derived from the contact', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/.test(row?.session_id || ''), row?.session_id);

// 2. phones
r = await post(good({ name: 'Il Phone', contact: '050-123 4567' }), '1.0.0.2');
row = (await dump()).find((p) => p.name === 'Il Phone');
ok('Israeli mobile is stored as +972 and no email', r.json?.ok === true && row?.phone === '+972501234567' && row?.email === null, JSON.stringify(row));
r = await post(good({ name: 'Intl Phone', contact: '+1 (415) 555-0123' }), '1.0.0.3');
row = (await dump()).find((p) => p.name === 'Intl Phone');
ok('international number is accepted', r.json?.ok === true && row?.phone === '+14155550123', JSON.stringify(row));

// 3. first write wins: the same contact again changes nothing (nobody can replace another person's signup)
const before = (await dump()).length;
r = await post(good({ name: 'Someone Else', contact: 'DANA@Example.com', firstTask: 'Quotes, every week' }), '1.0.0.4');
rows = await dump();
ok('same email again (different case) makes no second row and still answers ok', r.json?.ok === true && rows.length === before && rows.filter((p) => p.email === 'dana@example.com').length === 1, `${rows.length} vs ${before}`);
row = rows.find((p) => p.email === 'dana@example.com');
ok('...and the first name and answers are kept, not replaced', row?.name === 'Dana Test' && row?.pain?.includes('Answer the same WhatsApp questions') && !row?.pain?.includes('Quotes, every week'), JSON.stringify(row));

// 4. utm
r = await post(good({ name: 'Utm', contact: 'utm@example.com', utm: { source: 'meta', medium: 'paid', campaign: 'os-test' } }), '1.0.0.5');
ok('utm source is stored as os:meta', r.json?.ok === true && (await dump()).find((p) => p.email === 'utm@example.com')?.utm_source === 'os:meta');

// 5. refusals store nothing
const count = (await dump()).length;
r = await post(good({ website: 'http://spam', contact: 'bot@example.com' }), '1.0.0.6');
ok('honeypot: ok, nothing stored', r.json?.ok === true && (await dump()).length === count);
r = await post(good({ contact: 'hello' }), '1.0.0.7');
ok('bad contact is refused with field "contact"', r.status === 400 && r.json?.error === 'invalid_contact' && r.json?.field === 'contact');
r = await post(good({ name: '  ' }), '1.0.0.8');
ok('empty name is refused', r.status === 400 && r.json?.field === 'name');
r = await post(good({ firstTask: '' }), '1.0.0.9');
ok('empty first task is refused', r.status === 400 && r.json?.field === 'firstTask');
r = await post(good({ firstTask: 'x'.repeat(1001) }), '1.0.0.10');
ok('a 1001-character task is refused', r.status === 400 && r.json?.field === 'firstTask');
r = await post(good({ businessType: 'Space pirates' }), '1.0.0.11');
ok('a dropdown value that is not on the page is refused', r.status === 400 && r.json?.error === 'invalid_choice');
r = await post(good({ consentAt: '2020-01-01T00:00:00Z' }), '1.0.0.12');
ok('a stale consent time is refused', r.status === 400 && r.json?.error === 'consent_required');
r = await post(good({ consentAt: undefined }), '1.0.0.13');
ok('a missing consent time is refused', r.status === 400 && r.json?.error === 'consent_required');
ok('none of the refusals stored a row', (await dump()).length === count);

// 6. method and origin
r = await call(env, 'GET', '/api/waitlist');
ok('GET is refused', r.status === 405);
r = await call(env, 'POST', '/api/waitlist', good(), '1.0.0.14', 'https://evil.example');
ok('a foreign origin is refused', r.status === 403);

// 7. rate limit: 5 an hour per IP
let last;
for (let i = 0; i < 6; i++) last = await post(good({ name: `Rl ${i}`, contact: `rl${i}@example.com` }), '2.2.2.2');
ok('the 6th signup from one IP in an hour gets 429 with retry-after', last.status === 429 && last.json?.error === 'rate_limited' && last.json?.retry_after > 0, JSON.stringify(last));
ok('...and a different IP is not affected', (await post(good({ name: 'Other ip', contact: 'otherip@example.com' }), '3.3.3.3')).json?.ok === true);

// 8. Notion trouble never looks like success
r = await post(good({ contact: 'fail@example.com' }), '4.4.4.4', { ...env, NOTION_BASE_URL: 'http://127.0.0.1:1/v1' });
ok('Notion unreachable: 502 save_failed, not ok', r.status === 502 && r.json?.ok === false && r.json?.error === 'save_failed', JSON.stringify(r));
r = await post(good({ contact: 'noconf@example.com' }), '4.4.4.5', { ...env, NOTION_TOKEN: undefined });
ok('Notion not configured: 503 not_configured, not ok', r.status === 503 && r.json?.ok === false && r.json?.error === 'not_configured', JSON.stringify(r));
ok('neither failure stored a row', !(await dump()).some((p) => p.email === 'fail@example.com' || p.email === 'noconf@example.com'));

// 9. no email is ever sent
ok('no email was sent by any waitlist call', emails.length === 0, `${emails.length} sent`);

// 9b. regression (Gatekeeper, 2026-11-10): a waitlist person who later takes the guide gets an unsubscribe link that works on THEIR row
const sign = (email) => call(env, 'POST', '/api/guide/signup', { email, consentAt: new Date().toISOString(), source: 'test', website: '' }, '6.6.6.6');
const mailsBefore = emails.length;
const rowsBeforeGuide = (await dump()).length;
r = await sign('dana@example.com');
const guideMail = emails.slice(mailsBefore);
ok('guide signup for a waitlist email sends the one guide email', r.json?.ok === true && guideMail.length === 1, JSON.stringify(r.json));
ok('...and reuses the waitlist row (no new row)', (await dump()).length === rowsBeforeGuide);
const tok = (guideMail[0]?.text || '').match(/unsubscribe\?t=([^\s]+)/)?.[1];
r = await call(env, 'GET', `/api/guide/unsubscribe?t=${tok}`);
const danaRow = (await dump()).find((p) => p.email === 'dana@example.com');
ok('...and its unsubscribe link is recorded on the waitlist row', r.status === 200 && danaRow?.guide_unsubscribed_at !== undefined && danaRow?.status === 'os-waitlist', JSON.stringify({ status: r.status, danaRow }));

// 9c. whole-site cap: a flood from many IPs is stopped before it can reach the quiz's Notion allowance (60 an hour)
let firstBlocked = -1, blocked429;
for (let i = 0; i < 80 && firstBlocked < 0; i++) {
  const x = await post(good({ name: `Flood ${i}`, contact: `flood${i}@example.com` }), `10.20.${i}.1`);
  if (x.status === 429) { firstBlocked = i; blocked429 = x; }
}
ok('a flood from many different IPs hits the whole-site cap', firstBlocked > 0 && blocked429?.json?.error === 'rate_limited' && blocked429?.json?.retry_after > 0, `first 429 at ${firstBlocked}`);
ok('...and the cap is not the per-IP limit (each flood IP used only one call)', firstBlocked > 5);

// 10. the rest of the Worker is untouched
r = await call(env, 'GET', '/api/guide/config');
ok('guide config still answers', r.json?.ok === true);
r = await call(env, 'GET', '/os/');
ok('/os/ still falls through to the static assets', r.text === 'asset');

console.log(`\n${n - bad}/${n} passed`);
notionProc.kill();
resend.close();
process.exit(bad ? 1 : 0);
