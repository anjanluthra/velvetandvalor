/**
 * Velvet & Valor — trusted server-side pricing.
 *
 * Single source of truth for what a case costs. Shared by BOTH checkout
 * flows (hosted Stripe Checkout via _create-checkout, and the on-domain
 * embedded Payment Element via _create-payment-intent) so the two can
 * never drift apart on price.
 *
 * NEVER trust a client-sent price for a catalogue collection — the client
 * sends a collectionId and the price is resolved here.
 *
 * Underscore-prefixed so Vercel does not deploy it as its own function.
 */

// Server-derived prices (cents).
const COLLECTIONS = {
  'noble-steed':  { name: 'Noble Steed',       cents: 4800 },
  'riders-motto': { name: "The Rider's Motto",  cents: 4000 },
  'cowgirl':      { name: 'The Cowgirl Collection', cents: 4800 },
};

// Flat worldwide shipping for phone cases, charged once per order (not per item).
const SHIPPING_CENTS = 549;

/**
 * Private commission prints (abstract horse artwork on fine art paper).
 * The client sends only a sizeId; the price is resolved here. Framing is
 * not sold online (quoted separately), so it never affects the price.
 */
const COMMISSION_ID = 'commission';
const COMMISSION_SIZES = {
  '60x90':   { label: '60 × 90 cm',   inches: '24 × 35"', cents: 26500 },
  '80x120':  { label: '80 × 120 cm',  inches: '31 × 47"', cents: 39500 },
  '100x150': { label: '100 × 150 cm', inches: '39 × 59"', cents: 54500 },
};
// Large prints ship rolled in a tube, tracked, separately from cases:
// charged per print, on top of case shipping when the bag has cases too.
const COMMISSION_SHIPPING_CENTS = 2500;
const MAX_COMMISSIONS_PER_ORDER = 3;

/**
 * Shipping for a priced bag: flat case shipping if it holds any case, plus
 * print shipping per commission.
 */
function shippingFor(lines) {
  const prints = lines.filter((l) => l.collectionId === COMMISSION_ID).length;
  const hasCases = lines.some((l) => l.collectionId !== COMMISSION_ID);
  return (hasCases ? SHIPPING_CENTS : 0) + prints * COMMISSION_SHIPPING_CENTS;
}

/** A photo URL we will accept for a commission: https, sane length. */
function cleanPhotoUrl(v) {
  const s = String(v == null ? '' : v).trim().slice(0, 500);
  return /^https:\/\/[^\s"'<>]+$/.test(s) ? s : '';
}

// Custom horse portraits are priced separately from the catalogue.
const CUSTOM_PORTRAIT_CENTS = 7300;

/**
 * Resolve a collection to its trusted name + price. Prefer a stable slug
 * (collectionId); fall back to legacy free-text `collection` so existing
 * single-item Buy Now keeps working until all clients send collectionId.
 */
function resolveCollection(collectionId, legacyName) {
  if (collectionId && COLLECTIONS[collectionId]) {
    return { id: collectionId, ...COLLECTIONS[collectionId] };
  }
  if (typeof legacyName === 'string' && /rider/i.test(legacyName)) {
    return { id: 'riders-motto', ...COLLECTIONS['riders-motto'] };
  }
  return { id: 'noble-steed', ...COLLECTIONS['noble-steed'] };
}

/** Strip control characters; cap length. Display use only. */
function clean(v, max) {
  return String(v == null ? '' : v)
    .replace(/[\x00-\x1F\x7F]/g, '')
    .trim()
    .slice(0, max || 80);
}

function clampQty(q) {
  const n = Math.floor(Number(q));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, 10);
}

module.exports = {
  COLLECTIONS,
  SHIPPING_CENTS,
  COMMISSION_ID,
  COMMISSION_SIZES,
  COMMISSION_SHIPPING_CENTS,
  MAX_COMMISSIONS_PER_ORDER,
  shippingFor,
  cleanPhotoUrl,
  CUSTOM_PORTRAIT_CENTS,
  resolveCollection,
  clean,
  clampQty,
};
