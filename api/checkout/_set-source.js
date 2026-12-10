/**
 * POST /api/set-source
 *
 * Saves the customer's answer to "How did you hear about us?" on their
 * open checkout, just before the payment is confirmed. The answer lands in
 * the PaymentIntent's metadata (heard_about_us, heard_about_us_other) so it
 * shows in Stripe, the order emails (Zapier) and the admin orders list.
 *
 * Only an unpaid PaymentIntent from this site's bag checkout can be changed,
 * and only these two keys are written; amounts are never touched here.
 */
const Stripe = require('stripe');

const SOURCES = ['Word of mouth', 'Instagram', 'Blog', 'Other'];
const UPDATABLE = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action']);

function cleanOther(v) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const { payment_intent_id, heard_about_us, heard_about_us_other } = req.body || {};
  if (typeof payment_intent_id !== 'string' || !/^pi_[A-Za-z0-9_]+$/.test(payment_intent_id)) {
    return res.status(400).json({ error: 'Invalid payment' });
  }
  if (!SOURCES.includes(heard_about_us)) {
    return res.status(400).json({ error: 'Please tell us how you heard about Velvet & Valor.' });
  }
  const other = heard_about_us === 'Other' ? cleanOther(heard_about_us_other) : '';

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  try {
    const pi = await stripe.paymentIntents.retrieve(payment_intent_id);
    if (!UPDATABLE.has(pi.status) || !(pi.metadata && pi.metadata.order_type)) {
      return res.status(409).json({ error: 'This checkout can no longer be changed. Please refresh the page.' });
    }
    await stripe.paymentIntents.update(payment_intent_id, {
      metadata: { heard_about_us, heard_about_us_other: other },
    });
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error('set-source error:', err && err.message);
    return res.status(500).json({ error: 'Could not save your answer.' });
  }
};

module.exports.SOURCES = SOURCES;
