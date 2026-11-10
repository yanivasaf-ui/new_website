// @ts-check
// The Ensemble OS waiting list (the hidden /os page). One POST, one Notion row, NO email sent.
//   POST /api/waitlist  { name, contact, businessType, teamSize, firstTask, consentAt, utm?, website }
// The row goes into the existing leads database with status "os-waitlist". Submitting the same email or phone again
// updates the same row (the session_id is derived from the contact), so there are no duplicates.
import { json, guard, limited, readJson, clientIp, logErr } from './handlers.js';
import { rateLimit } from './ratelimit.js';
import { upsertLead, findLeadBySession, notionConfigured } from './notion.js';
import { normalizeIlMobile } from '../../quiz/phone.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]{1,200}\.[^\s@]{2,}$/;
/** International numbers: + and 8 to 15 digits. Israeli mobiles are normalized by normalizeIlMobile first. */
const INTL_RE = /^\+\d{8,15}$/;
/** The exact options of the two dropdowns on /os. Anything else is refused. */
export const BUSINESS_TYPES = ['Home and trade services', 'Health and wellness', 'Agency or consulting', 'Retail or e-commerce', 'Other'];
export const TEAM_SIZES = ['Just me', '2 to 10', '11 to 50', 'More than 50'];
const CONSENT_WINDOW_MS = 36e5; // same window as the guide signup

/** @param {unknown} v @param {number} max */
const clean = (v, max) => String(v ?? '').trim().slice(0, max);

/** @param {string} s */
async function sha256hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * @param {unknown} raw
 * @returns {{ kind: 'email', value: string } | { kind: 'phone', value: string } | null}
 */
export function parseContact(raw) {
  const s = clean(raw, 254);
  if (EMAIL_RE.test(s)) return { kind: 'email', value: s.toLowerCase() };
  const il = normalizeIlMobile(s);
  if (il) return { kind: 'phone', value: il.e164 };
  const d = s.replace(/[\s\-().]/g, '').replace(/^00/, '+');
  if (INTL_RE.test(d)) return { kind: 'phone', value: d };
  return null;
}

/** @param {string} content */
const rich = (content) => ({ rich_text: content ? [{ text: { content: content.slice(0, 2000) } }] : [] });

/**
 * @param {Request} request @param {import('../index.js').Env} env @param {import('../index.js').Ctx} ctx
 */
export async function handleWaitlist(request, env, ctx) {
  const blocked = guard(request);
  if (blocked) return blocked;
  const body = await readJson(request);
  if (!body || typeof body !== 'object') return json({ ok: false, error: 'invalid_json' }, 400);
  if (body.website) return json({ ok: true }); // honeypot: nothing stored

  const name = clean(body.name, 121);
  if (!name || name.length > 120) return json({ ok: false, error: 'invalid_name', field: 'name' }, 400);
  const contact = parseContact(body.contact);
  if (!contact) return json({ ok: false, error: 'invalid_contact', field: 'contact' }, 400);
  const task = clean(body.firstTask, 1001);
  if (!task || task.length > 1000) return json({ ok: false, error: 'invalid_task', field: 'firstTask' }, 400);
  const businessType = clean(body.businessType, 60);
  if (businessType && !BUSINESS_TYPES.includes(businessType)) return json({ ok: false, error: 'invalid_choice', field: 'businessType' }, 400);
  const teamSize = clean(body.teamSize, 60);
  if (teamSize && !TEAM_SIZES.includes(teamSize)) return json({ ok: false, error: 'invalid_choice', field: 'teamSize' }, 400);
  const consentAt = new Date(String(body.consentAt ?? ''));
  if (Number.isNaN(consentAt.getTime()) || Math.abs(Date.now() - consentAt.getTime()) > CONSENT_WINDOW_MS) return json({ ok: false, error: 'consent_required' }, 400);

  const rl = await rateLimit(env, 'waitlist', clientIp(request));
  if (!rl.allowed) return limited(rl);
  // Overall cap for the whole waiting list. Signups share the Notion token and database with the quiz, so a flood spread
  // over many IPs must be stopped here, before it can use up the Notion allowance the quiz lead capture needs.
  const all = await rateLimit(env, 'waitlist_all', 'all');
  if (!all.allowed) return limited(all);
  if (!notionConfigured(env)) return json({ ok: false, error: 'not_configured' }, 503);

  const utm = body.utm && typeof body.utm === 'object' ? body.utm : {};
  const src = clean(utm.source, 40).replace(/[^\w.\-]/g, '');
  // A UUID derived from the contact, so the same contact always lands on the same row AND the guide flow (which reuses
  // a lead by email and signs its unsubscribe link with the row's session_id) sees a valid session id.
  const h = (await sha256hex(`os-waitlist:${contact.kind}:${contact.value}`)).slice(0, 32);
  const sid = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;

  /** @type {Record<string, any>} */
  const props = {
    session_id: rich(sid),
    name: { title: [{ text: { content: name } }] },
    status: { select: { name: 'os-waitlist' } },
    utm_source: rich(src ? `os:${src}` : 'os'),
    utm_medium: rich(clean(utm.medium, 60)),
    utm_campaign: rich(clean(utm.campaign, 60)),
    // The submit is the consent: the form says "You'll hear from me about early access" right under the button.
    consent: { checkbox: true },
    // The existing free-text column (the quiz uses it for the pain question) carries the three form answers.
    pain: rich(`[OS waitlist] First task: ${task} | Business type: ${businessType || '-'} | Team size: ${teamSize || '-'}`),
  };
  if (contact.kind === 'email') props.email = { email: contact.value };
  else props.whatsapp = { phone_number: contact.value };

  try {
    // First write wins. A contact that is already on the list is left exactly as it is, so nobody can replace another
    // person's name or answer by submitting their email or phone. The visitor sees the same success either way.
    if (await findLeadBySession(env, sid)) return json({ ok: true });
    const res = await upsertLead(env, sid, props);
    if (!res) return json({ ok: false, error: 'not_configured' }, 503);
  } catch (e) {
    logErr('notion waitlist')(e);
    return json({ ok: false, error: 'save_failed' }, 502);
  }
  return json({ ok: true });
}
