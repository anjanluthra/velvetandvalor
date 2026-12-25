/**
 * POST /api/save-contact
 *
 * Called by the checkout page once the customer has typed their email, so an
 * unfinished checkout can be reopened from a reminder email. The on-domain
 * checkout has no Stripe Checkout Session, so without this nothing records
 * who left before paying.
 *
 * Body: { payment_intent_id, email, opt_out, token?, cart }
 *   opt_out true → nothing is saved, any earlier copy is deleted, and the
 *   choice is stamped on the payment so later order follow-ups respect it.
 *
 * Only an open payment made by this site in the last two days is accepted.
 * The product names shown in the email come from Stripe metadata, stripped of
 * anything that could form a link, so this can't be used to mail out spam.
 */
const crypto = require('crypto');
const Stripe = require('stripe');
const store = require('../admin/_store');
const { bump, clientIp } = require('../_antispam');

const OPEN = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action']);
const MAX_PI_AGE_S = 48 * 3600;
const MAX_CART_CHARS = 20000;
const IP_LIMIT = 40;       // saves per IP per hour
const NEW_PER_EMAIL = 5;   // new saved bags per address per day
const EMAIL_RE = /^[^\s@<>"',;:\\]+@[^\s@<>"',;:\\]+\.[^\s@<>"',;:\\]{2,}$/;
const TOKEN_RE = /^[a-f0-9]{32}$/;

/** Plain words only: no dots, slashes or colons, so mail apps can't linkify it. */
function safeText(v, max = 60) {
  return String(v || '')
    .replace(/[^\p{L}\p{N} '’&()+×-]/gu, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}

const COLLECTION_NAMES = {
  'noble-steed': 'Noble Steed',
  'riders-motto': 'The Rider’s Motto',
  cowgirl: 'The Cowgirl Collection',
  commission: 'Private Commission',
  partnership: 'The Art of Partnership',
};

/** Readable lines for the email, from the payment's own metadata. */
function itemLines(md) {
  if (md.order_type === 'custom_portrait') {
    return [['Custom Horse Portrait', safeText(md.case_colour, 30), safeText(md.model, 30)].filter(Boolean).join(' · ')];
  }
  if (md.items_json) {
    try {
      const rows = JSON.parse(md.items_json);
      if (Array.isArray(rows) && rows.length) {
        return rows.slice(0, 10).map((r) => {
          const qty = Number(r.q) > 1 ? ` × ${Number(r.q)}` : '';
          return [COLLECTION_NAMES[r.c] || 'Velvet & Valor', safeText(r.d, 40), safeText(r.m, 30)].filter(Boolean).join(' · ') + qty;
        });
      }
    } catch (e) { /* clipped JSON: fall through to the first item */ }
  }
  const one = [COLLECTION_NAMES[md.collection_id] || 'Velvet & Valor', safeText(md.design, 40), safeText(md.model, 30)];
  return [one.filter(Boolean).join(' · ')];
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  res.setHeader('Cache-Control', 'no-store');

  const b = req.body || {};
  const piId = b.payment_intent_id;
  const email = String(b.email || '').trim().toLowerCase();
  const optOut = b.opt_out === true;
  const oldToken = TOKEN_RE.test(String(b.token || '')) ? b.token : '';

  if (typeof piId !== 'string' || !/^pi_[A-Za-z0-9]+$/.test(piId)) return res.status(400).json({ error: 'Invalid payment' });
  if (email.length > 200 || !EMAIL_RE.test(email)) return res.status(400).json({ error: 'Invalid email' });
  if ((await bump(`vv:rl:save:${clientIp(req)}`, 3600)) > IP_LIMIT) return res.status(429).json({ error: 'Too many requests' });

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  try {
    const pi = await stripe.paymentIntents.retrieve(piId);
    const md = pi.metadata || {};
    if (!OPEN.has(pi.status) || !md.order_type || Date.now() / 1000 - pi.created > MAX_PI_AGE_S) {
      return res.status(409).json({ error: 'This checkout can no longer be changed.' });
    }

    // The choice travels with the order, so follow-ups after a purchase obey it.
    const wanted = { email_notice: 'yes', email_opt_out: optOut ? 'yes' : 'no' };
    if (md.email_notice !== wanted.email_notice || md.email_opt_out !== wanted.email_opt_out) {
      await stripe.paymentIntents.update(piId, { metadata: wanted });
    }

    if (optOut) {
      if (oldToken) await store.deleteCart(oldToken);
      return res.status(200).json({ ok: true, saved: false });
    }

    const cart = b.cart;
    if (!cart || typeof cart !== 'object' || Array.isArray(cart)) return res.status(400).json({ error: 'Your bag is empty' });
    if (JSON.stringify(cart).length > MAX_CART_CHARS) return res.status(413).json({ error: 'Bag too large' });

    const before = oldToken ? await store.getCart(oldToken) : null;
    if (!before && (await bump(`vv:rl:cart:${email}`, 24 * 3600)) > NEW_PER_EMAIL) {
      return res.status(200).json({ ok: true, saved: false });
    }
    const now = Date.now();
    const same = before && before.email === email;
    const token = before ? oldToken : crypto.randomBytes(16).toString('hex');
    await store.putCart({
      token,
      email,
      name: md.order_type === 'custom_portrait' ? safeText(md.customer_name, 60) : '',
      piId,
      cart,
      items: itemLines(md),
      createdAt: same ? before.createdAt : now,
      updatedAt: now,
      // A corrected address starts again; the same one keeps its place.
      stage: same ? (before.stage || '') : '',
      remindedAt: same ? (before.remindedAt || 0) : 0,
    });
    return res.status(200).json({ ok: true, saved: true, token });
  } catch (err) {
    console.error('save-contact error:', err && err.message);
    return res.status(500).json({ error: 'Could not save your bag.' });
  }
};

module.exports.itemLines = itemLines;
module.exports.safeText = safeText;
