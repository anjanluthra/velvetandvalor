const Stripe = require('stripe');

/** Commission prints store one key set per print: commission_1_size, _photo, ... */
function commissionKeys(md) {
  return [1, 2, 3].map((n) => 'commission_' + n + '_').filter((k) => md[k + 'size']);
}
/** Art of Partnership prints store one summary key per line: art_1, art_1_photo, ... */
function artKeys(md) {
  return [1, 2, 3, 4].map((n) => 'art_' + n).filter((k) => md[k]);
}
function commissionPhotos(md) {
  const out = [];
  commissionKeys(md).forEach((k) => {
    if (md[k + 'photo']) out.push(md[k + 'photo']);
    if (/^https:/.test(md[k + 'furry_friend'] || '')) out.push(md[k + 'furry_friend']);
  });
  artKeys(md).forEach((k) => { if (/^https:/.test(md[k + '_photo'] || '')) out.push(md[k + '_photo']); });
  return out;
}
/** Commission and print orders both carry made-to-order details. */
function isMadeToOrder(md) { return md.order_type === 'commission' || md.order_type === 'art_print'; }
// "How did you hear about us?" — PaymentIntent metadata (on-site checkout)
// or the Stripe-hosted checkout's dropdown custom field.
const SOURCE_LABELS = { wordofmouth: 'Word of mouth', instagram: 'Instagram', blog: 'Blog', other: 'Other' };
function heardAbout(md, session) {
  if (md && md.heard_about_us) {
    return md.heard_about_us + (md.heard_about_us_other ? ' (' + md.heard_about_us_other + ')' : '');
  }
  const f = session && Array.isArray(session.custom_fields)
    ? session.custom_fields.find((x) => x.key === 'heardaboutus') : null;
  const v = f && f.dropdown && f.dropdown.value;
  return v ? (SOURCE_LABELS[v] || v) : '';
}

function commissionNotes(md) {
  return commissionKeys(md).map((k, i) => [
    'Artwork ' + (i + 1) + ': ' + md[k + 'size'],
    'Palette: ' + (md[k + 'palette'] || "Artist's choice"),
    'Frame: ' + (md[k + 'frame'] || 'None'),
    md[k + 'furry_friend'] ? 'Furry friend: yes' : '',
    md[k + 'name_on_art'] ? 'Name on art: ' + md[k + 'name_on_art'] + (md[k + 'name_colour'] ? ' (colour: ' + md[k + 'name_colour'] + ')' : '') : '',
    md[k + 'notes'] ? 'Notes: ' + md[k + 'notes'] : '',
  ].filter(Boolean).join(' | ')).concat(
    artKeys(md).map((k) => 'Art of Partnership: ' + md[k])
  ).join('\n');
}
const { requireUser } = require('./_auth');

/**
 * Returns all paid orders + revenue summary, read live from Stripe.
 * Nothing is persisted on our side — Stripe is the source of truth.
 *
 * Reads BOTH order shapes:
 *   - Checkout Sessions  (cs_...) — the hosted checkout.stripe.com flow
 *   - PaymentIntents     (pi_...) — the on-domain embedded checkout, which
 *     never creates a Session. PaymentIntents belonging to a Session are
 *     skipped so an order is never listed twice.
 * Financial figures (summary + per-order amounts) are withheld from staff.
 */
module.exports = async (req, res) => {
  const me = await requireUser(req, res);
  if (!me) return;
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

  try {
    const orders = [];
    // PaymentIntents reachable via a Checkout Session — skipped in the
    // PaymentIntent pass below so hosted orders aren't counted twice.
    const sessionPaymentIntents = new Set();
    let starting_after;
    let pages = 0;
    const MAX_PAGES = 20; // safety cap (~2000 orders)

    do {
      const params = {
        limit: 100,
        expand: ['data.payment_intent.latest_charge'],
      };
      if (starting_after) params.starting_after = starting_after;

      const page = await stripe.checkout.sessions.list(params);

      for (const s of page.data) {
        const piRef = typeof s.payment_intent === 'string'
          ? s.payment_intent
          : (s.payment_intent && s.payment_intent.id);
        if (piRef) sessionPaymentIntents.add(piRef);

        if (s.payment_status !== 'paid') continue; // only real, captured orders

        const pi = s.payment_intent && typeof s.payment_intent === 'object' ? s.payment_intent : null;
        const charge = pi && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
        const refunded = charge ? charge.amount_refunded || 0 : 0;

        const cust = s.customer_details || {};
        const ship =
          (s.collected_information && s.collected_information.shipping_details) ||
          s.shipping_details ||
          s.shipping ||
          {};
        const shipAddr = ship.address || {};
        const md = s.metadata || {};
        const isCustom = md.order_type === 'custom_portrait' || isMadeToOrder(md);

        orders.push({
          id: s.id,
          created: s.created,
          amount: s.amount_total || 0,
          currency: (s.currency || 'usd').toUpperCase(),
          refunded,
          paymentStatus: s.payment_status,
          isCustom,
          heardAbout: heardAbout(md, s),
          product: {
            // Custom and standard checkouts store product fields under different keys.
            design: md.order_type === 'custom_portrait' ? (md.case_colour || '') : (md.design || ''),
            model: md.order_type === 'custom_portrait' ? (md.iphone_model || '') : (md.model || ''),
            finish: md.finish || '',
            sku: md.sku || '',
          },
          custom: isCustom
            ? {
                horseName: md.horse_name || '',
                initials: md.initials || '',
                notes: isMadeToOrder(md) ? commissionNotes(md) : (md.notes || ''),
                photos: isMadeToOrder(md)
                  ? commissionPhotos(md)
                  : [md.photo_url_1, md.photo_url_2].filter(Boolean),
              }
            : null,
          customer: {
            name: cust.name || ship.name || '',
            email: cust.email || '',
            phone: cust.phone || '',
          },
          shipping: {
            name: ship.name || cust.name || '',
            line1: shipAddr.line1 || '',
            line2: shipAddr.line2 || '',
            city: shipAddr.city || '',
            state: shipAddr.state || '',
            postal: shipAddr.postal_code || '',
            country: shipAddr.country || '',
          },
          fulfillment: {
            status: md.fulfillment_status || 'unfulfilled',
            shippedAt: md.shipped_at ? Number(md.shipped_at) : null,
            tracking: md.tracking || '',
          },
        });
      }

      starting_after = page.has_more ? page.data[page.data.length - 1].id : null;
      pages++;
    } while (starting_after && pages < MAX_PAGES);

    // ── Embedded checkout orders (PaymentIntents) ──────────────
    let pi_starting_after;
    let piPages = 0;
    do {
      const params = { limit: 100, expand: ['data.latest_charge'] };
      if (pi_starting_after) params.starting_after = pi_starting_after;

      const page = await stripe.paymentIntents.list(params);

      for (const pi of page.data) {
        if (pi.status !== 'succeeded') continue;      // only captured payments
        if (sessionPaymentIntents.has(pi.id)) continue; // already listed as a Session

        const charge = pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
        const billing = (charge && charge.billing_details) || {};
        const ship = pi.shipping || (charge && charge.shipping) || {};
        const shipAddr = ship.address || {};
        const md = pi.metadata || {};
        const isCustom = md.order_type === 'custom_portrait' || isMadeToOrder(md);

        orders.push({
          id: pi.id,
          created: pi.created,
          amount: pi.amount || 0,
          currency: (pi.currency || 'usd').toUpperCase(),
          refunded: charge ? charge.amount_refunded || 0 : 0,
          paymentStatus: 'paid',
          isCustom,
          heardAbout: heardAbout(md, null),
          product: {
            design: md.order_type === 'custom_portrait' ? (md.case_colour || '') : (md.design || ''),
            model: md.order_type === 'custom_portrait' ? (md.iphone_model || '') : (md.model || ''),
            finish: md.finish || '',
            sku: md.sku || '',
          },
          custom: isCustom
            ? {
                horseName: md.horse_name || '',
                initials: md.initials || '',
                notes: isMadeToOrder(md) ? commissionNotes(md) : (md.notes || ''),
                photos: isMadeToOrder(md)
                  ? commissionPhotos(md)
                  : [md.photo_url_1, md.photo_url_2].filter(Boolean),
              }
            : null,
          customer: {
            name: ship.name || billing.name || md.customer_name || '',
            email: pi.receipt_email || billing.email || '',
            phone: billing.phone || '',
          },
          shipping: {
            name: ship.name || billing.name || '',
            line1: shipAddr.line1 || '',
            line2: shipAddr.line2 || '',
            city: shipAddr.city || '',
            state: shipAddr.state || '',
            postal: shipAddr.postal_code || '',
            country: shipAddr.country || '',
          },
          fulfillment: {
            status: md.fulfillment_status || 'unfulfilled',
            shippedAt: md.shipped_at ? Number(md.shipped_at) : null,
            tracking: md.tracking || '',
          },
        });
      }

      pi_starting_after = page.has_more ? page.data[page.data.length - 1].id : null;
      piPages++;
    } while (pi_starting_after && piPages < MAX_PAGES);

    // Both passes are newest-first individually; the merged list needs re-sorting.
    orders.sort((a, b) => b.created - a.created);

    const gross = orders.reduce((sum, o) => sum + o.amount, 0);
    const refunds = orders.reduce((sum, o) => sum + o.refunded, 0);
    const unfulfilledCount = orders.filter((o) => o.fulfillment.status !== 'shipped').length;

    const canSeeMoney = me.role === 'owner' || me.role === 'manager';

    if (!canSeeMoney) {
      // Staff: strip all financial data before it leaves the server.
      orders.forEach((o) => {
        o.amount = null;
        o.refunded = 0;
      });
    }

    const summary = canSeeMoney
      ? {
          currency: orders[0] ? orders[0].currency : 'USD',
          gross,
          refunds,
          net: gross - refunds,
          orderCount: orders.length,
          unfulfilledCount,
        }
      : { orderCount: orders.length, unfulfilledCount };

    return res.status(200).json({ summary, orders, role: me.role, canSeeMoney });
  } catch (err) {
    console.error('Admin orders error:', err.message);
    return res.status(500).json({ error: 'Failed to load orders' });
  }
};
