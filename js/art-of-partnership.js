/**
 * Velvet & Valor — The Art of Partnership
 * Configurator: artwork, colouring (original or personalised), size,
 * presentation, shipping estimate, then add to bag. Prices shown here are
 * for display only: checkout re-prices every line on the server
 * (api/checkout/_prices.js, PARTNERSHIP_*).
 */
(function () {
  'use strict';

  /* ── Hero carousel: The Grand Prix and The Centre Line, in both editions ── */
  (function carousel() {
    const root = document.getElementById('aopCarousel');
    if (!root) return;
    const slides = Array.from(root.querySelectorAll('.aop-slide'));
    const dots = Array.from(root.querySelectorAll('.aop-dot'));
    const cap = document.getElementById('aopCarouselCap');
    const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let i = 0, timer = null;
    function show(n) {
      i = (n + slides.length) % slides.length;
      slides.forEach((el, k) => el.classList.toggle('is-active', k === i));
      dots.forEach((el, k) => { el.classList.toggle('is-active', k === i); if (k === i) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current'); });
      const s = slides[i];
      cap.innerHTML = '';
      const em = document.createElement('em'); em.textContent = s.getAttribute('data-piece');
      cap.appendChild(em);
      cap.appendChild(document.createTextNode(' · ' + s.getAttribute('data-edition')));
    }
    function play() { if (still) return; stop(); timer = setInterval(() => show(i + 1), 4500); }
    function stop() { if (timer) clearInterval(timer); timer = null; }
    dots.forEach((d, k) => d.addEventListener('click', () => { show(k); play(); }));
    root.addEventListener('mouseenter', stop);
    root.addEventListener('mouseleave', play);
    document.addEventListener('visibilitychange', () => (document.hidden ? stop() : play()));
    // Swipe on phones.
    let x0 = null;
    const area = root.querySelector('.aop-slides');
    area.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    area.addEventListener('touchend', (e) => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 40) { show(i + (dx < 0 ? 1 : -1)); play(); }
    });
    play();
  })();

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
    acrylic: { name: 'The Contemporary Edition',         short: 'Contemporary',    img: 'acrylic' },
  };
  // Rolled-print tube shipping by zone (USD cents). 50x70 ships at the 60x90 rate.
  const SHIP = {
    uk:     { '50x70': 1200, '60x90': 1200, '80x120': 1500 },
    europe: { '50x70': 2500, '60x90': 2500, '80x120': 3000 },
    usa:    { '50x70': 3500, '60x90': 3500, '80x120': 4000 },
    uae:    { '50x70': 1000, '60x90': 1000, '80x120': 1000 },
    world:  { '50x70': 4500, '60x90': 4500, '80x120': 5000 },
  };
  const ZONES = { uk: 'United Kingdom', europe: 'Europe', usa: 'USA', uae: 'UAE', world: 'Rest of world' };

  const $ = (id) => document.getElementById(id);
  const previewImg = $('aopPreviewImg');
  const previewFig = previewImg.closest('figure');
  const previewCap = $('aopPreviewCap');
  const previewNote = $('aopPreviewNote');
  const personal = $('aopPersonal');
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
    return p;
  }
  function presentationName() {
    const p = val('presentation') || 'rolled';
    return PRESENTATIONS[p].name;
  }
  function showError(msg) { errorEl.textContent = msg; errorEl.hidden = false; }
  function hideError() { errorEl.hidden = true; errorEl.textContent = ''; }

  /* ── Personalised colouring: three short text boxes ── */
  const coatInput = $('aop-coat');
  const maneInput = $('aop-mane');
  const hairInput = $('aop-rider-hair');
  const textOf = (el) => (el.value || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  [coatInput, maneInput, hairInput].forEach((el) => el.addEventListener('input', hideError));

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
    previewNote.textContent = [pres === 'rolled' ? 'Shown framed. The Signature Print arrives unframed and rolled.' : '', personalised ? 'Shown in the original colouring; yours is matched to your horse and rider.' : ''].filter(Boolean).join(' ');
    previewImg.alt = 'Preview of ' + PIECES[piece].name + ', ' + presentationName();
    previewCap.textContent = PIECES[piece].name + ' · ' + PRESENTATIONS[pres].short + (sz ? ' · ' + sz.label : '');

    personal.hidden = !personalised;

    submit.textContent = 'Add to Bag · ' + (sz ? fmtUsd(sz.cents) : '');

    // Shipping
    regionBtns.forEach((b) => b.setAttribute('aria-checked', b.getAttribute('data-zone') === zone ? 'true' : 'false'));
    $('aopQArt').textContent = sz ? fmtUsd(sz.cents) + ' (' + sz.label + ')' : '—';
    $('aopQShipLabel').textContent = zone ? 'Shipping to ' + ZONES[zone] : 'Shipping';
    const totalLabel = document.querySelector('.aop-quote-total dt');
    if (totalLabel) totalLabel.textContent = pres !== 'rolled' ? 'Due today' : 'Estimated total';
    if (pres !== 'rolled') {
      $('aopQShip').textContent = 'Included in your frame quote';
      $('aopQTotal').textContent = sz ? fmtUsd(sz.cents) : '—';
      shipNote.textContent = 'Today you pay for the artwork only. After you order, we will be in touch by email to arrange your frame, with a quote covering the frame and its delivery to you.';
      return;
    }
    shipNote.textContent = defaultShipNote;
    if (!zone) { $('aopQShip').textContent = 'Choose a region'; $('aopQTotal').textContent = '—'; return; }
    const ship = SHIP[zone][sz ? sz.id : '50x70'];
    $('aopQShip').textContent = fmtUsd(ship);
    $('aopQTotal').textContent = sz ? fmtUsd(sz.cents + ship) : '—';
  }
  form.addEventListener('change', () => { hideError(); render(); });

  // Menu links (?piece=grand-prix / centre-line) arrive with that print chosen.
  try {
    const want = new URLSearchParams(location.search).get('piece');
    const r = want && form.querySelector('input[name="piece"][value="' + want.replace(/[^a-z-]/g, '') + '"]');
    if (r) r.checked = true;
  } catch (e) {}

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
    const coat = personalised ? textOf(coatInput) : '';
    const mane = personalised ? textOf(maneInput) : '';
    const riderHair = personalised ? textOf(hairInput) : '';
    const missing = !coat ? [coatInput, "Please enter your horse's colour."]
      : !mane ? [maneInput, "Please enter your horse's mane and tail colour."]
      : !riderHair ? [hairInput, "Please enter the rider's hair colour."] : null;
    if (personalised && missing) {
      showError(missing[1]);
      missing[0].focus({ preventScroll: true });
      missing[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!window.vvCart || typeof window.vvCart.add !== 'function') {
      showError('Your bag could not load. Please refresh the page, or email info@velvet-valor.com.');
      return;
    }
    const pres = presentationId();
    window.vvCart.add({
      collectionId: 'partnership',
      pieceId: piece,
      sizeId: sz.id,
      presentation: pres,
      personalised: personalised,
      coat: coat,
      mane: mane,
      riderHair: riderHair,
      photoUrl: '',
      notes: '',
      design: PIECES[piece].name + (personalised ? ' (personalised)' : ''),
      model: sz.label,
      finish: presentationName(),
      unitAmountCents: sz.cents, // display only; re-priced at checkout
      qty: 1,
      image: '/images/partnership/' + piece + '-framed.webp',
      name: 'The Art of Partnership — ' + PIECES[piece].name,
    });
    $('aopSuccessText').textContent = PIECES[piece].name + ' (' + sz.label + ', ' + presentationName()
      + (personalised ? ', personalised: ' + coat + ' horse, ' + mane + ' mane and tail, ' + riderHair + ' rider hair' : '')
      + ') is in your bag.' + (pres !== 'rolled' ? ' We will be in touch by email to arrange your frame, with a quote covering the frame and its delivery.' : '');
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
