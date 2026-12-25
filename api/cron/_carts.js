/**
 * Abandoned-checkout emails for the on-domain checkout.
 *
 * Bags are saved by /api/save-contact when the customer types their email.
 *   Reminder   1 hour after they last touched the checkout (up to 3 days)
 *   10% code   20 hours after the reminder, if they still haven't bought
 *
 * Runs hourly (vercel.json `schedules`) and again with the daily recover job.
 * Safe to run twice: each send is claimed in Redis first and carries an
 * idempotency key.
 *
 * Nobody is emailed if they have bought since, unsubscribed, or had a cart
 * reminder in the last 14 days. If Stripe or Redis can't be read, nothing
 * is sent.
 */
const Stripe = require('stripe');
const store = require('../admin/_store');
const { sendCartRecoveryEmail } = require('../admin/_email');
const { paidOrders, lastPaidByEmail } = require('./_paid');
const { isTeam } = require('./_people');
const { SITE } = require('../_unsub');

const HOUR = 3600000;
const DAY = 24 * HOUR;
const REMIND_AFTER = HOUR;
const REMIND_UNTIL = 3 * DAY;
const CODE_AFTER = 20 * HOUR;
const CODE_UNTIL = 7 * DAY;
const COOLDOWN_S = 14 * 24 * 3600;
const KEEP = 30 * DAY;
const MAX_PER_RUN = 25;
const CODE = process.env.RECOVERY_DISCOUNT_CODE || 'COMEBACK10';
const OPEN = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action', 'canceled']);

/** What this bag is due now: 'remind', 'code', 'expire' or ''. */
function dueFor(rec, now) {
  if (now - rec.createdAt > KEEP) return 'expire';
  const idle = now - rec.updatedAt;
  if (!rec.stage) return idle >= REMIND_AFTER && idle <= REMIND_UNTIL ? 'remind' : '';
  if (rec.stage === 'reminded') {
    const since = now - rec.remindedAt;
    return since >= CODE_AFTER && since <= CODE_UNTIL && idle >= CODE_AFTER ? 'code' : '';
  }
  return '';
}

async function runCarts({ stripe, now = Date.now() }) {
  const out = { saved: 0, reminded: 0, code: 0, bought: 0, removed: 0, skipped: 0, failed: 0 };
  const carts = (await store.listCarts()).sort((a, b) => b.updatedAt - a.updatedAt);
  out.saved = carts.length;

  const seen = new Set();
  const work = [];
  for (const rec of carts) {
    const due = dueFor(rec, now);
    if (due === 'expire') { await store.deleteCart(rec.token); out.removed++; continue; }
    // Only someone's newest bag counts; older ones keep working as links.
    if (seen.has(rec.email)) continue;
    seen.add(rec.email);
    if (due) work.push({ rec, due });
  }
  if (!work.length) return out;

  const paid = lastPaidByEmail(await paidOrders(stripe, now - 12 * DAY));

  for (const { rec, due } of work.slice(0, MAX_PER_RUN)) {
    if (isTeam(rec)) { out.skipped++; continue; }
    if ((paid.get(rec.email) || 0) >= rec.createdAt) { await store.deleteCart(rec.token); out.bought++; continue; }
    if (await store.isUnsubscribed(rec.email)) { await store.deleteCart(rec.token); out.removed++; continue; }

    let claimed = '';
    try {
      const pi = await stripe.paymentIntents.retrieve(rec.piId);
      if (!OPEN.has(pi.status)) { out.skipped++; continue; }

      const key = due === 'remind' ? `vv:cart-mail:${rec.email}` : `vv:cart-code:${rec.token}`;
      if (!(await store.claim(key, rec.token, COOLDOWN_S))) { out.skipped++; continue; }
      claimed = key;

      const link = `${SITE}/checkout?resume=${rec.token}`;
      await sendCartRecoveryEmail({
        to: rec.email,
        name: rec.name,
        items: rec.items,
        recoveryUrl: due === 'code' ? `${link}&code=${encodeURIComponent(CODE)}` : link,
        discountCode: due === 'code' ? CODE : '',
        idempotencyKey: `cart:${due}:${rec.token}`,
      });
    } catch (e) {
      if (claimed) await store.release(claimed).catch(() => {});
      out.failed++;
      console.error('cron-carts: send failed for', rec.token.slice(0, 8), e && e.message);
      continue;
    }
    // Re-read: the customer may be back on the page editing this bag.
    const latest = (await store.getCart(rec.token)) || null;
    if (latest) {
      await store.putCart({ ...latest, stage: due === 'remind' ? 'reminded' : 'done', ...(due === 'remind' ? { remindedAt: now } : {}) });
    }
    out[due === 'remind' ? 'reminded' : 'code']++;
  }
  return out;
}

module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || (req.headers.authorization || '') !== `Bearer ${secret}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    const result = await runCarts({ stripe: new Stripe(process.env.STRIPE_SECRET_KEY) });
    console.log('cron-carts:', JSON.stringify(result));
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    console.error('cron-carts error:', err && err.message);
    return res.status(500).json({ error: 'cron failed' });
  }
};
module.exports.runCarts = runCarts;
module.exports.dueFor = dueFor;
