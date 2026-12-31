// Local test of POST /api/pulse (the hidden pre-workshop questionnaire) against a tiny fake Notion. Sends nothing real.
//   node scripts/pulse-test.mjs
//   node scripts/pulse-test.mjs --serve   keeps the fake Notion on :8799 for `wrangler dev` and prints the rows on exit
import http from 'node:http';
import worker from '../worker/index.js';

const pages = [];
let nextId = 1;
const notion = http
  .createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const data = b ? JSON.parse(b) : {};
      const send = (o, code = 200) => (res.writeHead(code, { 'content-type': 'application/json' }), res.end(JSON.stringify(o)));
      if (req.url === '/_dump') return send(pages);
      if (req.method === 'POST' && /\/v1\/databases\/[^/]+\/query$/.test(req.url)) {
        const want = data.filter?.rich_text?.equals;
        return send({ results: pages.filter((p) => p.properties.Session?.rich_text?.[0]?.text?.content === want).slice(0, 1) });
      }
      if (req.method === 'POST' && req.url === '/v1/pages') {
        const p = { id: `p${nextId++}`, parent: data.parent, properties: data.properties };
        pages.push(p);
        return send(p);
      }
      const m = req.url.match(/^\/v1\/pages\/(p\d+)$/);
      if (req.method === 'PATCH' && m) {
        const p = pages.find((x) => x.id === m[1]);
        Object.assign(p.properties, data.properties);
        return send(p);
      }
      send({ message: 'not found' }, 404);
    });
  })
  .listen(8799);

const serve = process.argv.includes('--serve');
if (serve) {
  console.log('fake Notion on http://127.0.0.1:8799 (Ctrl+C to stop)');
  process.on('SIGINT', () => { console.log(JSON.stringify(pages, null, 1)); process.exit(0); });
} else {
  const env = { ASSETS: { fetch: async () => new Response('asset') }, NOTION_TOKEN: 'x', NOTION_PULSE_DB_ID: 'db', NOTION_BASE_URL: 'http://127.0.0.1:8799/v1' };
  let n = 0, bad = 0;
  const ok = (name, cond, extra = '') => { n++; if (!cond) bad++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`); };
  const call = async (e, body, ip = '3.3.3.3', origin = 'https://ensemble-ai.io', method = 'POST') => {
    const res = await worker.fetch(new Request('https://ensemble-ai.io/api/pulse', { method, headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, origin }, body: body ? JSON.stringify(body) : undefined }), e, { waitUntil() {} });
    const t = await res.text();
    let json = null; try { json = JSON.parse(t); } catch {}
    return { status: res.status, json };
  };
  const S1 = '11111111-1111-4111-8111-111111111111';
  const S2 = '22222222-2222-4222-8222-222222222222';
  const good = (o = {}) => ({ session: S1, name: 'Dana Test', jobTitle: 'Content lead', role: 'Writes case studies', topJobs: 'Posts, webinars, emails', repeatJob: 'Weekly report, every Monday, 2 hours', checkJob: 'Customer claims', tools: 'Notion', computer: 'Mac', aiUse: 'Weekly', aiTools: 'ChatGPT personal', conf: { chat: '4', spot: '2', voice: '4', agent: '1', agentic: '5' }, aiBest: 'Drafted an outline', aiWorst: 'Invented a stat', feeling: 'Curious', feelingNote: '', blocker: 'I have no time', blockerNote: '', noGo: 'Customer emails', hope: 'A routine for reports', website: '', ...o });
  const text = (p, k) => p?.properties[k]?.rich_text?.[0]?.text?.content;

  let r = await call(env, good());
  ok('valid submission returns ok', r.status === 200 && r.json?.ok === true, JSON.stringify(r));
  let row = pages[0];
  ok('row is created in the pulse database', pages.length === 1 && row.parent?.database_id === 'db');
  ok('name, team, repeat job stored', row.properties.Name.title[0].text.content === 'Dana Test' && text(row, 'Title') === 'Content lead' && text(row, 'Repeat job').includes('Weekly report'));
  ok('selects stored with exact option names', row.properties['AI use'].select.name === 'Weekly' && row.properties.Feeling.select.name === 'Curious' && row.properties['Main blocker'].select.name === 'I have no time');
  ok('confidence stored as numbers in the right columns', row.properties['Confidence: chatting with AI'].number === 4 && row.properties['Confidence: spotting mistakes'].number === 2 && row.properties['Confidence: company voice'].number === 4 && row.properties['Confidence: build an agent'].number === 1 && row.properties['Confidence: build an agentic workflow'].number === 5);
  ok('rows not answered are stored empty', row.properties['Confidence: build a skill'].number === null && row.properties['Confidence: data safety'].number === null);

  r = await call(env, good({ hope: 'Updated answer', conf: { spot: '5' } }));
  ok('same session again updates the same row (no duplicate)', r.json?.ok === true && pages.length === 1 && text(pages[0], 'Hope for the day') === 'Updated answer' && pages[0].properties['Confidence: spotting mistakes'].number === 5, `${pages.length}`);

  r = await call(env, good({ session: S2, name: 'Second Person', aiUse: '', feeling: '', blocker: '', conf: { chat: '9', spot: 'x', agent: 2.5, unknown: '3' } }));
  ok('a different session makes a second row', r.json?.ok === true && pages.length === 2);
  ok('empty, out-of-range and unknown confidence answers are stored as empty, not invented', pages[1].properties['AI use'].select === null && pages[1].properties['Confidence: chatting with AI'].number === null && pages[1].properties['Confidence: spotting mistakes'].number === null && pages[1].properties['Confidence: build an agent'].number === null && !('unknown' in pages[1].properties));
  r = await call(env, good({ session: '77777777-7777-4777-8777-777777777777', name: 'No Conf Object', conf: 'oops' }));
  ok('a malformed confidence value does not crash', r.json?.ok === true);

  r = await call(env, good({ name: '   ' }));
  ok('missing name is refused with field=name', r.status === 400 && r.json?.field === 'name');
  r = await call(env, good({ session: 'not-a-uuid' }));
  ok('bad session id is refused', r.status === 400 && r.json?.error === 'invalid_session');
  r = await call(env, good({ aiUse: 'Constantly' }));
  ok('option outside the list is refused', r.status === 400 && r.json?.field === 'aiUse');
  r = await call(env, good({ feeling: 'Angry' }));
  ok('feeling outside the list is refused', r.status === 400 && r.json?.field === 'feeling');
  r = await call(env, good({ computer: 'Linux box' }));
  ok('computer outside the list is refused', r.status === 400 && r.json?.field === 'computer');
  ok('computer choice stored', row.properties.Computer?.select?.name === 'Mac');
  r = await call(env, good({ blocker: 'Lunch' }));
  ok('blocker outside the list is refused', r.status === 400 && r.json?.field === 'blocker');

  const count = pages.length;
  r = await call(env, good({ session: '33333333-3333-4333-8333-333333333333', website: 'http://spam' }));
  ok('honeypot answers ok but stores nothing', r.json?.ok === true && pages.length === count);
  r = await call(env, good(), '4.4.4.4', 'https://evil.example');
  ok('foreign origin is refused', r.status === 403);
  r = await call(env, null, '4.4.4.5', 'https://ensemble-ai.io', 'GET');
  ok('GET is refused', r.status === 405);
  r = await call({ ...env, NOTION_PULSE_DB_ID: undefined }, good({ session: '44444444-4444-4444-8444-444444444444' }), '5.5.5.5');
  ok('without a database id the endpoint answers 503, not a crash', r.status === 503 && r.json?.error === 'not_configured');
  r = await call({ ...env, NOTION_BASE_URL: 'http://127.0.0.1:9' }, good({ session: '55555555-5555-4555-8555-555555555555' }), '6.6.6.6');
  ok('Notion down gives 502 save_failed', r.status === 502 && r.json?.error === 'save_failed');

  let last;
  for (let i = 0; i < 32; i++) last = await call(env, good({ session: `66666666-6666-4666-8666-6666666666${String(i).padStart(2, '0')}`, name: `Load ${i}` }), '7.7.7.7');
  ok('per-IP limit stops the 31st submission (429)', last.status === 429 && last.json?.error === 'rate_limited', JSON.stringify(last));

  console.log(`\n${n - bad}/${n} passed`);
  notion.close();
  process.exit(bad ? 1 : 0);
}
