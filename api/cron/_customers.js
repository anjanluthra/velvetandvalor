/**
 * Follow-ups for people who have bought, or asked about a piece. Daily.
 *
 *   review      once their order should have arrived: how is it, and a photo?
 *   second      about 45 days after their latest order: the other product
 *   winback     120 days or more since their latest order, with a 10% code
 *   enquiry     4 days after asking about a commission, if they haven't ordered
 *
 * One of these per person in any 10 days. Refunded orders, team orders,
 * people who chose "order updates only" and anyone unsubscribed are left out.
 * If Stripe or Redis can't be read, nothing is sent.
 *
 * `second` and `winback` are marketing. In the UK, EU, Switzerland, Canada
 * and Australia they only go to people whose checkout showed the email notice
 * with its opt-out (metadata email_notice). Orders placed before that notice
 * existed are skipped there; `review` is about the order itself and still goes.
 */
const Stripe = require('stripe');
const store = require('../admin/_store');
const { sendCustomerFlowEmail } = require('../admin/_email');
const { paidOrders, lastPaidByEmail } = require('./_paid');
const { isTeam } = require('./_people');

const DAY = 86400000;
const GAP = 10 * DAY;
const CAP = { review: 15, second: 10, winback: 3, enquiry: 10 };
const LOOKBACK = 400 * DAY;

const NOTICE_NEEDED = new Set([
  'GB', 'IE', 'DE', 'FR', 'IT', 'ES', 'NL', 'BE', 'AT', 'SE', 'DK', 'FI', 'PT', 'PL', 'CZ', 'GR', 'HU', 'RO', 'BG',
  'HR', 'SK', 'SI', 'LT', 'LV', 'EE', 'LU', 'MT', 'CY', 'NO', 'IS', 'LI', 'CH', 'CA', 'AU', '',
]);

/** When this order's review request falls due. */
function reviewDue(o) {
  const est = /^\d{4}-\d{2}-\d{2}$/.test(o.estimatedDelivery) ? Date.parse(o.estimatedDelivery + 'T12:00:00Z') : 0;
  if (o.shipped && est) return Math.max(est, o.createdAt) + 4 * DAY;
  if (o.shipped && o.shippedAt) return o.shippedAt + 14 * DAY;
  return o.createdAt + (o.kind === 'art' || o.kind === 'mixed' ? 30 : 21) * DAY;
}

const mayMarket = (o) => !o.optedOut && (o.sawNotice || !NOTICE_NEEDED.has(o.country));

/**
 * The one email this customer is due, or null.
 * `orders` are theirs, newest first; `state` is what they have been sent.
 */
function dueEmail(orders, state, now) {
  const s = state || {};
  if (s.lastAt && now - s.lastAt < GAP) return null;
  const good = orders.filter((o) => !o.refunded);
  if (!good.length || orders[0].refunded || orders[0].optedOut) return null;
  const latest = good[0];
  const age = now - latest.createdAt;

  const asked = new Set(s.reviewed || []);
  const due = reviewDue(latest);
  if (!asked.has(latest.id) && now >= due && now <= due + 14 * DAY && !(s.reviewAt && now - s.reviewAt < 60 * DAY)) {
    return { flow: 'review', order: latest };
  }
  if (!mayMarket(latest)) return null;
  if (age >= 45 * DAY && age <= 75 * DAY && s.secondFor !== latest.id) return { flow: 'second', order: latest };
  if (age >= 120 * DAY && age <= 365 * DAY && s.winbackFor !== latest.id) return { flow: 'winback', order: latest };
  return null;
}

function stamp(state, { flow, order }, now) {
  const s = { ...(state || {}), lastAt: now };
  if (flow === 'review') { s.reviewed = [...(s.reviewed || []), order.id].slice(-20); s.reviewAt = now; }
  if (flow === 'second') s.secondFor = order.id;
  if (flow === 'winback') s.winbackFor = order.id;
  if (flow === 'enquiry') s.enquiryAt = now;
  return s;
}

const WANTS = /\b(commission(s|ed|ing)?|bespoke|custom|portrait|personali[sz](e|ed|ing|ation)|framed|framing|wall art|artwork|painting|my (horse|pony|mare|gelding|stallion|dog))\b/i;
const NOT_A_BUYER = /\b(tracking|refund|return(s|ed)?|cancel|cancelled|broken|damaged|faulty|cracked|wrong|missing|late|arrived|complaint|where is|not received|press|interview|journalist|wholesale|stockist|collab\w*|sponsor\w*|influencer|affiliate|seo|backlinks?|guest post|agency|invoice|marketing|partnership opportunit\w*)\b/i;

/** A form message from someone thinking about a piece made for them. */
function isCommissionEnquiry(e) {
  if (!e || !e.email) return false;
  if (e.order) return false; // about an existing order
  const text = `${e.subject || ''} ${e.message || ''}`;
  if (NOT_A_BUYER.test(text)) return false;
  return e.type === 'commission' || (e.type === 'contact' && WANTS.test(text));
}

async function runCustomers({ stripe, now = Date.now() }) {
  const out = { customers: 0, sent: { review: 0, second: 0, winback: 0, enquiry: 0 }, skipped: 0, failed: 0 };
  const orders = await paidOrders(stripe, now - LOOKBACK);
  const states = await store.listCustomerStates();
  const paid = lastPaidByEmail(orders);
  const queue = [];

  const byEmail = new Map();
  for (const o of orders) {
    if (!o.email) continue;
    if (!byEmail.has(o.email)) byEmail.set(o.email, []);
    byEmail.get(o.email).push(o);
  }
  out.customers = byEmail.size;
  for (const [email, list] of byEmail) {
    if (list.some(isTeam)) continue;
    const due = dueEmail(list, states.get(email), now);
    if (due) queue.push({ email, name: due.order.name, ...due });
  }

  const asked = new Set(queue.map((q) => q.email));
  for (const e of await store.listSubmissions()) {
    const email = String(e.email || '').trim().toLowerCase();
    const age = now - Number(e.ts || 0);
    if (age < 4 * DAY || age > 10 * DAY || asked.has(email) || !isCommissionEnquiry(e) || isTeam(e)) continue;
    asked.add(email);
    const s = states.get(email) || {};
    if (s.enquiryAt && now - s.enquiryAt < 90 * DAY) continue;
    if (s.lastAt && now - s.lastAt < GAP) continue;
    if ((paid.get(email) || 0) >= Number(e.ts)) continue;
    queue.push({ email, name: e.name, flow: 'enquiry', order: { id: String(e.id || e.ts), kind: 'art' } });
  }

  for (const item of queue) {
    if (out.sent[item.flow] >= CAP[item.flow]) { out.skipped++; continue; }
    if (await store.isUnsubscribed(item.email)) { out.skipped++; continue; }
    const key = `vv:cust-mail:${item.flow}:${item.order.id}`;
    if (!(await store.claim(key, String(now), 400 * 24 * 3600))) { out.skipped++; continue; }
    try {
      await sendCustomerFlowEmail({ to: item.email, name: item.name, flow: item.flow, kind: item.order.kind, seed: item.order.id });
    } catch (e) {
      await store.release(key).catch(() => {});
      out.failed++;
      console.error(`cron-customers: ${item.flow} failed for ${item.order.id}:`, e && e.message);
      continue;
    }
    out.sent[item.flow]++;
    await store.putCustomerState(item.email, stamp(states.get(item.email), item, now));
  }
  return out;
}

module.exports = async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || (req.headers.authorization || '') !== `Bearer ${secret}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    const result = await runCustomers({ stripe: new Stripe(process.env.STRIPE_SECRET_KEY) });
    console.log('cron-customers:', JSON.stringify(result));
    return res.status(200).json({ ok: true, ...result });
  } catch (err) {
    console.error('cron-customers error:', err && err.message);
    return res.status(500).json({ error: 'cron failed' });
  }
};
Object.assign(module.exports, { runCustomers, dueEmail, reviewDue, isCommissionEnquiry });
