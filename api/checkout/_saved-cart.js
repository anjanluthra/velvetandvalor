/**
 * GET /api/saved-cart?token=<32 hex>
 *
 * Gives the checkout page back the bag behind a reminder email's link. The
 * token is random and only ever sent to the address the bag was saved under.
 * Prices are never taken from the saved bag: the page makes a new payment and
 * the server prices it again.
 */
const Stripe = require('stripe');
const store = require('../admin/_store');
const { bump, clientIp } = require('../_antispam');

const KEEP_MS = 30 * 86400000;

module.exports = async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  res.setHeader('Cache-Control', 'no-store');
  const token = String((req.query && req.query.token) || '');
  if (!/^[a-f0-9]{32}$/.test(token)) return res.status(400).json({ error: 'Invalid link' });
  if ((await bump(`vv:rl:resume:${clientIp(req)}`, 3600)) > 60) return res.status(429).json({ error: 'Too many requests' });

  try {
    const rec = await store.getCart(token);
    if (!rec || Date.now() - rec.createdAt > KEEP_MS) return res.status(404).json({ error: 'expired' });
    try {
      const pi = await new Stripe(process.env.STRIPE_SECRET_KEY).paymentIntents.retrieve(rec.piId);
      if (pi.status === 'succeeded' || pi.status === 'processing') return res.status(410).json({ error: 'paid' });
    } catch (e) {
      console.warn('saved-cart: payment lookup failed:', e && e.message);
    }
    return res.status(200).json({ cart: rec.cart, email: rec.email });
  } catch (err) {
    console.error('saved-cart error:', err && err.message);
    return res.status(500).json({ error: 'Could not open your bag.' });
  }
};
