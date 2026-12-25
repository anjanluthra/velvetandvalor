/**
 * POST /api/update-shipping
 *
 * Re-prices an open checkout when the customer's shipping country changes.
 * Commission prints cost different amounts to ship to the UK, Europe, the
 * USA, the UAE and the rest of the world, so the embedded checkout calls
 * this as soon as the Address Element reports a country, then refreshes the
 * Payment Element (elements.fetchUpdates) so wallets show the new total.
 *
 * The amount is always recomputed server-side from the bag (same quoteBag
 * as create-payment-intent); the browser never sends a price. Only an
 * unpaid PaymentIntent from this site's bag checkout can be updated.
 */
const Stripe = require('stripe');
const { quoteBag, bagResponse } = require('./_create-payment-intent');

const UPDATABLE = new Set(['requires_payment_method', 'requires_confirmation']);

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const { payment_intent_id, items, promo_code, ship_to } = req.body || {};
  if (typeof payment_intent_id !== 'string' || !/^pi_[A-Za-z0-9_]+$/.test(payment_intent_id)) {
    return res.status(400).json({ error: 'Invalid payment' });
  }
  if (!Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: 'Your bag is empty' });
  }

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  try {
    const pi = await stripe.paymentIntents.retrieve(payment_intent_id);
    const md = pi.metadata || {};
    if (!UPDATABLE.has(pi.status) || !md.items_json) {
      return res.status(409).json({ error: 'This checkout can no longer be changed. Please refresh the page.' });
    }

    let quote;
    try {
      quote = await quoteBag(stripe, items, promo_code, ship_to);
    } catch (e) {
      if (e && e._client) return res.status(400).json({ error: e._client });
      throw e;
    }

    // Metadata updates merge, so blank any key the new bag no longer sets
    // (e.g. a commission removed from the bag) instead of leaving it stale.
    const metadata = Object.assign({}, quote.bagMetadata);
    // The customer's "how did you hear about us" answer and email choice are
    // not part of the bag, so keep them rather than blanking them.
    const KEEP = new Set(['heard_about_us', 'heard_about_us_other', 'email_notice', 'email_opt_out']);
    Object.keys(md).forEach((k) => { if (!(k in metadata) && !KEEP.has(k)) metadata[k] = ''; });

    await stripe.paymentIntents.update(payment_intent_id, {
      amount: quote.bagFinalTotal,
      description: quote.description,
      metadata,
    });

    return res.status(200).json(Object.assign({ payment_intent_id }, bagResponse(quote, promo_code)));
  } catch (err) {
    console.error('update-shipping error:', err && err.message);
    return res.status(500).json({ error: 'Could not update shipping. Please refresh and try again.' });
  }
};
