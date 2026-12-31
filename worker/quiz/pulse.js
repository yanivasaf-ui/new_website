// @ts-check
// Pre-workshop questionnaire (a hidden page). One POST, one row in its OWN private Notion database. No email is sent.
//   POST /api/pulse  { session, name, jobTitle, role, topJobs, repeatJob, checkJob, tools, computer, aiUse, aiTools,
//                      conf: { chat, prompt, ... } (1 to 5 each, see CONF), aiBest, aiWorst, feeling, feelingNote, blocker, blockerNote,
//                      noGo, hope, website }
// The database id lives in NOTION_PULSE_DB_ID (separate from the quiz leads database) and is shared with the same
// Notion integration (NOTION_TOKEN). Sending the same session again updates its row, so a person can fix an answer.
import { json, guard, limited, readJson, clientIp, logErr } from './handlers.js';
import { rateLimit } from './ratelimit.js';

const NOTION_API = 'https://api.notion.com/v1'; // NOTION_BASE_URL overrides it (tests only)
const NOTION_VERSION = '2022-06-28';
const TIMEOUT_MS = 6000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The exact options on the page and in the Notion selects. Anything else is refused. */
export const AI_USE = ['Never', 'Tried it', 'Monthly', 'Weekly', 'Daily'];
export const FEELINGS = ['Excited', 'Curious', 'Unsure', 'Worried', 'Doubtful', 'No strong feeling'];
export const COMPUTERS = ['Mac', 'PC', 'Both', 'Other'];
export const BLOCKERS = ['I do not know how', 'I have no time', 'I am not sure what is allowed', 'I do not see the point', 'I worry about the quality', 'Something else'];

/** The confidence rows: page id -> Notion number column. The page asks the same rows again at the end of the workshop day. */
export const CONF = {
  chat: 'Confidence: chatting with AI',
  prompt: 'Confidence: clear request',
  context: 'Confidence: files and context',
  voice: 'Confidence: company voice',
  spot: 'Confidence: spotting mistakes',
  data: 'Confidence: data safety',
  analyse: 'Confidence: analysing data',
  media: 'Confidence: images and video',
  connect: 'Confidence: connect to tools',
  routine: 'Confidence: build a routine task',
  landing: 'Confidence: build a landing page',
  app: 'Confidence: build an internal app',
  skill: 'Confidence: build a skill',
  agent: 'Confidence: build an agent',
  agentic: 'Confidence: build an agentic workflow',
};

/** @param {import('../index.js').Env} env */
const configured = (env) => Boolean(env.NOTION_TOKEN && env.NOTION_PULSE_DB_ID);

/** @param {unknown} v @param {number} max */
const clean = (v, max) => String(v ?? '').trim().slice(0, max);

/** @param {string} s */
const rich = (s) => ({ rich_text: (s.match(/[\s\S]{1,2000}/g) || []).slice(0, 5).map((c) => ({ text: { content: c } })) });
/** @param {string} s */
const select = (s) => ({ select: s ? { name: s } : null });
/** @param {unknown} v @returns {number | null} */
const score = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
};

/** @param {import('../index.js').Env} env @param {string} path @param {string} method @param {any} body */
async function notion(env, path, method, body) {
  const res = await fetch((env.NOTION_BASE_URL || NOTION_API) + path, {
    method,
    headers: { authorization: `Bearer ${env.NOTION_TOKEN}`, 'notion-version': NOTION_VERSION, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`notion ${method} ${path} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

/**
 * @param {Request} request @param {import('../index.js').Env} env @param {import('../index.js').Ctx} ctx
 */
export async function handlePulse(request, env, ctx) {
  const blocked = guard(request);
  if (blocked) return blocked;
  const body = await readJson(request);
  if (!body || typeof body !== 'object') return json({ ok: false, error: 'invalid_json' }, 400);
  if (body.website) return json({ ok: true }); // honeypot: nothing stored

  const session = clean(body.session, 60);
  if (!UUID_RE.test(session)) return json({ ok: false, error: 'invalid_session' }, 400);
  const name = clean(body.name, 121);
  if (!name || name.length > 120) return json({ ok: false, error: 'invalid_name', field: 'name' }, 400);
  const aiUse = clean(body.aiUse, 40);
  if (aiUse && !AI_USE.includes(aiUse)) return json({ ok: false, error: 'invalid_choice', field: 'aiUse' }, 400);
  const feeling = clean(body.feeling, 40);
  if (feeling && !FEELINGS.includes(feeling)) return json({ ok: false, error: 'invalid_choice', field: 'feeling' }, 400);
  const computer = clean(body.computer, 20);
  if (computer && !COMPUTERS.includes(computer)) return json({ ok: false, error: 'invalid_choice', field: 'computer' }, 400);
  const blocker = clean(body.blocker, 60);
  if (blocker && !BLOCKERS.includes(blocker)) return json({ ok: false, error: 'invalid_choice', field: 'blocker' }, 400);

  const rl = await rateLimit(env, 'pulse', clientIp(request));
  if (!rl.allowed) return limited(rl);
  const all = await rateLimit(env, 'pulse_all', 'all');
  if (!all.allowed) return limited(all);
  if (!configured(env)) return json({ ok: false, error: 'not_configured' }, 503);

  /** @type {Record<string, any>} */
  const props = {
    Name: { title: [{ text: { content: name } }] },
    Title: rich(clean(body.jobTitle, 200)),
    Role: rich(clean(body.role, 300)),
    'Top jobs': rich(clean(body.topJobs, 1500)),
    'Repeat job': rich(clean(body.repeatJob, 1500)),
    'Needs careful checking': rich(clean(body.checkJob, 1500)),
    'Daily tools': rich(clean(body.tools, 800)),
    Computer: select(computer),
    'AI use': select(aiUse),
    'AI tools': rich(clean(body.aiTools, 1500)),
    ...Object.fromEntries(Object.entries(CONF).map(([id, col]) => [col, { number: score(body.conf && typeof body.conf === 'object' ? body.conf[id] : null) }])),
    'AI best': rich(clean(body.aiBest, 1500)),
    'AI worst': rich(clean(body.aiWorst, 1500)),
    Feeling: select(feeling),
    'Feeling comment': rich(clean(body.feelingNote, 1500)),
    'Main blocker': select(blocker),
    'Blocker detail': rich(clean(body.blockerNote, 800)),
    'No-go for AI': rich(clean(body.noGo, 1500)),
    'Hope for the day': rich(clean(body.hope, 1500)),
    Session: rich(session),
  };

  try {
    const found = await notion(env, `/databases/${env.NOTION_PULSE_DB_ID}/query`, 'POST', {
      filter: { property: 'Session', rich_text: { equals: session } },
      page_size: 1,
    });
    const existing = found.results?.[0];
    if (existing) await notion(env, `/pages/${existing.id}`, 'PATCH', { properties: props });
    else await notion(env, '/pages', 'POST', { parent: { database_id: env.NOTION_PULSE_DB_ID }, properties: props });
  } catch (e) {
    logErr('notion pulse')(e);
    return json({ ok: false, error: 'save_failed' }, 502);
  }
  return json({ ok: true });
}
