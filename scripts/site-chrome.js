#!/usr/bin/env node
/**
 * Applies the shared site chrome to every public HTML page, so pages written
 * by hand and pages written by the generators (build-collections, build-models,
 * build-hub, build-gifts, build-blog) always match:
 *
 *   - Top menu: iPhone Cases, Art Commissions, Our Story (desktop + mobile).
 *     The dropdowns themselves are added by js/main.js.
 *   - Footer "Shop" column lists Art Prints, Private Commissions and Gifts.
 *   - Head: self-hosted font preloads (no Google Fonts round trip) and
 *     non-critical scripts deferred so they don't hold up the first paint.
 *
 * Safe to run any number of times. Run after the generators (build-all.js does).
 *   node scripts/site-chrome.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'admin', 'carousel', 'brand', 'api']);

const GP = '/art-of-partnership?piece=grand-prix#aop-order';
const CL = '/art-of-partnership?piece=centre-line#aop-order';

function htmlFiles(dir, rel = '') {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const abs = path.join(dir, name);
    const r = rel ? rel + '/' + name : name;
    if (fs.statSync(abs).isDirectory()) {
      if (!SKIP_DIRS.has(name)) out.push(...htmlFiles(abs, r));
    } else if (name.endsWith('.html')) out.push(r);
  }
  return out;
}

function sectionOf(rel) {
  const base = rel.split('/')[0].replace(/\.html$/, '');
  if (rel.startsWith('collections/') || ['custom', 'product', 'riders-motto', 'cowgirl'].includes(base)) return 'cases';
  if (['private-commissions', 'art-of-partnership'].includes(base)) return 'art';
  if (base === 'our-story') return 'story';
  return '';
}

function storyHref(block) {
  const m = block.match(/href="([^"]*)"\s*class="nav(?:-mobile)?-link"[^>]*>Our Story</);
  return m ? m[1] : '/our-story';
}

function desktopMenu(html, sec) {
  return html.replace(/<ul class="nav-links"[^>]*>[\s\S]*?<\/ul>/, (block) => {
    const ind = (block.match(/\n([ \t]*)<li>/) || [, '        '])[1];
    const closeInd = (block.match(/\n([ \t]*)<\/ul>/) || [, '      '])[1];
    const open = block.match(/<ul class="nav-links"[^>]*>/)[0];
    const items = [
      ['/collections/iphone-cases', 'iPhone Cases', 'cases'],
      ['/private-commissions', 'Art Commissions', 'art'],
      [storyHref(block), 'Our Story', 'story'],
    ];
    const lis = items.map(([h, t, k]) => `\n${ind}<li><a href="${h}" class="nav-link"${k === sec ? ' aria-current="page"' : ''}>${t}</a></li>`).join('');
    return open + lis + '\n' + closeInd + '</ul>';
  });
}

function mobileMenu(html) {
  return html.replace(/<div class="nav-mobile-menu"[^>]*>[\s\S]*?<\/div>/, (block) => {
    const re = /[ \t]*<a href="[^"]*" class="nav-mobile-(?:link|sublink)"[^>]*>[^<]*<\/a>\n/g;
    const links = [...block.matchAll(re)];
    if (!links.length) return block;
    const ind = links[0][0].match(/^[ \t]*/)[0];
    const rows = [
      ['/collections/iphone-cases', 'nav-mobile-link', 'iPhone Cases'],
      ['/collections/noble-steed', 'nav-mobile-sublink', 'Noble Steed Collection'],
      ['/custom', 'nav-mobile-sublink', 'Custom iPhone Artwork'],
      ['/private-commissions', 'nav-mobile-link', 'Art Commissions'],
      ['/private-commissions', 'nav-mobile-sublink', 'Your Horse, Your Art: Abstract Commissions'],
      [GP, 'nav-mobile-sublink', 'The Grand Prix'],
      [CL, 'nav-mobile-sublink', 'The Centre Line'],
      [storyHref(block), 'nav-mobile-link', 'Our Story'],
    ];
    const fresh = rows.map(([h, c, t]) => `${ind}<a href="${h}" class="${c}">${t}</a>\n`).join('');
    const a = links[0].index;
    const last = links[links.length - 1];
    const b = last.index + last[0].length;
    const rest = block.slice(a, b).replace(re, '');
    return block.slice(0, a) + fresh + rest + block.slice(b);
  });
}

function footerShop(html) {
  return html.replace(/<p class="footer-col-title">Shop<\/p>\s*<ul class="footer-links">[\s\S]*?<\/ul>/, (block) => {
    const ind = (block.match(/\n([ \t]*)<li>/) || [, '            '])[1];
    let add = '';
    for (const [h, t] of [['/art-of-partnership', 'Art Prints'], ['/private-commissions', 'Private Commissions'], ['/gifts', 'Gifts']]) {
      if (!block.includes(`href="${h}" class="footer-link"`)) add += `${ind}<li><a href="${h}" class="footer-link">${t}</a></li>\n`;
    }
    return block.replace(/([ \t]*)<\/ul>$/, (m, sp) => add + sp + '</ul>');
  });
}

const PRELOAD = [
  '<link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin />',
  '<link rel="preload" href="/fonts/playfair-latin.woff2" as="font" type="font/woff2" crossorigin />',
];

function head(html) {
  let s = html;
  // Google Fonts are self-hosted now: drop the preconnects.
  s = s.replace(/[ \t]*<link rel="preconnect" href="https:\/\/fonts\.(?:googleapis|gstatic)\.com"[^>]*>\n/g, '');
  s = s.replace(/[ \t]*<!-- Preconnect to Google Fonts -->\n/g, '');
  // Preload the two fonts every page uses above the fold, just before the main stylesheet.
  if (!s.includes('/fonts/inter-latin.woff2')) {
    s = s.replace(/([ \t]*)(<link rel="stylesheet" href="\/?css\/style\.css[^"]*"[^>]*>)/, (m, sp, link) =>
      PRELOAD.map((l) => sp + l).join('\n') + '\n' + sp + link);
  }
  // Cookie banner + in-app-browser shim don't need to block the first paint.
  s = s.replace(/<script src="\/js\/consent\.js"><\/script>/g, '<script src="/js/consent.js" defer></script>');
  s = s.replace(/<script src="(\/js\/in-app-browser\.js[^"]*)"><\/script>/g, '<script src="$1" defer></script>');
  return s;
}

/* ── Responsive images ─────────────────────────────────────────────
   Points large photos at the smaller copies in images/opt/ (made by
   scripts/make-image-variants.js) with srcset, keeping the original as the
   largest choice. Only on pages whose scripts never swap image sources. */
const IMG_DIR = path.join(ROOT, 'images');
const OPT_DIR = path.join(IMG_DIR, 'opt');
const RESPONSIVE_PAGES = /^(index\.html|our-story\.html|private-commissions\.html|custom\.html|collections\/.*\.html|gifts\/.*\.html)$/;
// How wide each photo is drawn (CSS px), by file, when it isn't a product card.
const SIZES_BY_FILE = [
  [/^vogue-cover-/, '(max-width: 768px) 45vw, 260px'],
  [/^cavalry-/, '(max-width: 768px) 50vw, 200px'],
  [/^private-commissions-hero/, '(max-width: 900px) 92vw, 640px'],
  [/^kate-luthra/, '(max-width: 768px) 75vw, 340px'],
];
const CARD_SIZES = '(max-width: 768px) 50vw, 340px';

function optSlug(name) {
  return name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
const widthCache = new Map();
function originalWidth(file) {
  if (widthCache.has(file)) return widthCache.get(file);
  let w = 0;
  try {
    const buf = fs.readFileSync(path.join(IMG_DIR, file));
    w = imageWidth(buf);
  } catch (e) { w = 0; }
  widthCache.set(file, w);
  return w;
}
// Reads the pixel width from a PNG, JPEG or WebP header (no dependencies).
function imageWidth(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return b.readUInt32BE(16);                       // PNG
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const fmt = b.toString('ascii', 12, 16);
    if (fmt === 'VP8X') return 1 + b.readUIntLE(24, 3);
    if (fmt === 'VP8 ') return b.readUInt16LE(26) & 0x3fff;
    if (fmt === 'VP8L') return 1 + (((b[22] & 0x3f) << 8) | b[21]);
  }
  if (b[0] === 0xff && b[1] === 0xd8) {                                                   // JPEG
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return b.readUInt16BE(i + 7);
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return 0;
}

function responsiveImages(html, rel) {
  if (!RESPONSIVE_PAGES.test(rel)) return html;
  return html.replace(/<img\b[^>]*>/g, (tag) => {
    if (/\ssrcset=/.test(tag) || /\sid=/.test(tag) || /data-src=|data-no-srcset/.test(tag)) return tag;
    const m = tag.match(/\ssrc="\/?images\/([^"?]+)(\?[^"]*)?"/);
    if (!m) return tag;
    const file = decodeURIComponent(m[1]);
    if (file.includes('/')) return tag;
    const slug = optSlug(file);
    const variants = [600, 640, 900, 960]
      .filter((w) => fs.existsSync(path.join(OPT_DIR, `${slug}-${w}.webp`)))
      .map((w) => `/images/opt/${slug}-${w}.webp ${w}w`);
    if (!variants.length) return tag;
    const ow = originalWidth(file);
    if (!ow) return tag;
    // A full-size copy at web compression (images/opt/<slug>-full.webp) beats the original.
    const full = fs.existsSync(path.join(OPT_DIR, `${slug}-full.webp`));
    const orig = full ? `/images/opt/${slug}-full.webp` : '/images/' + m[1] + (m[2] || '');
    const isCard = /\sclass="(on)?"/.test(tag) || /\scf-image|collection-feature/.test(tag);
    const sizesRule = SIZES_BY_FILE.find(([re]) => re.test(file));
    const sizes = sizesRule ? sizesRule[1] : (isCard || / product image|^riders-motto-|^custom-case-prompt|^quote-example/.test(file) ? CARD_SIZES : null);
    if (!sizes) return tag;
    return tag.replace(/\ssrc="/, ` srcset="${variants.join(', ')}, ${orig} ${ow}w" sizes="${sizes}" src="`);
  });
}

function privateCommissionsHeader(html) {
  return html.replace(/<div class="nav-actions">[\s\S]*?<\/div>/, `<div class="nav-actions">
        <a href="/collections/iphone-cases" class="nav-link">iPhone Cases</a>
        <a href="/private-commissions" class="nav-link active" aria-current="page">Art Commissions</a>
        <a href="/our-story" class="nav-link">Our Story</a>
      </div>`);
}

let changed = 0;
for (const rel of htmlFiles(ROOT)) {
  const abs = path.join(ROOT, rel);
  const before = fs.readFileSync(abs, 'utf8');
  let s = before;
  s = desktopMenu(s, sectionOf(rel));
  s = mobileMenu(s);
  s = footerShop(s);
  s = head(s);
  s = responsiveImages(s, rel);
  if (rel === 'private-commissions.html') s = privateCommissionsHeader(s);
  if (s !== before) { fs.writeFileSync(abs, s); changed++; }
}
console.log(`[site-chrome] updated ${changed} page(s)`);
