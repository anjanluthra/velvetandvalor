#!/usr/bin/env node
/**
 * Makes smaller WebP copies of the site's large photos in images/opt/, so
 * pages can serve a size that fits the screen (via srcset) instead of the
 * full-size original. Originals are never changed.
 *
 *   images/opt/<name>-600.webp   product cards, thumbnails
 *   images/opt/<name>-900.webp   cards on large/retina screens
 *   images/opt/<name>-full.webp  full size at web compression (hero images)
 *
 * Skips copies that already exist and are newer than their original.
 *   node scripts/make-image-variants.js
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const IMG = path.join(__dirname, '..', 'images');
const OUT = path.join(IMG, 'opt');

// Which photos get copies, and at which widths.
const RULES = [
  { test: /( product image.*|^riders-motto-.*|^custom-case-prompt|^quote-example)\.(jpe?g|png|webp)$/i, widths: [600, 900], full: true, fullQuality: 85 },
  { test: /^vogue-cover-.*\.(webp|jpe?g)$/i, widths: [600] },
  { test: /^cavalry-(detail|lifestyle)\.jpe?g$/i, widths: [600] },
  { test: /^private-commissions-hero\.webp$/i, widths: [640, 960], full: true },
  { test: /^kate-luthra\.jpe?g$/i, widths: [600] },
];
const SKIP = /^backup/i;

function slug(name) {
  return name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  let made = 0;
  for (const name of fs.readdirSync(IMG)) {
    const src = path.join(IMG, name);
    if (!fs.statSync(src).isFile() || SKIP.test(name)) continue;
    const rule = RULES.find((r) => r.test.test(name));
    if (!rule) continue;
    const meta = await sharp(src).metadata();
    if (rule.full) {
      const dest = path.join(OUT, `${slug(name)}-full.webp`);
      if (!fs.existsSync(dest) || fs.statSync(dest).mtimeMs < fs.statSync(src).mtimeMs) {
        await sharp(src).rotate().webp({ quality: rule.fullQuality || 80, effort: 6 }).toFile(dest);
        made++;
      }
    }
    for (const w of rule.widths) {
      if (meta.width <= w) continue;
      const dest = path.join(OUT, `${slug(name)}-${w}.webp`);
      if (fs.existsSync(dest) && fs.statSync(dest).mtimeMs >= fs.statSync(src).mtimeMs) continue;
      await sharp(src).rotate().resize({ width: w }).webp({ quality: 80, effort: 6 }).toFile(dest);
      made++;
    }
  }
  console.log(`[image-variants] wrote ${made} file(s) to images/opt/`);
}

main().catch((e) => { console.error(e); process.exit(1); });
