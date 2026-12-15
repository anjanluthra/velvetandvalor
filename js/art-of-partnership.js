/**
 * Velvet & Valor — The Art of Partnership
 * Configurator: artwork, colouring (original or personalised), size,
 * presentation, shipping estimate, then add to bag. Prices shown here are
 * for display only: checkout re-prices every line on the server
 * (api/checkout/_prices.js, PARTNERSHIP_*).
 */
(function () {
  'use strict';

  const form = document.getElementById('aopForm');
  if (!form) return;

  /* ── Config (keep in sync with api/checkout/_prices.js) ── */
  const PIECES = {
    'grand-prix':  { name: 'The Grand Prix',  w: 513, h: 733 },
    'centre-line': { name: 'The Centre Line', w: 510, h: 734 },
  };
  const PRESENTATIONS = {
    rolled:  { name: 'The Signature Print',              short: 'Signature Print', img: 'framed' },
    classic: { name: 'The Classic Framed Edition',       short: 'Classic Frame',   img: 'framed' },
    acrylic: { name: 'The Contemporary Acrylic Edition', short: 'Acrylic',         img: 'acrylic' },
  };
  const COATS = [
    ['Bay', '#7a3f1d'], ['Dark bay', '#3e2215'], ['Chestnut', '#a24e22'], ['Liver chestnut', '#5c2b17'],
    ['Black', '#171412'], ['Grey', '#bdb8b0'], ['Dapple grey', 'radial-gradient(circle at 30% 30%, #e4e1dc 0 22%, #9d9890 23% 40%, #d8d4ce 41% 60%, #8f8a83 61%)'],
    ['Palomino', '#d8b067'], ['Buckskin', '#c2914f'], ['Dun', '#b8986a'], ['Roan', '#8f7c74'],
    ['Skewbald', 'linear-gradient(135deg, #8a4a24 50%, #f4efe7 50%)'], ['Piebald', 'linear-gradient(135deg, #171412 50%, #f4efe7 50%)'],
    ['Cremello', '#efe2c6'],
  ];
  const MANES = [
    ['Black', '#141210'], ['Dark brown', '#3a2415'], ['Chestnut', '#8a3f1b'], ['Flaxen', '#e4cf9a'],
    ['Grey', '#a9a6a0'], ['White', '#f6f2ea'], ['Mixed', 'linear-gradient(135deg, #141210 50%, #f6f2ea 50%)'],
  ];
  // Rolled-print tube shipping by zone (USD cents). 50x70 ships at the 60x90 rate.
  const SHIP = {
    uk:     { '50x70': 1200, '60x90': 1200, '80x120': 1500 },
    europe: { '50x70': 2500, '60x90': 2500, '80x120': 3000 },
    usa:    { '50x70': 3500, '60x90': 3500, '80x120': 4000 },
    uae:    { '50x70': 4000, '60x90': 4000, '80x120': 4500 },
    world:  { '50x70': 4500, '60x90': 4500, '80x120': 5000 },
  };
  const ZONES = { uk: 'United Kingdom', europe: 'Europe', usa: 'USA', uae: 'UAE', world: 'Rest of world' };

  const $ = (id) => document.getElementById(id);
  const previewImg = $('aopPreviewImg');
  const previewFig = previewImg.closest('figure');
  const previewCap = $('aopPreviewCap');
  const previewNote = $('aopPreviewNote');
  const personal = $('aopPersonal');
  const backlitRow = $('aopBacklitRow');
  const backlit = $('aop-backlit');
  const submit = $('aopSubmit');
  const errorEl = $('aopError');

  const fmtUsd = (c) => '$' + Math.round(c / 100).toLocaleString('en-US');
  const val = (name) => { const el = form.querySelector('input[name="' + name + '"]:checked'); return el ? el.value : ''; };
  function sizeInfo() {
    const el = form.querySelector('input[name="size"]:checked');
    return el ? { id: el.value, label: el.getAttribute('data-label'), cents: Number(el.getAttribute('data-cents')) } : null;
  }
  function presentationId() {
    const p = val('presentation') || 'rolled';
    return p === 'acrylic' && backlit.checked ? 'acrylic-lit' : p;
  }
  function presentationName() {
    const p = val('presentation') || 'rolled';
    return PRESENTATIONS[p].name + (p === 'acrylic' && backlit.checked ? ', backlit' : '');
  }
  function showError(msg) { errorEl.textContent = msg; errorEl.hidden = false; }
  function hideError() { errorEl.hidden = true; errorEl.textContent = ''; }

  /* ── Colour chips ── */
  let coat = '';
  let mane = '';
  function buildChips(wrapId, list, onPick) {
    const wrap = $(wrapId);
    list.forEach(([name, colour]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'aop-chip';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', 'false');
      b.setAttribute('data-value', name);
      const dot = document.createElement('span');
      dot.className = 'aop-chip-dot';
      dot.style.setProperty('--c', colour);
      dot.setAttribute('aria-hidden', 'true');
      b.appendChild(dot);
      b.appendChild(document.createTextNode(name));
      b.addEventListener('click', () => { onPick(name); hideError(); });
      wrap.appendChild(b);
    });
    return wrap;
  }
  function markChips(wrap, value, chosenEl) {
    wrap.querySelectorAll('.aop-chip').forEach((b) => {
      const on = b.getAttribute('data-value') === value;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    chosenEl.textContent = value;
  }
  const coatWrap = buildChips('aopCoats', COATS, (v) => { coat = v; markChips(coatWrap, coat, $('aopCoatChosen')); });
  const maneWrap = buildChips('aopManes', MANES, (v) => { mane = v; markChips(maneWrap, mane, $('aopManeChosen')); });

  /* ── Photo upload (optional): same pipeline as commissions ── */
  let photoUrl = '';
  const photoInput = $('aop-photo');
  const photoLabel = $('aopPhotoLabel');
  const photoPrev = $('aopPhotoPrev');
  const photoImg = $('aopPhotoImg');
  const photoStatus = $('aopPhotoStatus');
  const UPLOAD_LIMIT = 4 * 1024 * 1024;
  function setPhotoStatus(msg, kind) {
    photoStatus.textContent = msg || '';
    photoStatus.classList.toggle('is-ok', kind === 'ok');
    photoStatus.classList.toggle('is-err', kind === 'err');
  }
  function compressImage(file, maxSide, quality) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const w0 = img.naturalWidth, h0 = img.naturalHeight;
          const scale = Math.min(1, maxSide / Math.max(w0, h0));
          const c = document.createElement('canvas');
          c.width = Math.round(w0 * scale); c.height = Math.round(h0 * scale);
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0, c.width, c.height);
          c.toBlob((blob) => { URL.revokeObjectURL(url); resolve(blob || null); }, 'image/jpeg', quality);
        } catch (e) { URL.revokeObjectURL(url); resolve(null); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }
  async function uploadPhoto(file) {
    const isHeic = /heic|heif/i.test(file.type || '') || /\.hei[cf]$/i.test(file.name || '');
    let body = file, type = file.type || 'image/jpeg', jpg = false;
    if (file.size > UPLOAD_LIMIT || isHeic) {
      let blob = await compressImage(file, 3000, 0.9);
      if (blob && blob.size > UPLOAD_LIMIT) blob = await compressImage(file, 2400, 0.85);
      if (blob && blob.size <= UPLOAD_LIMIT) { body = blob; type = 'image/jpeg'; jpg = true; }
      else if (file.size > UPLOAD_LIMIT) throw new Error('That photo is too large to upload. Please choose a smaller version (under 4 MB).');
    }
    let safe = (file.name || 'horse.jpg').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
    if (jpg) safe = safe.replace(/\.[^.]+$/, '') + '.jpg';
    const res = await fetch('/api/upload-photo', {
      method: 'POST',
      headers: { 'Content-Type': type, 'x-filename': 'partnership-' + Date.now() + '-' + safe },
      body,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) throw new Error(data.error || 'Upload failed. Please try again, or email info@velvet-valor.com.');
    return data.url;
  }
  photoInput.addEventListener('change', async () => {
    const file = photoInput.files && photoInput.files[0];
    if (!file) return;
    if (!/^image\//.test(file.type) && !/\.hei[cf]$/i.test(file.name || '')) {
      setPhotoStatus('Please choose an image file (JPEG, PNG, WEBP, HEIC).', 'err');
      photoInput.value = '';
      return;
    }
    try {
      const r = new FileReader();
      r.onload = (e) => { photoImg.src = e.target.result; photoPrev.hidden = false; };
      r.readAsDataURL(file);
    } catch (e) {}
    photoUrl = '';
    setPhotoStatus('Uploading…', '');
    photoLabel.textContent = 'Uploading…';
    try {
      photoUrl = await uploadPhoto(file);
      setPhotoStatus('✓ Photo uploaded.', 'ok');
      photoLabel.textContent = 'Replace photo';
    } catch (err) {
      setPhotoStatus(err.message, 'err');
      photoLabel.textContent = 'Upload photo';
    }
  });
  $('aopPhotoRemove').addEventListener('click', () => {
    photoUrl = '';
    photoInput.value = '';
    photoPrev.hidden = true;
    photoImg.src = '';
    setPhotoStatus('', '');
    photoLabel.textContent = 'Upload photo';
  });

  /* ── Shipping estimate ── */
  function guessZone() {
    try { const s = localStorage.getItem('vv_ship_zone'); if (s && SHIP[s]) return s; } catch (e) {}
    let tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
    if (/^Europe\/(London|Belfast|Guernsey|Jersey|Isle_of_Man)$/.test(tz)) return 'uk';
    if (tz === 'Asia/Dubai') return 'uae';
    if (/^Europe\//.test(tz)) return 'europe';
    if (/^America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Indiana|Kentucky|Boise)/.test(tz) || tz === 'Pacific/Honolulu') return 'usa';
    return '';
  }
  let zone = guessZone();
  const regionBtns = Array.from(document.querySelectorAll('.aop-region'));
  regionBtns.forEach((b) => b.addEventListener('click', () => {
    zone = b.getAttribute('data-zone');
    try { localStorage.setItem('vv_ship_zone', zone); } catch (e) {}
    render();
  }));
  const shipNote = $('aopShipNote');
  const defaultShipNote = shipNote.textContent;

  /* ── Render everything from the form state ── */
  let shownSrc = previewImg.getAttribute('src');
  function render() {
    const piece = val('piece') || 'grand-prix';
    const pres = val('presentation') || 'rolled';
    const personalised = val('colouring') === 'personalised';
    const sz = sizeInfo();

    // Preview image: the flat artwork for a rolled print, the room mock-up otherwise.
    const src = '/images/partnership/' + piece + '-' + PRESENTATIONS[pres].img + '.webp';
    if (src !== shownSrc) {
      shownSrc = src;
      previewImg.classList.add('is-swapping');
      const next = new Image();
      next.onload = () => {
        previewImg.src = src;
        previewImg.width = next.naturalWidth; previewImg.height = next.naturalHeight;
        previewImg.classList.remove('is-swapping');
      };
      next.src = src;
    }
    // Every preview shows the artwork in its frame; the rolled print says so.
    previewNote.hidden = !(pres === 'rolled' || personalised);
    previewNote.textContent = [pres === 'rolled' ? 'Shown framed. The Signature Print arrives unframed and rolled.' : '', personalised ? 'Shown in the original colouring; yours is matched to your horse.' : ''].filter(Boolean).join(' ');
    previewImg.alt = 'Preview of ' + PIECES[piece].name + ', ' + presentationName();
    previewCap.textContent = PIECES[piece].name + ' · ' + PRESENTATIONS[pres].short + (pres === 'acrylic' && backlit.checked ? ', backlit' : '') + (sz ? ' · ' + sz.label : '');

    personal.hidden = !personalised;
    backlitRow.hidden = pres !== 'acrylic';
    if (pres !== 'acrylic') backlit.checked = false;

    submit.textContent = 'Add to Bag · ' + (sz ? fmtUsd(sz.cents) : '');

    // Shipping
    regionBtns.forEach((b) => b.setAttribute('aria-checked', b.getAttribute('data-zone') === zone ? 'true' : 'false'));
    $('aopQArt').textContent = sz ? fmtUsd(sz.cents) + ' (' + sz.label + ')' : '—';
    $('aopQShipLabel').textContent = zone ? 'Shipping to ' + ZONES[zone] : 'Shipping';
    if (pres !== 'rolled') {
      $('aopQShip').textContent = 'Quoted with the ' + (pres === 'classic' ? 'frame' : 'acrylic');
      $('aopQTotal').textContent = sz ? fmtUsd(sz.cents) + ' + quote' : '—';
      shipNote.textContent = 'Framed and acrylic editions travel by insured courier, quoted with the frame.';
      return;
    }
    shipNote.textContent = defaultShipNote;
    if (!zone) { $('aopQShip').textContent = 'Choose a region'; $('aopQTotal').textContent = '—'; return; }
    const ship = SHIP[zone][sz ? sz.id : '50x70'];
    $('aopQShip').textContent = fmtUsd(ship);
    $('aopQTotal').textContent = sz ? fmtUsd(sz.cents + ship) : '—';
  }
  form.addEventListener('change', () => { hideError(); render(); });

  // "Choose The Grand Prix" links in the collection section pick the piece.
  document.querySelectorAll('[data-choose]').forEach((a) => a.addEventListener('click', () => {
    const r = form.querySelector('input[name="piece"][value="' + a.getAttribute('data-choose') + '"]');
    if (r) { r.checked = true; render(); }
  }));

  /* ── Add to bag ── */
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    hideError();
    const piece = val('piece');
    const sz = sizeInfo();
    const personalised = val('colouring') === 'personalised';
    if (!piece) { showError('Please choose an artwork.'); return; }
    if (!sz) { showError('Please choose a size.'); return; }
    if (personalised && !coat) { showError("Please choose your horse's coat colour."); coatWrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (personalised && !mane) { showError("Please choose your horse's mane and tail colour."); maneWrap.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (personalised && /uploading/i.test(photoStatus.textContent || '')) { showError('Your photo is still uploading. Give it a moment, then try again.'); return; }
    if (!window.vvCart || typeof window.vvCart.add !== 'function') {
      showError('Your bag could not load. Please refresh the page, or email info@velvet-valor.com.');
      return;
    }
    const markings = ($('aop-markings').value || '').trim().slice(0, 160);
    const pres = presentationId();
    window.vvCart.add({
      collectionId: 'partnership',
      pieceId: piece,
      sizeId: sz.id,
      presentation: pres,
      personalised: personalised,
      coat: personalised ? coat : '',
      mane: personalised ? mane : '',
      photoUrl: personalised ? photoUrl : '',
      notes: personalised ? markings : '',
      design: PIECES[piece].name + (personalised ? ' (personalised)' : ''),
      model: sz.label,
      finish: presentationName(),
      unitAmountCents: sz.cents, // display only; re-priced at checkout
      qty: 1,
      image: '/images/partnership/' + piece + '-framed.webp',
      name: 'The Art of Partnership — ' + PIECES[piece].name,
    });
    $('aopSuccessText').textContent = PIECES[piece].name + ' (' + sz.label + ', ' + presentationName()
      + (personalised ? ', personalised: ' + coat.toLowerCase() + ' with ' + mane.toLowerCase() + ' mane and tail' : '')
      + ') is in your bag.' + (pres !== 'rolled' ? ' We will email your framing quote within 48 hours of your order.' : '');
    form.hidden = true;
    $('aopSuccess').hidden = false;
    $('aopSuccess').scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (typeof window.vvCart.open === 'function') window.vvCart.open();
  });

  $('aopCheckoutNow').addEventListener('click', (e) => {
    const bagBtn = document.querySelector('.cart-checkout');
    if (bagBtn && !bagBtn.disabled) { e.preventDefault(); bagBtn.click(); }
  });
  $('aopAgain').addEventListener('click', () => {
    $('aopSuccess').hidden = true;
    form.hidden = false;
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  render();
})();
