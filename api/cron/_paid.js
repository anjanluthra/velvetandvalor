/**
 * Paid orders, from both checkout flows, in one shape.
 *
 * The on-domain checkout pays through a PaymentIntent and never creates a
 * Checkout Session; the older hosted checkout creates both. Every job that
 * must not email someone who has already bought reads orders from here, so no
 * flow can miss one of the two kinds.
 *
 * Throws if Stripe can't be read: callers must send nothing in that case.
 */
const lc = (v) => String(v || '').trim().toLowerCase();

const ART = new Set(['commission', 'partnership']);

/** 'art' | 'custom' | 'case' | 'mixed', from order metadata. */
function orderKind(md) {
  const m = md || {};
  let ids = [];
  if (m.items_json) {
    try { ids = JSON.parse(m.items_json).map((r) => r && r.c).filter(Boolean); } catch (e) { /* clipped JSON */ }
  }
  if (ids.length) {
    const art = ids.filter((id) => ART.has(id)).length;
    if (art === ids.length) return 'art';
    if (art) return 'mixed';
  }
  if (m.order_type === 'commission' || m.order_type === 'art_print') return 'art';
  if (m.order_type === 'custom_portrait' || m.product_type === 'custom_portrait') return 'custom';
  return 'case';
}

function toOrder({ id, created, email, name, country, amount, refunded, md }) {
  return {
    id,
    createdAt: created * 1000,
    email: lc(email),
    name: String(name || ''),
    country: String(country || '').toUpperCase(),
    amount: amount || 0,
    refunded: !!refunded,
    kind: orderKind(md),
    shipped: md.fulfillment_status === 'shipped',
    shippedAt: Number(md.shipped_at) || 0,
    estimatedDelivery: md.estimated_delivery || '',
    optedOut: md.email_opt_out === 'yes',
    sawNotice: md.email_notice === 'yes',
  };
}

const chargeOf = (pi) => (pi && pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null);

/** Any money back at all: don't follow up on that order. */
const wasRefunded = (charge) => !!(charge && (charge.refunded || charge.amount_refunded > 0 || charge.disputed));

/** Every paid order created since `sinceMs`, newest first. */
async function paidOrders(stripe, sinceMs) {
  const created = { gte: Math.floor(sinceMs / 1000) };
  const orders = [];
  const inSession = new Set();

  for await (const s of stripe.checkout.sessions.list({
    status: 'complete', created, limit: 100, expand: ['data.payment_intent.latest_charge'],
  })) {
    const pi = s.payment_intent;
    const piId = pi && typeof pi === 'object' ? pi.id : pi;
    if (piId) inSession.add(piId);
    if (s.payment_status !== 'paid') continue;
    const d = s.customer_details || {};
    const ship = (s.shipping_details || (s.collected_information && s.collected_information.shipping_details) || {});
    orders.push(toOrder({
      id: s.id,
      created: s.created,
      email: d.email || s.customer_email,
      name: ship.name || d.name,
      country: (ship.address && ship.address.country) || (d.address && d.address.country),
      amount: s.amount_total,
      refunded: wasRefunded(chargeOf(typeof pi === 'object' ? pi : null)),
      md: s.metadata || {},
    }));
  }

  for await (const pi of stripe.paymentIntents.list({ created, limit: 100, expand: ['data.latest_charge'] })) {
    if (pi.status !== 'succeeded' || inSession.has(pi.id)) continue;
    const charge = chargeOf(pi);
    const bill = (charge && charge.billing_details) || {};
    const ship = pi.shipping || (charge && charge.shipping) || {};
    const md = pi.metadata || {};
    orders.push(toOrder({
      id: pi.id,
      created: (charge && charge.created) || pi.created,
      email: pi.receipt_email || bill.email,
      name: ship.name || bill.name || md.customer_name,
      country: (ship.address && ship.address.country) || (bill.address && bill.address.country),
      amount: pi.amount,
      refunded: wasRefunded(charge),
      md,
    }));
  }

  return orders.sort((a, b) => b.createdAt - a.createdAt);
}

/** Map of email → time of their latest payment. */
function lastPaidByEmail(orders) {
  const map = new Map();
  for (const o of orders) {
    if (o.email && (map.get(o.email) || 0) < o.createdAt) map.set(o.email, o.createdAt);
  }
  return map;
}

module.exports = { paidOrders, lastPaidByEmail, orderKind };
