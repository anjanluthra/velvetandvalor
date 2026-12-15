/**
 * POST /api/create-payment-intent
 *
 * Creates a Stripe PaymentIntent for the embedded checkout flow.
 * Returns a client_secret the browser uses to mount the Payment
 * Element — payment then happens ON velvet-valor.com (no redirect
 * to checkout.stripe.com), which fixes the Instagram in-app browser
 * problem and eliminates the "switch to Safari" friction entirely.
 *
 * Accepts the same product/add-on payload shape as the old
 * create-checkout endpoints so the client-side wiring is identical
 * (collection, design, model, unit_amount_cents, and custom-portrait
 * add-ons: initials, quote, furry-friend photo).
 */
const Stripe = require('stripe');
// Shared with the hosted checkout so the two flows can never disagree on price.
const {
  COLLECTIONS, SHIPPING_CENTS, CUSTOM_PORTRAIT_CENTS,
  COMMISSION_ID, COMMISSION_SIZES, MAX_COMMISSIONS_PER_ORDER,
  shippingFor, shipZone, cleanPhotoUrl, FRAME_FINISHES, COMMISSION_FURRY_CENTS,
  resolveCollection, clean, clampQty,
  PARTNERSHIP_ID, PARTNERSHIP_PIECES, PARTNERSHIP_SIZES, PARTNERSHIP_PRESENTATIONS,
  ART_COLOUR_MAX, MAX_ART_LINES_PER_ORDER,
} = require('./_prices');

/**
 * Resolve a promo code against the merchant's Stripe dashboard.
 * Stripe is the source of truth — whatever Kate creates in the dashboard
 * (any code, expiry, usage limits) just works without a code deploy.
 *
 * Lookup is case-sensitive on Stripe's side, so we try the raw string
 * first, then its UPPERCASE variant (Stripe codes are conventionally
 * all-caps). Returns null if nothing matches, is expired, or has hit
 * its max redemptions.
 */
async function resolvePromoViaStripe(stripe, raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, 50);
  if (!trimmed) return null;

  const upper = trimmed.toUpperCase();
  const candidates = upper === trimmed ? [trimmed] : [trimmed, upper];

  for (const code of candidates) {
    try {
      const list = await stripe.promotionCodes.list({ code, active: true, limit: 1 });
      const pc = list.data && list.data[0];
      if (!pc) continue;
      const coupon = pc.coupon;
      if (!coupon || !coupon.valid) continue;

      // Promotion-code level expiry (Stripe lets both the code and the coupon expire).
      if (pc.expires_at && pc.expires_at * 1000 < Date.now()) continue;
      // Promotion-code level redemption cap.
      if (pc.max_redemptions && pc.times_redeemed >= pc.max_redemptions) continue;
      // Coupon-level redemption cap (shared across all promotion codes using this coupon).
      if (coupon.max_redemptions && coupon.times_redeemed >= coupon.max_redemptions) continue;
      // Coupon-level expiry.
      if (coupon.redeem_by && coupon.redeem_by * 1000 < Date.now()) continue;

      return {
        code: pc.code,
        promotion_code_id: pc.id,
        type: coupon.percent_off != null ? 'percent' : 'amount',
        value: coupon.percent_off != null ? coupon.percent_off : (coupon.amount_off || 0),
        coupon_id: coupon.id,
        coupon_currency: coupon.currency || null,
      };
    } catch (err) {
      // Soft-fail: never let a Stripe hiccup break checkout — just treat as "no code".
      console.error('[promo] Stripe lookup failed for', code, '—', err && err.message);
    }
  }
  return null;
}

/**
 * Given a subtotal in cents and a promo-code definition, return
 *   { discountCents, newSubtotal } where discountCents is always 0..subtotal.
 * `null` promo returns a zero discount.
 */
function applyPromo(subtotalCents, promo) {
  if (!promo || subtotalCents <= 0) return { discountCents: 0, newSubtotal: subtotalCents };
  let discount = 0;
  if (promo.type === 'percent') {
    discount = Math.round((subtotalCents * promo.value) / 100);
  } else if (promo.type === 'amount') {
    // Stripe stores amount_off in the smallest currency unit (cents for USD).
    // Only honour amount-off coupons priced in the merchant's base currency
    // (USD here) — a USD cart shouldn't accept a GBP coupon by number.
    if (!promo.coupon_currency || promo.coupon_currency === 'usd') {
      discount = Math.round(promo.value);
    }
  }
  // Never discount below zero; never discount shipping (handled by caller).
  if (discount > subtotalCents) discount = subtotalCents;
  if (discount < 0) discount = 0;
  return { discountCents: discount, newSubtotal: subtotalCents - discount };
}

/**
 * Price a multi-item bag from the trusted server-side table.
 * The client sends only collectionId/design/model/finish/qty — never a price.
 * Shipping is flat per order, not per item, matching the hosted flow.
 * Throws a _client-tagged error for an unknown collection so the caller 400s.
 */
function priceItems(items, shipTo) {
  if (items.length > 20) {
    throw Object.assign(new Error('too_many'), { _client: 'Too many items' });
  }
  const commissionCount = items.filter((it) => it && it.collectionId === COMMISSION_ID).length;
  if (commissionCount > MAX_COMMISSIONS_PER_ORDER) {
    throw Object.assign(new Error('too_many_commissions'), {
      _client: 'Please order up to ' + MAX_COMMISSIONS_PER_ORDER + ' commissions at a time.',
    });
  }
  if (items.filter((it) => it && it.collectionId === PARTNERSHIP_ID).length > MAX_ART_LINES_PER_ORDER) {
    throw Object.assign(new Error('too_many_art'), {
      _client: 'Please order up to ' + MAX_ART_LINES_PER_ORDER + ' different Art of Partnership prints at a time.',
    });
  }
  const lines = items.map((it) => {
    if (it && it.collectionId === COMMISSION_ID) return priceCommission(it);
    if (it && it.collectionId === PARTNERSHIP_ID) return priceArt(it);
    if (!it || !it.collectionId || !COLLECTIONS[it.collectionId]) {
      throw Object.assign(new Error('bad_collection'), { _client: 'Invalid item in cart' });
    }
    const col = resolveCollection(it.collectionId);
    const qty = clampQty(it.qty);
    return {
      collectionId: col.id,
      collection: col.name,
      design: clean(it.design, 60) || 'Case',
      model: clean(it.model, 40) || 'iPhone',
      finish: clean(it.finish, 20) || 'Glossy',
      image: clean(it.image, 500),
      qty,
      unit_amount_cents: col.cents,
      amount_cents: col.cents * qty,
    };
  });
  const subtotal = lines.reduce((sum, l) => sum + l.amount_cents, 0);
  const zone = shipZone(shipTo);
  const shipping = shippingFor(lines, zone);
  return { lines, subtotal, shipping, zone, total: subtotal + shipping };
}

/**
 * A private commission print. Priced from the sizeId alone; always qty 1
 * (each print is one of one). Requires an uploaded photograph.
 */
function priceCommission(it) {
  const size = COMMISSION_SIZES[it.sizeId];
  if (!size) {
    throw Object.assign(new Error('bad_size'), { _client: 'Please choose a size.' });
  }
  const photoUrl = cleanPhotoUrl(it.photoUrl);
  const frame = FRAME_FINISHES.find((f) => f === String(it.frame || '').trim()) || '';
  if (!photoUrl) {
    throw Object.assign(new Error('no_photo'), { _client: 'A photograph of your horse is required for a commission.' });
  }
  // Furry friend add-on: charged online at a fixed price, and only with a
  // photo of the pet (the artist needs it to compose the piece).
  const furry = !!it.furry;
  const furryPhotoUrl = furry ? cleanPhotoUrl(it.furryPhotoUrl) : '';
  if (furry && !furryPhotoUrl) {
    throw Object.assign(new Error('no_furry_photo'), { _client: 'Please upload a photo of your furry friend, or untick the furry friend option.' });
  }
  const cents = size.cents + (furry ? COMMISSION_FURRY_CENTS : 0);
  return {
    collectionId: COMMISSION_ID,
    collection: 'Private Commission',
    design: furry ? 'Abstract horse portrait + furry friend' : 'Abstract horse portrait',
    model: size.label,
    finish: 'Fine art paper',
    image: photoUrl,
    qty: 1,
    unit_amount_cents: cents,
    amount_cents: cents,
    commission: {
      sizeId: it.sizeId,
      size: size.label + ' (' + size.inches + ')',
      photoUrl,
      palette: clean(it.palette, 120) || "Artist's choice",
      framed: !!frame,
      frame: frame
        ? frame + ' (QUOTE NEEDED: frame + private courier)'
        : 'None (unframed, rolled in a tube)',
      furryPhotoUrl,
      furry,
      notes: clean(String(it.notes || '').replace(/[\r\n\t]+/g, ' '), 450),
      // Name set across the artwork, if the customer asked for one.
      horseName: clean(String(it.horseName || '').replace(/[^\p{L}\p{N} '’.&-]/gu, '').replace(/\s+/g, ' ').trim(), 16),
      // Lettering colour for the name, e.g. "Cobalt #0025CC" or "Artist's choice".
      nameColour: clean(String(it.nameColour || '').replace(/[^\p{L}\p{N} '’#-]/gu, ''), 40),
    },
  };
}

/**
 * An Art of Partnership print: the original, or personalised with the
 * customer's horse colouring. Priced from the sizeId alone.
 */
function priceArt(it) {
  const piece = PARTNERSHIP_PIECES[it.pieceId];
  if (!piece) throw Object.assign(new Error('bad_piece'), { _client: 'Please choose an artwork.' });
  const size = PARTNERSHIP_SIZES[it.sizeId];
  if (!size) throw Object.assign(new Error('bad_size'), { _client: 'Please choose a size.' });
  const pres = PARTNERSHIP_PRESENTATIONS[it.presentation] || PARTNERSHIP_PRESENTATIONS.rolled;
  const personalised = !!it.personalised;
  const colour = (v) => clean(String(v || '').replace(/[\r\n\t|]+/g, ' ').replace(/\s+/g, ' ').trim(), ART_COLOUR_MAX);
  const coat = personalised ? colour(it.coat) : '';
  const mane = personalised ? colour(it.mane) : '';
  const riderHair = personalised ? colour(it.riderHair) : '';
  if (personalised && !coat) {
    throw Object.assign(new Error('no_coat'), { _client: "Please enter your horse's colour." });
  }
  if (personalised && !mane) {
    throw Object.assign(new Error('no_mane'), { _client: "Please enter your horse's mane and tail colour." });
  }
  if (personalised && !riderHair) {
    throw Object.assign(new Error('no_rider_hair'), { _client: "Please enter the rider's hair colour." });
  }
  const qty = clampQty(it.qty);
  return {
    collectionId: PARTNERSHIP_ID,
    collection: 'The Art of Partnership',
    design: piece + (personalised ? ' (personalised)' : ''),
    model: size.label,
    finish: pres.label,
    image: clean(it.image, 500),
    qty,
    unit_amount_cents: size.cents,
    amount_cents: size.cents * qty,
    art: {
      piece,
      size: size.label + ' (' + size.inches + ')',
      shipSize: size.ship,
      quoted: pres.quoted,
      presentation: pres.label + (pres.quoted ? ' (QUOTE NEEDED: framing + courier)' : ''),
      colouring: personalised
        ? 'Personalised. Horse: ' + coat + '. Mane & tail: ' + mane + '. Rider hair: ' + riderHair
        : 'Original colouring',
      photoUrl: personalised ? cleanPhotoUrl(it.photoUrl) : '',
      notes: personalised ? clean(String(it.notes || '').replace(/[\r\n\t|]+/g, ' '), 200) : '',
    },
  };
}

/**
 * Stripe metadata for Art of Partnership lines: one summary key per line
 * (plus the reference photo when given), to stay inside Stripe's 50 keys.
 */
function artMetadata(lines) {
  const md = {};
  lines.filter((l) => l.art).forEach((l, n) => {
    const a = l.art;
    const k = 'art_' + (n + 1);
    md[k] = clean([a.piece, a.size, a.presentation, a.colouring, a.notes ? 'Notes: ' + a.notes : '', 'Qty ' + l.qty]
      .filter(Boolean).join(' | '), 500);
    if (a.photoUrl) md[k + '_photo'] = a.photoUrl;
  });
  return md;
}

/**
 * Stripe metadata for the commission lines in a bag: one set of keys per
 * print (Stripe allows 50 keys, 500 chars each), so the order can be
 * fulfilled straight from the Dashboard, admin, or the Zapier alert.
 */
function commissionMetadata(lines) {
  const md = {};
  lines.filter((l) => l.commission).forEach((l, n) => {
    const c = l.commission;
    const k = 'commission_' + (n + 1) + '_';
    md[k + 'size'] = c.size;
    md[k + 'photo'] = c.photoUrl;
    md[k + 'palette'] = c.palette;
    md[k + 'frame'] = c.frame;
    if (c.furry) md[k + 'furry_friend'] = c.furryPhotoUrl;
    if (c.horseName) md[k + 'name_on_art'] = c.horseName;
    if (c.horseName) md[k + 'name_colour'] = c.nameColour || "Artist's choice";
    if (c.notes) md[k + 'notes'] = c.notes;
  });
  return md;
}

/**
 * Price a bag, apply any promo code and build the PaymentIntent fields.
 * Shared by create-payment-intent and update-shipping so the two can never
 * disagree. `shipTo` is an ISO country (from the address) or a zone id
 * (from the shipping calculator); it only affects print shipping.
 */
async function quoteBag(stripe, items, promo_code, shipTo) {
  const priced = priceItems(items, shipTo);
  const totalQty = priced.lines.reduce((sum, l) => sum + l.qty, 0);
  const first = priced.lines[0];
  const description = priced.lines.length === 1
    ? `${first.collection} — ${first.design} (${first.model}) ${first.finish}`.trim()
    : `${totalQty} items — ${[...new Set(priced.lines.map((l) => l.collection))].join(', ')}`;

  // Promo code → discount on the subtotal (never shipping). Final charged
  // amount = (subtotal - discount) + shipping. Codes resolve against the
  // merchant's Stripe dashboard so adding a code in Stripe needs no deploy.
  const bagPromo = await resolvePromoViaStripe(stripe, promo_code);
  const { discountCents: bagDiscount } = applyPromo(priced.subtotal, bagPromo);
  const bagFinalTotal = priced.subtotal - bagDiscount + priced.shipping;
  const hasCommission = priced.lines.some((l) => l.collectionId === COMMISSION_ID);
  const hasArt = priced.lines.some((l) => l.collectionId === PARTNERSHIP_ID);

  const bagMetadata = {
    order_type: hasCommission ? 'commission' : (hasArt ? 'art_print' : 'standard'),
    // Keep the webhook welcome-email contract: name from the first line.
    collection_id: first.collectionId,
    collection: first.collection,
    design: first.design,
    model: first.model,
    finish: first.finish,
    image_url: first.image,
    item_count: String(totalQty),
    collections: clean([...new Set(priced.lines.map((l) => l.collection))].join(', '), 200),
    items_json: clean(JSON.stringify(priced.lines.map((l) => ({
      c: l.collectionId, d: clean(l.design, 30), m: clean(l.model, 24), q: l.qty,
    }))), 480),
    shipping_cents: String(priced.shipping),
    ...(hasCommission || hasArt ? { ship_zone: priced.zone } : {}),
    ...commissionMetadata(priced.lines),
    ...artMetadata(priced.lines),
    ...(bagPromo ? {
      promo_code: bagPromo.code,
      promo_discount_cents: String(bagDiscount),
      stripe_promotion_code: bagPromo.promotion_code_id || '',
      stripe_coupon: bagPromo.coupon_id || '',
    } : {}),
  };
  return { priced, description, bagMetadata, bagFinalTotal, bagPromo, bagDiscount, first, hasCommission, hasArt };
}

/** The JSON the checkout page renders for a priced bag. */
function bagResponse(quote, promo_code) {
  const { priced, description, bagFinalTotal, bagPromo, bagDiscount, first, hasCommission, hasArt } = quote;
  return {
    amount: bagFinalTotal,
    subtotal: priced.subtotal,
    shipping: priced.shipping,
    ship_zone: hasCommission || hasArt ? priced.zone : null,
    discount_cents: bagDiscount,
    promo_code: bagPromo ? bagPromo.code : null,
    promo_applied: !!bagPromo,
    // When a code was sent but didn't resolve, let the UI tell the customer.
    promo_rejected: promo_code && !bagPromo ? true : false,
    currency: 'usd',
    description,
    // Display fields only; the commission details stay server-side.
    items: priced.lines.map(({ commission, art, ...rest }) => rest),
    image: first.image || '',
  };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

  const {
    // Multi-item bag (from the cart). When present it wins over the
    // single-item fields below.
    items,

    // Where the prints ship: ISO country, or a calculator zone id.
    ship_to,

    // Promo code typed in the summary. Validated server-side against
    // PROMO_CODES (invalid codes are silently ignored — the client UI
    // reports the status).
    promo_code,

    // Cart shape
    collection = 'Noble Steed',
    collectionId = 'noble-steed',
    design = '',
    model = 'iPhone 17',
    finish = 'Glossy',
    unit_amount_cents,
    image = '',

    // Custom-portrait extras
    is_custom = false,
    name = '',
    email = '',
    horse_name = '',
    case_colour = '',
    iphone_model = '',
    photo_url_1 = '',
    photo_url_2 = '',
    notes = '',
    add_initials = false,
    initials = '',
    add_quote = false,
    custom_quote = '',
    add_furry_friend = false,
    furry_friend_photo_url = '',
  } = req.body || {};

  // ── Multi-item bag path ───────────────────────────────────
  // The cart posts items[]; every price is resolved server-side. Returns the
  // same response shape as the single-item path, plus `items` so the checkout
  // page can render one summary row per line.
  if (Array.isArray(items) && items.length > 0) {
    let quote;
    try {
      quote = await quoteBag(stripe, items, promo_code, ship_to);
    } catch (e) {
      if (e && e._client) return res.status(400).json({ error: e._client });
      console.error('PaymentIntent bag pricing failed:', e && e.message);
      return res.status(400).json({ error: 'Invalid request' });
    }
    const { priced, description, bagMetadata, bagFinalTotal } = quote;

    try {
      const pi = await stripe.paymentIntents.create({
        amount: bagFinalTotal,
        currency: 'usd',
        description,
        metadata: bagMetadata,
        // Card only — deliberately NOT automatic_payment_methods, which pulls in
        // Link and lets it hijack the form with an email/OTP step before the
        // customer can reach the card fields. Apple Pay and Google Pay still
        // appear: they are card wallets and ride on the `card` type.
        payment_method_types: ['card'],
        ...(email ? { receipt_email: email } : {}),
        // NB: do not send `shipping` here. stripe-node serialises null as an
        // empty value (`shipping=`), and Stripe rejects empty strings for
        // non-unsettable params on create — which failed every PaymentIntent.
        // The Address Element attaches shipping at confirm time instead.
      });

      return res.status(200).json(Object.assign({
        client_secret: pi.client_secret,
        payment_intent_id: pi.id,
      }, bagResponse(quote, promo_code)));
    } catch (err) {
      console.error('PaymentIntent (bag) error:', err && err.message);
      return res.status(500).json({ error: 'Failed to create payment', detail: err && err.message });
    }
  }

  // Resolve base unit price from the server-side table. Custom portraits are
  // always $73; catalogue cases are priced by collectionId. A client-sent
  // unit_amount_cents is ignored, so a tampered Buy Now link can't set its
  // own price.
  let baseUnitCents;
  if (is_custom) {
    baseUnitCents = CUSTOM_PORTRAIT_CENTS;
  } else {
    baseUnitCents = resolveCollection(collectionId, collection).cents;
  }

  // Custom-portrait add-on validation (mirror the old endpoint)
  const cleanInitials = (initials || '').toString().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  const wantsInitials = is_custom && !!add_initials && cleanInitials.length > 0;

  const cleanQuote = (custom_quote || '').toString().replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48);
  const wantsQuote = is_custom && !!add_quote && cleanQuote.length > 0;

  const cleanFurryUrl = (furry_friend_photo_url || '').toString().slice(0, 500);
  const wantsFurry = is_custom && !!add_furry_friend && /^https?:\/\//.test(cleanFurryUrl);

  // Subtotal (everything except shipping) → apply promo → add shipping.
  let subtotalCents = baseUnitCents;
  if (wantsInitials) subtotalCents += 600;
  if (wantsQuote) subtotalCents += 600;
  if (wantsFurry) subtotalCents += 3200;

  const singlePromo = await resolvePromoViaStripe(stripe, promo_code);
  const { discountCents: singleDiscount } = applyPromo(subtotalCents, singlePromo);
  let totalCents = subtotalCents - singleDiscount + SHIPPING_CENTS;

  // Enforce validation for the custom-portrait server-required fields
  if (is_custom && !photo_url_1) {
    return res.status(400).json({ error: 'A photo of your horse is required.' });
  }
  if (is_custom && !email) {
    return res.status(400).json({ error: 'Email is required.' });
  }

  // Build a readable description for the Stripe Dashboard + receipt
  const addOnSuffix = [
    wantsInitials ? ` + Initials "${cleanInitials}"` : '',
    wantsQuote ? ` + Quote "${cleanQuote}"` : '',
    wantsFurry ? ` + Furry Friend Portrait` : '',
  ].join('');
  const description = is_custom
    ? `Custom Horse Portrait — ${case_colour || 'Nude'} ${finish}, ${iphone_model || model}${addOnSuffix}`
    : `${collection} — ${design}${model ? ` (${model})` : ''} ${finish}`.trim();

  // Metadata visible in the Stripe Dashboard for order fulfilment
  const metadata = {
    order_type: is_custom ? 'custom_portrait' : 'standard',
    collection_id: (collectionId || '').slice(0, 40),
    collection: (collection || '').slice(0, 60),
    design: (design || '').slice(0, 60),
    model: (iphone_model || model || '').slice(0, 60),
    finish: (finish || '').slice(0, 20),
    image_url: (image || '').slice(0, 500),
    ...(is_custom ? {
      customer_name: (name || '').slice(0, 100),
      horse_name: (horse_name || '').slice(0, 100),
      case_colour: (case_colour || '').slice(0, 60),
      photo_url_1: photo_url_1.slice(0, 500),
      photo_url_2: (photo_url_2 || '').slice(0, 500),
      notes: (notes || '').slice(0, 400),
      initials: wantsInitials ? cleanInitials : '',
      custom_quote: wantsQuote ? cleanQuote : '',
      furry_friend_photo_url: wantsFurry ? cleanFurryUrl : '',
      add_furry_friend: wantsFurry ? 'yes' : 'no',
    } : {}),
    ...(singlePromo ? {
      promo_code: singlePromo.code,
      promo_discount_cents: String(singleDiscount),
      stripe_promotion_code: singlePromo.promotion_code_id || '',
      stripe_coupon: singlePromo.coupon_id || '',
    } : {}),
  };

  try {
    const pi = await stripe.paymentIntents.create({
      amount: totalCents,
      currency: 'usd',
      description,
      metadata,
      // Card only — deliberately NOT automatic_payment_methods, which pulls in
      // Link and lets it hijack the form with an email/OTP step before the
      // customer can reach the card fields. Apple Pay and Google Pay still
      // appear: they are card wallets and ride on the `card` type.
      payment_method_types: ['card'],
      ...(email ? { receipt_email: email } : {}),
      // NB: do not send `shipping` here — see the note on the bag path above.
    });

    return res.status(200).json({
      client_secret: pi.client_secret,
      payment_intent_id: pi.id,
      amount: totalCents,
      subtotal: subtotalCents,
      shipping: SHIPPING_CENTS,
      discount_cents: singleDiscount,
      promo_code: singlePromo ? singlePromo.code : null,
      promo_applied: !!singlePromo,
      promo_rejected: promo_code && !singlePromo ? true : false,
      currency: 'usd',
      description,
      image: image || '',
    });
  } catch (err) {
    console.error('PaymentIntent error:', err && err.message, err);
    return res.status(500).json({
      error: 'Failed to create payment',
      detail: err && err.message,
    });
  }
};

module.exports.quoteBag = quoteBag;
module.exports.bagResponse = bagResponse;
