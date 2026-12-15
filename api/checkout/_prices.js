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
  '100x150': { label: '100 × 150 cm', inches: '39 × 59"', cents: 89500 },
};
// Print shipping, by destination zone and size (USD cents). Prints ship
// rolled in a tube, tracked, from the UK. Royal Mail tubes max out at 90 cm,
// so the 100 x 150 print (rolled along its 100 cm side) goes by courier and
// costs more. Rough guide rates; framed pieces are quoted separately.
// Keep in sync with SHIPPING_RATES in js/private-commissions.js.
const COMMISSION_SHIPPING = {
  uk:     { '60x90': 1200, '80x120': 1500, '100x150': 2500 },
  europe: { '60x90': 2500, '80x120': 3000, '100x150': 5500 },
  usa:    { '60x90': 3500, '80x120': 4000, '100x150': 7500 },
  uae:    { '60x90': 4000, '80x120': 4500, '100x150': 8000 },
  world:  { '60x90': 4500, '80x120': 5000, '100x150': 9000 },
};
const SHIP_ZONE_LABELS = {
  uk: 'United Kingdom', europe: 'Europe', usa: 'United States', uae: 'United Arab Emirates', world: 'Rest of world',
};
const EUROPE = new Set([
  'IE', 'DE', 'FR', 'IT', 'ES', 'NL', 'BE', 'AT', 'CH', 'SE', 'NO', 'DK', 'FI', 'PT', 'PL',
  'CZ', 'GR', 'HU', 'RO', 'BG', 'HR', 'SK', 'SI', 'LT', 'LV', 'EE', 'LU', 'MT', 'CY', 'IS', 'LI', 'MC',
]);
/** Shipping zone for an ISO country code, or for a zone id the page sent. */
function shipZone(countryOrZone) {
  const v = String(countryOrZone || '').trim();
  if (COMMISSION_SHIPPING[v.toLowerCase()]) return v.toLowerCase();
  const c = v.toUpperCase();
  if (c === 'GB' || c === 'UK' || c === 'GG' || c === 'JE' || c === 'IM') return 'uk';
  if (c === 'US') return 'usa';
  if (c === 'AE') return 'uae';
  if (EUROPE.has(c)) return 'europe';
  return c.length === 2 ? 'world' : 'uk';
}
function commissionShippingCents(sizeId, zone) {
  const table = COMMISSION_SHIPPING[zone] || COMMISSION_SHIPPING.world;
  return table[sizeId] || table['100x150'];
}
const MAX_COMMISSIONS_PER_ORDER = 3;

// Add-on: a dog or cat composed alongside the horse.
const COMMISSION_FURRY_CENTS = 6500;

// Frame finishes offered for the done-for-you framing service (quoted separately).
const FRAME_FINISHES = ['Black & Gold', 'Ivory'];

/**
 * The Art of Partnership: two signature prints (The Grand Prix, The Centre
 * Line), sold as the original or with the customer's own horse colouring.
 * The client sends pieceId/sizeId/presentation; the price is resolved here.
 * Classic frame and acrylic are quoted separately (like commission framing),
 * so they never change the online price.
 * Keep in sync with js/art-of-partnership.js.
 */
const PARTNERSHIP_ID = 'partnership';
const PARTNERSHIP_PIECES = {
  'grand-prix':  'The Grand Prix',
  'centre-line': 'The Centre Line',
};
// `ship` = which commission tube rate the rolled print ships at.
const PARTNERSHIP_SIZES = {
  '50x70':  { label: '50 × 70 cm',  inches: '20 × 28"', cents: 12500, ship: '60x90' },
  '60x90':  { label: '60 × 90 cm',  inches: '24 × 35"', cents: 16500, ship: '60x90' },
  '80x120': { label: '80 × 120 cm', inches: '31 × 47"', cents: 22500, ship: '80x120' },
};
const PARTNERSHIP_PRESENTATIONS = {
  rolled:        { label: 'The Signature Print (rolled)',               quoted: false },
  classic:       { label: 'The Classic Framed Edition',                 quoted: true },
  acrylic:       { label: 'The Contemporary Acrylic Edition',           quoted: true },
  'acrylic-lit': { label: 'The Contemporary Acrylic Edition, backlit', quoted: true },
};
const COAT_COLOURS = [
  'Bay', 'Dark bay', 'Chestnut', 'Liver chestnut', 'Black', 'Grey', 'Dapple grey',
  'Palomino', 'Buckskin', 'Dun', 'Roan', 'Skewbald', 'Piebald', 'Cremello',
];
const MANE_COLOURS = ['Black', 'Dark brown', 'Chestnut', 'Flaxen', 'Grey', 'White', 'Mixed'];
const MAX_ART_LINES_PER_ORDER = 4;

/**
 * Shipping for a priced bag: flat case shipping if it holds any case, plus
 * each commission's tube shipping to the destination zone, plus one tube for
 * all rolled Art of Partnership prints (charged at the largest one's rate).
 */
function shippingFor(lines, zone) {
  const z = shipZone(zone);
  const prints = lines.filter((l) => l.collectionId === COMMISSION_ID);
  const arts = lines.filter((l) => l.collectionId === PARTNERSHIP_ID && l.art && !l.art.quoted);
  const hasCases = lines.some((l) => l.collectionId !== COMMISSION_ID && l.collectionId !== PARTNERSHIP_ID);
  // A framed print travels by private courier, quoted separately with the
  // frame, so it adds no tube shipping here.
  const artTube = arts.length
    ? Math.max(...arts.map((l) => commissionShippingCents(l.art.shipSize, z)))
    : 0;
  return (hasCases ? SHIPPING_CENTS : 0)
    + artTube
    + prints.reduce((sum, l) => sum + (l.commission && l.commission.framed
      ? 0
      : commissionShippingCents(l.commission && l.commission.sizeId, z)), 0);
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
  COMMISSION_SHIPPING,
  SHIP_ZONE_LABELS,
  MAX_COMMISSIONS_PER_ORDER,
  COMMISSION_FURRY_CENTS,
  FRAME_FINISHES,
  PARTNERSHIP_ID,
  PARTNERSHIP_PIECES,
  PARTNERSHIP_SIZES,
  PARTNERSHIP_PRESENTATIONS,
  COAT_COLOURS,
  MANE_COLOURS,
  MAX_ART_LINES_PER_ORDER,
  shipZone,
  commissionShippingCents,
  shippingFor,
  cleanPhotoUrl,
  CUSTOM_PORTRAIT_CENTS,
  resolveCollection,
  clean,
  clampQty,
};
