const store = require('./admin/_store');

/**
 * Bot / abuse filter for the public form endpoint (/api/submit).
 *
 * Layers (any one trips → submission is silently dropped, the bot still
 * gets a 200 so it learns nothing):
 *   1. Honeypot  — a hidden "website" field humans never see. Bots fill it.
 *   2. Form token — the site's JS stamps every submission with the time the
 *      page loaded (`_vt`). Scripts that POST straight to the API don't have
 *      it; bots that fill the page instantly are too fast (< MIN_FILL_MS).
 *   3. Rate limit (Redis) — per IP. Separately, overReplyLimit() caps the
 *      customer auto-reply per address so it can't flood someone's inbox.
 */

const MIN_FILL_MS = 3000;                 // nobody fills a form in < 3s
const MAX_TOKEN_AGE_MS = 7 * 24 * 3600e3; // stale/forged tokens
const IP_LIMIT = 5;                        // submissions per IP …
const IP_WINDOW_S = 3600;                  // … per hour
const EMAIL_LIMIT = 2;                     // auto-replies per email address …
const EMAIL_WINDOW_S = 24 * 3600;          // … per day

function clientIp(req) {
  const xff = String((req.headers && req.headers['x-forwarded-for']) || '');
  return (xff.split(',')[0] || (req.headers && req.headers['x-real-ip']) || '').trim() || 'unknown';
}

/** Increment a counter with expiry; returns the new count (0 if KV is down). */
async function bump(key, windowS) {
  try {
    const n = await store.cmd(['INCR', key]);
    if (n === 1) await store.cmd(['EXPIRE', key, String(windowS)]);
    return Number(n) || 0;
  } catch (e) {
    return 0; // fail open: never block real customers because Redis hiccuped
  }
}

/** Returns null if the submission looks human, otherwise a short reason. */
async function checkSubmission(req, body) {
  const b = body || {};

  if (String(b.website || '').trim()) return 'honeypot';

  const vt = Number(b._vt);
  if (!vt) return 'no-token';
  const age = Date.now() - vt;
  if (age < MIN_FILL_MS) return 'too-fast';
  if (age > MAX_TOKEN_AGE_MS) return 'stale-token';

  const ip = clientIp(req);
  if ((await bump(`vv:rl:ip:${ip}`, IP_WINDOW_S)) > IP_LIMIT) return 'ip-rate-limit';

  return null;
}

/** True if this address has already had EMAIL_LIMIT auto-replies today.
 *  The message itself still reaches the owner; only the auto-reply is skipped,
 *  so the form can't be used to flood someone else's inbox. */
async function overReplyLimit(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return false;
  return (await bump(`vv:rl:em:${e}`, EMAIL_WINDOW_S)) > EMAIL_LIMIT;
}

module.exports = { checkSubmission, overReplyLimit, clientIp, bump };
