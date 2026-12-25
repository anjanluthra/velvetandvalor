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

// ── Unfinished checkouts (reminder emails + resume links) ───────
const CARTS_KEY = 'vv:carts'; // Redis hash: field=token, value=JSON record

function parseHash(flat) {
  const out = [];
  if (Array.isArray(flat)) {
    for (let i = 0; i < flat.length; i += 2) {
      try { out.push([flat[i], JSON.parse(flat[i + 1])]); } catch { /* skip malformed */ }
    }
  }
  return out;
}

async function putCart(rec) {
  await cmd(['HSET', CARTS_KEY, rec.token, JSON.stringify(rec)]);
}

async function getCart(token) {
  const v = await cmd(['HGET', CARTS_KEY, String(token)]);
  if (!v) return null;
  try { return JSON.parse(v); } catch { return null; }
}

async function deleteCart(token) {
  await cmd(['HDEL', CARTS_KEY, String(token)]);
}

async function listCarts() {
  return parseHash(await cmd(['HGETALL', CARTS_KEY])).map(([, v]) => v);
}

/** Forget every saved bag for someone who has just bought. */
async function deleteCartsFor({ email, piId }) {
  const e = lc(email);
  for (const c of await listCarts()) {
    if ((e && c.email === e) || (piId && c.piId === piId)) await deleteCart(c.token);
  }
}

// ── Customer follow-ups: what each person has been sent ─────────
const CUSTOMERS_KEY = 'vv:cust-flow'; // Redis hash: field=email(lc), value=JSON state

async function listCustomerStates() {
  return new Map(parseHash(await cmd(['HGETALL', CUSTOMERS_KEY])));
}

async function putCustomerState(email, state) {
  await cmd(['HSET', CUSTOMERS_KEY, lc(email), JSON.stringify(state)]);
}

/** Take a one-time claim on a send. False if someone already has it. */
async function claim(key, value, ttlSeconds) {
  return (await cmd(['SET', key, String(value), 'NX', 'EX', String(ttlSeconds)])) === 'OK';
}

async function release(key) {
  await cmd(['DEL', key]);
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
  putCart,
  getCart,
  deleteCart,
  listCarts,
  deleteCartsFor,
  listCustomerStates,
  putCustomerState,
  claim,
  release,
  getCatalog,
  putCatalog,
};
