/* ============================================================
   VELVET & VALOR — Private Commissions
   Palette picker, photo upload, add the artwork to the bag.
   Payment happens in the shared on-domain checkout; the server
   prices each artwork from its size, never from this page.
   ============================================================ */
'use strict';

(function () {
  /* ── Palette config ──────────────────────────────────────
     Colour stories, not single colours: each is the 3–4 tone background
     the artist paints, shown as a swatch of her own palette-knife texture
     recoloured (images/palettes/*.webp). One choice, or the artist's. */
  const PALETTES = [
    { id: 'artists-choice',   name: "Artist's choice",  tones: 'Matched to your horse', dots: [], icon: 'artists-choice-brush-mono.svg' },
    { id: 'heritage-crimson', name: 'Heritage crimson', tones: 'Ivory · crimson · ink navy · gold', dots: ['#f1ebe0', '#8c1c2e', '#24365a', '#c9a052'] },
    { id: 'midnight-plum',    name: 'Midnight plum',    tones: 'Pearl · navy · plum · blush', dots: ['#ece7e2', '#2c3f63', '#6a2c48', '#c99a9c'] },
    { id: 'rose-champagne',   name: 'Rose champagne',   tones: 'Champagne · blush · rose · bronze', dots: ['#f3e8dd', '#d9aea6', '#b8807d', '#b98a4c'] },
    { id: 'jewel-teal',       name: 'Jewel teal',       tones: 'Ivory · teal · emerald · gold', dots: ['#efe9dd', '#00706b', '#0f4a42', '#c9a052'] },
    { id: 'oxblood-noir',     name: 'Oxblood noir',     tones: 'Bone · oxblood · ink · gold', dots: ['#e9e3da', '#4c1424', '#1b1a1c', '#c9a052'] },
    { id: 'riviera-blue',     name: 'Riviera blue',     tones: 'Chalk · navy · cornflower · sky', dots: ['#f3f0ea', '#22375c', '#6f8fbf', '#a9bfd8'] },
    { id: 'country-estate',   name: 'Country estate',   tones: 'Cream · hunter · sage · brass', dots: ['#eee7d6', '#2f4a3a', '#93a58c', '#b08a48'] },
    { id: 'desert-sands',     name: 'Desert sands',     tones: 'Ivory · sand · terracotta · umber', dots: ['#f1e8d8', '#cdb38a', '#b46a45', '#6a4430'] },
    { id: 'lavender-mist',    name: 'Lavender mist',    tones: 'Pearl · lilac · dove · plum', dots: ['#efebee', '#a993bf', '#9a97a0', '#5b3150'] },
  ];

  const form        = document.getElementById('pcForm');
  if (!form) return;

  const photoInput  = document.getElementById('pc-photo');
  const photoLabel  = document.getElementById('pcUploadLabel');
  const photoPrev   = document.getElementById('pcUploadPreview');
  const photoPrevImg= document.getElementById('pcUploadImg');
  const photoRemove = document.getElementById('pcUploadRemove');
  const uploadStat  = document.getElementById('pcUploadStatus');
  const palette     = document.getElementById('pcPalette');
  const coloursInp  = document.getElementById('pc-colours');
  const notesInput  = document.getElementById('pc-notes');
  const submitBtn   = document.getElementById('pcSubmit');
  const errorEl     = document.getElementById('pcError');
  const successEl   = document.getElementById('pcSuccess');

  // Furry friend add-on
  const furryToggle = document.getElementById('pc-add-furry');
  const furryReveal = document.getElementById('pcFurryReveal');
  const furryInput  = document.getElementById('pc-furry-photo');
  const furryLabel  = document.getElementById('pcFurryLabel');
  const furryPrev   = document.getElementById('pcFurryPreview');
  const furryPrevImg= document.getElementById('pcFurryImg');
  const furryRemove = document.getElementById('pcFurryRemove');
  const furryStat   = document.getElementById('pcFurryStatus');
  let uploadedFurryUrl = null;

  /* ── Palette picker: one colour story (or the artist's choice) ── */
  const picked = []; // holds at most one palette name
  PALETTES.forEach((p) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pc-pal';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', 'false');
    btn.setAttribute('data-colour', p.name);

    const disc = document.createElement('span');
    disc.className = 'pc-pal-disc';
    const img = document.createElement('img');
    if (p.icon) disc.classList.add('pc-pal-disc--icon');
    img.src = p.icon ? '/images/palettes/' + p.icon : '/images/palettes/' + p.id + '.webp?v=2';
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.width = 180; img.height = 180;
    disc.appendChild(img);
    btn.appendChild(disc);

    const name = document.createElement('span');
    name.className = 'pc-pal-name';
    name.textContent = p.name;
    btn.appendChild(name);

    // The colour story as small paint dots; "Artist's choice" gets a line of text.
    const tones = document.createElement('span');
    tones.className = p.dots.length ? 'pc-pal-dots' : 'pc-pal-tones';
    tones.setAttribute('aria-hidden', 'true');
    if (p.dots.length) {
      p.dots.forEach((hex) => {
        const dot = document.createElement('i');
        dot.style.background = hex;
        tones.appendChild(dot);
      });
    } else {
      tones.textContent = p.tones;
    }
    btn.appendChild(tones);

    btn.setAttribute('aria-label', p.name + ': ' + p.tones);
    btn.addEventListener('click', () => {
      const already = picked[0] === p.name;
      picked.length = 0;
      if (!already) picked.push(p.name);
      hideError();
      renderPalette();
    });
    palette.appendChild(btn);
  });

  function renderPalette() {
    palette.querySelectorAll('.pc-pal').forEach((n) => {
      const on = picked[0] === n.getAttribute('data-colour');
      n.classList.toggle('is-selected', on);
      n.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    coloursInp.value = picked.join(', ');
  }

  /* ── Photo upload — streams the file to /api/upload-photo and
       stores the returned URL on the form state. Separate from
       the submit step so the enquiry POST stays small (just a URL). */
  let uploadedPhotoUrl = null;
  const MAX_MB = 25;

  /* Vercel functions accept at most 4.5 MB per request, and most phone
     photos are bigger. Re-encode large or HEIC images to a high-quality
     JPEG (3000px on the long side, plenty for the artist) before upload. */
  const UPLOAD_LIMIT = 4 * 1024 * 1024;
  function compressImage(file, maxSide, quality) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const w0 = img.naturalWidth || img.width;
          const h0 = img.naturalHeight || img.height;
          if (!w0 || !h0) { URL.revokeObjectURL(url); return resolve(null); }
          const scale = Math.min(1, maxSide / Math.max(w0, h0));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(w0 * scale);
          canvas.height = Math.round(h0 * scale);
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          canvas.toBlob((blob) => { URL.revokeObjectURL(url); resolve(blob || null); }, 'image/jpeg', quality);
        } catch (e) { URL.revokeObjectURL(url); resolve(null); }
      };
      // HEIC doesn't decode outside Safari: let the original through.
      img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }
  async function prepareUpload(file) {
    const isHeic = /heic|heif/i.test(file.type || '') || /\.hei[cf]$/i.test(file.name || '');
    if (file.size <= UPLOAD_LIMIT && !isHeic) return { body: file, type: file.type || 'image/jpeg' };
    let blob = await compressImage(file, 3000, 0.9);
    if (blob && blob.size > UPLOAD_LIMIT) blob = await compressImage(file, 2400, 0.85);
    if (blob && blob.size <= UPLOAD_LIMIT) return { body: blob, type: 'image/jpeg', jpg: true };
    if (file.size > UPLOAD_LIMIT) {
      throw new Error('That photograph is too large to upload. Please choose a smaller version (under 4 MB), or email it to info@velvet-valor.com.');
    }
    return { body: file, type: file.type || 'image/jpeg' };
  }
  async function uploadPhoto(file, prefix) {
    const prepared = await prepareUpload(file);
    let safeName = (file.name || 'horse.jpg').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
    if (prepared.jpg) safeName = safeName.replace(/\.[^.]+$/, '') + '.jpg';
    const res = await fetch('/api/upload-photo', {
      method: 'POST',
      headers: { 'Content-Type': prepared.type, 'x-filename': prefix + Date.now() + '-' + safeName },
      body: prepared.body,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) throw new Error(data.error || 'Upload failed. Please try again, or email info@velvet-valor.com.');
    return data.url;
  }

  photoInput.addEventListener('change', async () => {
    const file = photoInput.files && photoInput.files[0];
    if (!file) return;
    if (!/^image\//.test(file.type)) {
      setUploadStatus('Please choose an image file (JPEG, PNG, WEBP, HEIC).', 'err');
      photoInput.value = '';
      return;
    }
    if (file.size > MAX_MB * 1024 * 1024) {
      setUploadStatus(`That image is over ${MAX_MB} MB. Try a smaller version.`, 'err');
      photoInput.value = '';
      return;
    }
    // Local preview immediately (optimistic UX while the upload happens)
    try {
      const reader = new FileReader();
      reader.onload = (e) => {
        photoPrevImg.src = e.target.result;
        photoPrev.hidden = false;
      };
      reader.readAsDataURL(file);
    } catch (e) {}

    setUploadStatus('Uploading…', '');
    photoLabel.textContent = 'Uploading…';
    try {
      uploadedPhotoUrl = await uploadPhoto(file, 'commission-');
      setUploadStatus('✓ Photograph uploaded.', 'ok');
      photoLabel.textContent = 'Replace photograph';
    } catch (err) {
      console.error('[commissions] upload failed:', err);
      setUploadStatus(err.message || 'Upload failed. Please try again, or email info@velvet-valor.com.', 'err');
      photoLabel.textContent = 'Upload photograph';
      uploadedPhotoUrl = null;
    }
  });

  photoRemove.addEventListener('click', () => {
    uploadedPhotoUrl = null;
    photoInput.value = '';
    photoPrev.hidden = true;
    photoPrevImg.src = '';
    setUploadStatus('', '');
    photoLabel.textContent = 'Upload photograph';
  });

  function setUploadStatus(msg, kind) {
    uploadStat.textContent = msg || '';
    uploadStat.classList.toggle('is-ok',  kind === 'ok');
    uploadStat.classList.toggle('is-err', kind === 'err');
  }

  /* ── Furry friend toggle + upload ────────────────────────── */
  if (furryToggle && furryReveal) {
    furryToggle.addEventListener('change', () => {
      furryReveal.hidden = !furryToggle.checked;
      if (!furryToggle.checked) {
        // Toggling off clears any uploaded photo so a stale URL doesn't
        // end up in the enquiry email.
        uploadedFurryUrl = null;
        if (furryInput) furryInput.value = '';
        if (furryPrev) furryPrev.hidden = true;
        if (furryPrevImg) furryPrevImg.src = '';
        setFurryStatus('', '');
        if (furryLabel) furryLabel.textContent = 'Upload furry friend';
      }
    });
  }

  if (furryInput) {
    furryInput.addEventListener('change', async () => {
      const file = furryInput.files && furryInput.files[0];
      if (!file) return;
      if (!/^image\//.test(file.type)) {
        setFurryStatus('Please choose an image file (JPEG, PNG, WEBP, HEIC).', 'err');
        furryInput.value = '';
        return;
      }
      if (file.size > MAX_MB * 1024 * 1024) {
        setFurryStatus(`That image is over ${MAX_MB} MB. Try a smaller version.`, 'err');
        furryInput.value = '';
        return;
      }
      try {
        const reader = new FileReader();
        reader.onload = (e) => {
          furryPrevImg.src = e.target.result;
          furryPrev.hidden = false;
        };
        reader.readAsDataURL(file);
      } catch (e) {}

      setFurryStatus('Uploading…', '');
      furryLabel.textContent = 'Uploading…';
      try {
        uploadedFurryUrl = await uploadPhoto(file, 'commission-furry-');
        setFurryStatus('✓ Furry friend photograph uploaded.', 'ok');
        furryLabel.textContent = 'Replace furry friend';
      } catch (err) {
        console.error('[commissions] furry upload failed:', err);
        setFurryStatus(err.message || 'Upload failed. Please try again, or email info@velvet-valor.com.', 'err');
        furryLabel.textContent = 'Upload furry friend';
        uploadedFurryUrl = null;
      }
    });
  }

  if (furryRemove) {
    furryRemove.addEventListener('click', () => {
      uploadedFurryUrl = null;
      if (furryInput) furryInput.value = '';
      if (furryPrev) furryPrev.hidden = true;
      if (furryPrevImg) furryPrevImg.src = '';
      setFurryStatus('', '');
      if (furryLabel) furryLabel.textContent = 'Upload furry friend';
    });
  }

  function setFurryStatus(msg, kind) {
    if (!furryStat) return;
    furryStat.textContent = msg || '';
    furryStat.classList.toggle('is-ok',  kind === 'ok');
    furryStat.classList.toggle('is-err', kind === 'err');
  }

  /* ── Error helpers ──────────────────────────────────────── */
  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = false;
    errorEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function hideError() {
    errorEl.hidden = true;
    errorEl.textContent = '';
  }

  /* ── Size → button label with the price ─────────────────── */
  const sizeInputs = form.querySelectorAll('input[name="size"]');
  const submitLabel = submitBtn.querySelector('.pc-submit-label');
  function fmtUsd(cents) { return '$' + Math.round(cents / 100).toLocaleString('en-US'); }
  function selectedSize() {
    const el = form.querySelector('input[name="size"]:checked');
    return el ? { id: el.value, label: el.getAttribute('data-label'), cents: Number(el.getAttribute('data-cents')) } : null;
  }
  // Furry friend add-on price (USD cents). Keep in sync with
  // COMMISSION_FURRY_CENTS in api/checkout/_prices.js, which is what is charged.
  const FURRY_CENTS = 6500;
  function wantsFurryFriend() { return !!(furryToggle && furryToggle.checked); }
  /** Print price including the furry friend add-on, for display. */
  function artCents(sz) { return sz.cents + (wantsFurryFriend() ? FURRY_CENTS : 0); }
  function updateSubmitLabel() {
    const sz = selectedSize();
    submitLabel.textContent = sz ? 'Add to Bag — ' + fmtUsd(artCents(sz)) : 'Add to Bag';
  }
  if (furryToggle) furryToggle.addEventListener('change', () => { updateSubmitLabel(); renderShipping(); });

  /* ── Horse's name: set by the artist in her editorial serif ── */
  const nameToggle  = document.getElementById('pc-add-name');
  const nameReveal  = document.getElementById('pcNameReveal');
  const nameInput   = document.getElementById('pc-horse-name');
  function cleanName(v) { return String(v || '').replace(/[^\p{L}\p{N} '’.&-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16); }
  if (nameToggle && nameReveal) {
    nameToggle.addEventListener('change', () => {
      nameReveal.hidden = !nameToggle.checked;
      hideError();
      if (nameToggle.checked && nameInput) nameInput.focus({ preventScroll: true });
    });
  }
  if (nameInput) nameInput.addEventListener('input', hideError);

  /* Gentle nudge towards a short name: long ones have to be set smaller. */
  const nameLength = document.getElementById('pc-name-length');
  function renderNameLength() {
    if (!nameLength || !nameInput) return;
    const n = cleanName(nameInput.value).replace(/\s/g, '').length;
    nameLength.hidden = n <= 6;
    nameLength.textContent = n > 6
      ? n + " letters. Longer names are set smaller across the artwork, so a nickname often looks more striking."
      : '';
  }
  if (nameInput) nameInput.addEventListener('input', renderNameLength);

  /* ── Name colour: a bold ink for the lettering, or the artist's choice ── */
  const INKS = [
    { name: 'Cobalt',      hex: '#0025CC' },
    { name: 'Ultraviolet', hex: '#5B24B0' },
    { name: 'Orchid',      hex: '#8E2BAE' },
    { name: 'Fuchsia',     hex: '#C22A7E' },
    { name: 'Vermilion',   hex: '#E8463A' },
    { name: 'Lacquer red', hex: '#B8261E' },
    { name: 'Paprika',     hex: '#BE5627' },
    { name: 'Saffron',     hex: '#C47E2B' },
    { name: 'Mustard',     hex: '#C6A23A' },
    { name: 'Chartreuse',  hex: '#8BC53F' },
    { name: 'Fern',        hex: '#62A542' },
    { name: 'Jade',        hex: '#55B78A' },
    { name: 'Lagoon',      hex: '#4BA3AE' },
    { name: 'Petrol',      hex: '#3D8FAE' },
  ];
  const inkWrap    = document.getElementById('pcInks');
  const inkChosen  = document.getElementById('pcInkChosen');
  const namePrev   = document.getElementById('pcNamePreview');
  const nameInk    = document.getElementById('pcNameInk');
  const nameCap    = document.getElementById('pcNameCaption');
  let pickedInk = null; // null = artist's choice

  function inkLabel() { return pickedInk ? pickedInk.name + ' ' + pickedInk.hex : "Artist's choice"; }
  function renderInk() {
    if (!inkWrap) return;
    inkWrap.querySelectorAll('.pc-inkbtn').forEach((b) => {
      const on = (b.getAttribute('data-ink') || '') === (pickedInk ? pickedInk.name : '');
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    if (inkChosen) inkChosen.textContent = pickedInk ? pickedInk.name : "Artist's choice";
    if (namePrev) namePrev.classList.toggle('has-ink', !!pickedInk);
    if (nameInk && pickedInk) nameInk.style.setProperty('--ink', pickedInk.hex);
    if (nameCap) {
      nameCap.textContent = pickedInk
        ? 'Example: Coco, in ' + pickedInk.name.toLowerCase() + '. Your horse\'s name is set in the same editorial serif.'
        : 'Example: Coco, in the artist\'s choice of colour. Your horse\'s name is set in the same editorial serif.';
    }
  }
  if (inkWrap) {
    [{ name: '', hex: '' }].concat(INKS).forEach((ink) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pc-inkbtn' + (ink.hex ? '' : ' pc-inkbtn--artist');
      b.setAttribute('role', 'radio');
      b.setAttribute('data-ink', ink.name);
      const label = ink.hex ? ink.name : "Artist's choice";
      b.setAttribute('aria-label', label);
      b.title = label;
      if (ink.hex) b.style.setProperty('--ink', ink.hex);
      b.addEventListener('click', () => {
        pickedInk = ink.hex ? ink : null;
        hideError();
        renderInk();
      });
      inkWrap.appendChild(b);
    });
    renderInk();
  }
  sizeInputs.forEach((el) => el.addEventListener('change', () => { hideError(); updateSubmitLabel(); renderShipping(); }));
  form.querySelectorAll('input[name="frame"]').forEach((el) => el.addEventListener('change', renderShipping));
  updateSubmitLabel();

  /* ── Shipping calculator ───────────────────────────────────
     Rough print shipping by region and size (USD cents). Keep in sync with
     COMMISSION_SHIPPING in api/checkout/_prices.js, which is what checkout
     actually charges (re-priced from the customer's address). */
  const SHIPPING_RATES = {
    uk:     { '60x90': 1200, '80x120': 1500, '100x150': 2500 },
    europe: { '60x90': 2500, '80x120': 3000, '100x150': 5500 },
    usa:    { '60x90': 3500, '80x120': 4000, '100x150': 7500 },
    uae:    { '60x90': 4000, '80x120': 4500, '100x150': 8000 },
    world:  { '60x90': 4500, '80x120': 5000, '100x150': 9000 },
  };
  const ZONE_NAMES = { uk: 'United Kingdom', europe: 'Europe', usa: 'USA', uae: 'UAE', world: 'Rest of world' };
  const regionBtns = Array.from(document.querySelectorAll('.pc-ship-region'));
  const shipPrint = document.getElementById('pcShipPrint');
  const shipLabel = document.getElementById('pcShipLabel');
  const shipCost  = document.getElementById('pcShipCost');
  const shipTotal = document.getElementById('pcShipTotal');
  const shipNote  = document.getElementById('pcShipNote');
  const shipTable = document.getElementById('pcShipTable');
  const defaultNote = shipNote ? shipNote.textContent : '';

  // Best first guess from the browser's time zone; the customer can change it.
  function guessZone() {
    try {
      const saved = localStorage.getItem('vv_ship_zone');
      if (saved && SHIPPING_RATES[saved]) return saved;
    } catch (e) {}
    let tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    if (/^Europe\/(London|Belfast|Guernsey|Jersey|Isle_of_Man)$/.test(tz)) return 'uk';
    if (tz === 'Asia/Dubai') return 'uae';
    if (/^Europe\//.test(tz)) return 'europe';
    if (/^America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Indiana|Kentucky|Boise)/.test(tz) || /^Pacific\/Honolulu$/.test(tz)) return 'usa';
    return '';
  }
  let zone = guessZone();

  function renderShipping() {
    regionBtns.forEach((b) => b.setAttribute('aria-checked', b.getAttribute('data-zone') === zone ? 'true' : 'false'));
    const sz = selectedSize();
    const framed = !!(new FormData(form)).get('frame');
    shipPrint.textContent = sz
      ? fmtUsd(artCents(sz)) + ' (' + sz.label + (wantsFurryFriend() ? ' + furry friend' : '') + ')'
      : 'Choose a size';
    shipLabel.textContent = zone ? 'Shipping to ' + ZONE_NAMES[zone] : 'Shipping';
    if (framed) {
      shipCost.textContent = 'Quoted with frame';
      shipTotal.textContent = sz ? fmtUsd(artCents(sz)) + ' + framing quote' : '—';
      if (shipNote) shipNote.textContent = 'Framed pieces travel by private courier, packed and insured. You pay for the artwork now; we email your quote for the frame and delivery within 48 hours.';
      return;
    }
    if (shipNote) shipNote.textContent = defaultNote;
    if (!zone) { shipCost.textContent = 'Choose a region'; shipTotal.textContent = '—'; return; }
    if (!sz) {
      const r = SHIPPING_RATES[zone];
      shipCost.textContent = fmtUsd(r['60x90']) + '–' + fmtUsd(r['100x150']);
      shipTotal.textContent = '—';
      return;
    }
    const ship = SHIPPING_RATES[zone][sz.id];
    shipCost.textContent = fmtUsd(ship);
    shipTotal.textContent = fmtUsd(artCents(sz) + ship);
  }

  regionBtns.forEach((b) => b.addEventListener('click', () => {
    zone = b.getAttribute('data-zone');
    try { localStorage.setItem('vv_ship_zone', zone); } catch (e) {}
    renderShipping();
  }));

  if (shipTable) {
    Object.keys(SHIPPING_RATES).forEach((z) => {
      const tr = document.createElement('tr');
      const th = document.createElement('th');
      th.scope = 'row';
      th.textContent = ZONE_NAMES[z];
      tr.appendChild(th);
      ['60x90', '80x120', '100x150'].forEach((id) => {
        const td = document.createElement('td');
        td.textContent = fmtUsd(SHIPPING_RATES[z][id]);
        tr.appendChild(td);
      });
      shipTable.appendChild(tr);
    });
  }
  renderShipping();

  /* ── Submit → add the commission to the bag ─────────────── */
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    hideError();

    if (!uploadedPhotoUrl) {
      const stillUploading = uploadStat && /uploading/i.test(uploadStat.textContent || '');
      showError(stillUploading
        ? 'Your photograph is still uploading. Give it a moment, then try again.'
        : 'Please upload a photograph of your horse.');
      return;
    }
    const size = selectedSize();
    if (!size) { showError('Please choose a size.'); return; }
    if (!window.vvCart || typeof window.vvCart.add !== 'function') {
      showError('Your bag could not load. Please refresh the page, or email info@velvet-valor.com.');
      return;
    }

    const frame = (new FormData(form)).get('frame') || '';
    const wantsName = !!(nameToggle && nameToggle.checked);
    const horseName = wantsName ? cleanName(nameInput && nameInput.value) : '';
    if (wantsName && !horseName) {
      showError("Please type your horse's name, or untick the name option.");
      if (nameInput) nameInput.focus();
      return;
    }
    const wantsFurry = !!(furryToggle && furryToggle.checked);
    if (wantsFurry && !uploadedFurryUrl) {
      const furryUploading = furryStat && /uploading/i.test(furryStat.textContent || '');
      showError(furryUploading
        ? 'Your furry friend photo is still uploading. Give it a moment, then try again.'
        : 'Please upload a photo of your furry friend, or untick the furry friend option.');
      return;
    }
    window.vvCart.add({
      collectionId: 'commission',
      sizeId: size.id,
      design: wantsFurry ? 'Abstract horse portrait + furry friend' : 'Abstract horse portrait',
      model: size.label,
      finish: 'Fine art paper',
      // Display only; checkout re-prices from sizeId on the server.
      unitAmountCents: size.cents + (wantsFurry ? FURRY_CENTS : 0),
      name: 'Private Commission — ' + size.label + (wantsFurry ? ' + furry friend' : ''),
      image: uploadedPhotoUrl,
      photoUrl: uploadedPhotoUrl,
      palette: picked.join(', '),
      frame: frame,
      notes: (notesInput.value || '').trim(),
      furry: wantsFurry,
      furryPhotoUrl: wantsFurry ? uploadedFurryUrl : '',
      horseName: horseName,
      nameColour: horseName ? inkLabel() : '',
    });

    form.hidden = true;
    successEl.hidden = false;
    successEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (typeof window.vvCart.open === 'function') window.vvCart.open();
  });

  /* ── Success panel actions ─────────────────────────────── */
  const checkoutNow = document.getElementById('pcCheckoutNow');
  if (checkoutNow) {
    checkoutNow.addEventListener('click', (e) => {
      // Go through the bag's own checkout so the whole bag is paid together.
      const bagBtn = document.querySelector('.cart-checkout');
      if (bagBtn && !bagBtn.disabled) { e.preventDefault(); bagBtn.click(); }
    });
  }
  const startAnother = document.getElementById('pcStartAnother');
  if (startAnother) {
    startAnother.addEventListener('click', () => {
      form.reset();
      picked.length = 0;
      renderPalette();
      if (photoRemove) photoRemove.click();
      if (furryRemove) furryRemove.click();
      if (furryReveal) furryReveal.hidden = true;
      if (nameReveal) nameReveal.hidden = true;
      pickedInk = null;
      renderInk();
      renderNameLength();
      updateSubmitLabel();
      renderShipping();
      successEl.hidden = true;
      form.hidden = false;
      form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
})();
