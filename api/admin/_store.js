/**
 * Velvet & Valor — Admin user store (Vercel KV / Upstash Redis over REST).
 * No npm dependency: talks to the Upstash REST API with fetch.
 * Configure with KV_REST_API_URL + KV_REST_API_TOKEN (Vercel KV integration),
 * or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN.
 */
const REST_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REST_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

const USERS_KEY = 'vv:users'; // Redis hash: field=email(lowercase), value=JSON

function isConfigured() {
  return Boolean(REST_URL && REST_TOKEN);
}

const lc = (email) => String(email || '').trim().toLowerCase();

async function cmd(args) {
  if (!isConfigured()) {
    throw new Error('User store not configured. Set KV_REST_API_URL and KV_REST_API_TOKEN.');
  }
  const r = await fetch(REST_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${REST_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    throw new Error(`KV error ${r.status}: ${t}`);
  }
  const data = await r.json();
  return data.result;
}

async function getUser(email) {
  const v = await cmd(['HGET', USERS_KEY, lc(email)]);
  if (!v) return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}

async function putUser(user) {
  user.email = lc(user.email);
  await cmd(['HSET', USERS_KEY, user.email, JSON.stringify(user)]);
  return user;
}

async function deleteUser(email) {
  await cmd(['HDEL', USERS_KEY, lc(email)]);
}

async function listUsers() {
  const flat = await cmd(['HGETALL', USERS_KEY]);
  const out = [];
  if (Array.isArray(flat)) {
    for (let i = 0; i < flat.length; i += 2) {
      try {
        out.push(JSON.parse(flat[i + 1]));
      } catch {
        /* skip malformed */
      }
    }
  }
  return out;
}

async function putInvite(token, email, ttlSeconds) {
  await cmd(['SET', `vv:invite:${token}`, lc(email), 'EX', String(ttlSeconds)]);
}

async function getInvite(token) {
  if (!token) return null;
  return await cmd(['GET', `vv:invite:${token}`]);
}

async function deleteInvite(token) {
  await cmd(['DEL', `vv:invite:${token}`]);
}

// ── Form submissions (newsletter / waitlist / contact) ──────────
const SUBS_KEY = 'vv:submissions'; // Redis list of JSON entries, newest first

async function addSubmission(entry) {
  await cmd(['LPUSH', SUBS_KEY, JSON.stringify(entry)]);
  await cmd(['LTRIM', SUBS_KEY, '0', '4999']); // cap at 5000
}

async function listSubmissions() {
  const arr = await cmd(['LRANGE', SUBS_KEY, '0', '4999']);
  return (arr || []).map((s) => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean);
}

async function deleteSubmission(id) {
  const arr = await cmd(['LRANGE', SUBS_KEY, '0', '4999']);
  const raw = (arr || []).find((s) => { try { return JSON.parse(s).id === id; } catch { return false; } });
  if (raw) await cmd(['LREM', SUBS_KEY, '1', raw]);
}

// ── Newsletter welcome flow (6-email sequence state) ────────────
const NL_FLOW_KEY = 'vv:nl-flow';   // Redis hash: field=email(lc), value=JSON state
const NL_UNSUB_KEY = 'vv:nl-unsub'; // Redis set of unsubscribed emails (lc)

/** Enrol a subscriber into the welcome flow. `step` = number of the last email
 *  sent (0 = none yet). Re-enrolling resets the sequence. */
async function enrollNewsletterFlow(email, name) {
  const state = { email: lc(email), name: String(name || '').slice(0, 120), step: 0, startedAt: Date.now(), lastSentAt: 0 };
  await cmd(['HSET', NL_FLOW_KEY, state.email, JSON.stringify(state)]);
  return state;
}

async function getNewsletterFlow(email) {
  const v = await cmd(['HGET', NL_FLOW_KEY, lc(email)]);
  if (!v) return null;
  try { return JSON.parse(v); } catch { return null; }
}

async function updateNewsletterFlow(state) {
  state.email = lc(state.email);
  await cmd(['HSET', NL_FLOW_KEY, state.email, JSON.stringify(state)]);
  return state;
}

async function removeNewsletterFlow(email) {
  await cmd(['HDEL', NL_FLOW_KEY, lc(email)]);
}

async function listNewsletterFlows() {
  const flat = await cmd(['HGETALL', NL_FLOW_KEY]);
  const out = [];
  if (Array.isArray(flat)) {
    for (let i = 0; i < flat.length; i += 2) {
      try { out.push(JSON.parse(flat[i + 1])); } catch { /* skip malformed */ }
    }
  }
  return out;
}

async function addUnsubscribe(email) {
  await cmd(['SADD', NL_UNSUB_KEY, lc(email)]);
}

async function isUnsubscribed(email) {
  const r = await cmd(['SISMEMBER', NL_UNSUB_KEY, lc(email)]);
  return r === 1 || r === '1';
}

// ── Product catalog (collections + colourways + photos) ─────────
const CATALOG_KEY = 'vv:catalog';

async function getCatalog() {
  const v = await cmd(['GET', CATALOG_KEY]);
  if (!v) return null;
  try { return JSON.parse(v); } catch { return null; }
}

async function putCatalog(collections) {
  await cmd(['SET', CATALOG_KEY, JSON.stringify(collections)]);
}

module.exports = {
  isConfigured,
  cmd,
  getUser,
  putUser,
  deleteUser,
  listUsers,
  putInvite,
  getInvite,
  deleteInvite,
  addSubmission,
  listSubmissions,
  deleteSubmission,
  enrollNewsletterFlow,
  getNewsletterFlow,
  updateNewsletterFlow,
  removeNewsletterFlow,
  listNewsletterFlows,
  addUnsubscribe,
  isUnsubscribed,
  getCatalog,
  putCatalog,
};
