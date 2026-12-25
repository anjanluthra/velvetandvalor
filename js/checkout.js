/* ============================================================
   VELVET & VALOR — On-Domain Embedded Checkout
   Stripe Payment Element (card + Apple Pay + Google Pay + Link)
   Fixes the Instagram in-app browser problem: payment happens on
   velvet-valor.com, never redirects to checkout.stripe.com.
   ============================================================ */
'use strict';

(function () {
  const form = document.getElementById('checkoutForm');
  const submitBtn = document.getElementById('checkoutSubmit');
  const submitPriceEl = document.getElementById('checkoutSubmitPrice');
  const errorEl = document.getElementById('checkoutError');
  const emailInput = document.getElementById('checkoutEmail');
  const sourceBox = document.getElementById('checkoutSource');
  const sourceOtherWrap = document.getElementById('checkoutSourceOtherWrap');
  const sourceOtherInput = document.getElementById('checkoutSourceOther');

  function selectedSource() {
    const r = form.querySelector('input[name="heard_about_us"]:checked');
    return r ? r.value : '';
  }
  if (sourceBox) {
    sourceBox.addEventListener('change', () => {
      const v = selectedSource();
      sourceBox.classList.remove('is-invalid');
      if (sourceOtherWrap) sourceOtherWrap.hidden = v !== 'Other';
      if (v === 'Other' && sourceOtherInput) sourceOtherInput.focus();
    });
  }

  // Save the answer on the PaymentIntent before paying. A bad answer stops
  // checkout; a network or server hiccup does not, so a sale is never lost
  // over the survey question.
  async function saveSource(piId) {
    const answer = selectedSource();
    let res;
    try {
      res = await fetch('/api/set-source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payment_intent_id: piId,
          heard_about_us: answer,
          heard_about_us_other: answer === 'Other' && sourceOtherInput ? sourceOtherInput.value : '',
        }),
      });
    } catch (e) {
      console.warn('Could not save how you heard about us:', e);
      return;
    }
    if (res.status === 400) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error || 'Please tell us how you heard about Velvet & Valor.');
    }
    if (!res.ok) console.warn('Could not save how you heard about us:', res.status);
  }

  if (!form) return;

  /* ── 0. Reopen a saved bag from a reminder email ───────────
     /checkout?resume=<token>&code=<promo> puts the bag back where the page
     expects it, then reloads without the link's details in the address bar. */
  const resumeToken = new URLSearchParams(window.location.search).get('resume') || '';
  if (resumeToken) {
    reopenBag(resumeToken);
    return;
  }

  async function reopenBag(token) {
    let res;
    try {
      submitBtn.disabled = true;
      res = await fetch('/api/saved-cart?token=' + encodeURIComponent(token));
      const data = await res.json();
      if (!res.ok || !data.cart) throw new Error(data.error || 'expired');
      sessionStorage.setItem('vvCheckoutCart', JSON.stringify(Object.assign({}, data.cart, { email: data.email || data.cart.email || '' })));
      sessionStorage.setItem('vvCartToken', token);
      const code = new URLSearchParams(window.location.search).get('code') || '';
      if (/^[A-Za-z0-9_-]{1,40}$/.test(code)) sessionStorage.setItem('vvResumeCode', code);
      window.location.replace('/checkout');
    } catch (e) {
      if (res && res.status === 410) {
        showFatalError('You have already paid for this order.', 'Check your inbox for the confirmation, or email info@velvet-valor.com and we will help.');
      } else {
        showFatalError('We could not reopen that bag.', 'The link may have expired. Everything is still in the shop.');
      }
    }
  }

  /* ── 1. Read cart from sessionStorage ──────────────────────
     Buy Now handlers put the cart payload here right before
     redirecting to /checkout. Falls back to querystring for
     shareable/refreshable test links. */
  function loadCart() {
    try {
      const raw = sessionStorage.getItem('vvCheckoutCart');
      if (raw) {
        const parsed = JSON.parse(raw);
        // Bag shape from the cart drawer: { items: [...] }. Normalise the
        // drawer's camelCase unitAmountCents to the API's snake_case. Prices
        // are display-only here — the server re-derives every one of them.
        if (parsed && Array.isArray(parsed.items) && parsed.items.length) {
          parsed.items = parsed.items.map((i) => ({
            collectionId: i.collectionId,
            collection: i.collectionId === 'commission' ? 'Private Commission'
              : i.collectionId === 'partnership' ? 'The Art of Partnership' : (i.collection || i.name || ''),
            design: i.design || '',
            model: i.model || '',
            finish: i.finish || 'Glossy',
            qty: i.qty || 1,
            image: i.image || '',
            unit_amount_cents: i.unit_amount_cents || i.unitAmountCents || 0,
            // Private commission print fields (server prices from sizeId).
            ...(i.collectionId === 'commission' ? {
              sizeId: i.sizeId || '',
              photoUrl: i.photoUrl || '',
              palette: i.palette || '',
              frame: i.frame || '',
              notes: i.notes || '',
              furry: !!i.furry,
              furryPhotoUrl: i.furryPhotoUrl || '',
              horseName: i.horseName || '',
              nameColour: i.nameColour || '',
            } : {}),
            // Art of Partnership print fields (server prices from sizeId).
            ...(i.collectionId === 'partnership' ? {
              pieceId: i.pieceId || '',
              sizeId: i.sizeId || '',
              presentation: i.presentation || 'rolled',
              personalised: !!i.personalised,
              coat: i.coat || '',
              mane: i.mane || '',
              riderHair: i.riderHair || '',
              photoUrl: i.photoUrl || '',
              notes: i.notes || '',
            } : {}),
          }));
        }
        return parsed;
      }
    } catch (e) { /* private mode */ }
    // Fallback: build a minimal cart from URL for direct-link testing
    const q = new URLSearchParams(window.location.search);
    if (q.get('collection') || q.get('design')) {
      return {
        collection: q.get('collection') || 'Noble Steed',
        collectionId: q.get('collectionId') || 'noble-steed',
        design: q.get('design') || '',
        model: q.get('model') || 'iPhone 17',
        finish: q.get('finish') || 'Glossy',
        unit_amount_cents: parseInt(q.get('unit_amount_cents') || '4800', 10),
        image: q.get('image') || '',
      };
    }
    return null;
  }

  const cart = loadCart();

  if (!cart) {
    showFatalError(
      'No item to check out.',
      'Head back to the shop and tap Buy Now on the case you want.'
    );
    return;
  }

  /* ── 2. Render the order summary from the cart ─────────── */
  const fmt = (cents, currency) => {
    try {
      return new Intl.NumberFormat(navigator.language || 'en-US', {
        style: 'currency',
        currency: (currency || 'USD').toUpperCase(),
      }).format(cents / 100);
    } catch (e) {
      return '$' + (cents / 100).toFixed(2);
    }
  };

  function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }
  function showLine(id) {
    const el = document.getElementById(id);
    if (el) el.hidden = false;
  }

  /**
   * Replace the single hard-coded summary row with one row per bag item.
   * Built with createElement/textContent (never innerHTML) so a tampered
   * sessionStorage cart can't inject markup into the page.
   * Prices shown here are provisional; they are reconciled against the
   * server's authoritative figures once the PaymentIntent comes back.
   */
  function renderBagSummary(items) {
    const templateRow = document.querySelector('.checkout-summary-item');
    if (!templateRow) return;

    const frag = document.createDocumentFragment();
    items.forEach((it) => {
      const qty = Math.max(1, Math.min(10, parseInt(it.qty, 10) || 1));

      const row = document.createElement('div');
      row.className = 'checkout-summary-item';

      const thumb = document.createElement('div');
      thumb.className = 'checkout-summary-thumb';
      if (it.image) {
        const img = document.createElement('img');
        img.src = it.image;
        img.alt = '';
        thumb.appendChild(img);
      }

      const info = document.createElement('div');
      info.className = 'checkout-summary-info';
      const collection = document.createElement('p');
      collection.className = 'checkout-summary-collection';
      collection.textContent = it.collection || 'Velvet & Valor';
      const design = document.createElement('p');
      design.className = 'checkout-summary-design';
      design.textContent = qty > 1 ? `${it.design} × ${qty}` : it.design;
      const model = document.createElement('p');
      model.className = 'checkout-summary-model';
      model.textContent = [it.model, it.finish].filter(Boolean).join(' · ');
      info.append(collection, design, model);

      const price = document.createElement('div');
      price.className = 'checkout-summary-price';
      // Marked so the server's real figures can overwrite it after pricing.
      price.setAttribute('data-bag-price', '');
      price.textContent = it.unit_amount_cents ? fmt(it.unit_amount_cents * qty) : '';

      row.append(thumb, info, price);
      frag.appendChild(row);
    });

    templateRow.replaceWith(frag);
  }

  /** Overwrite the provisional row prices with the server's figures. */
  function reconcileBagPrices(serverItems) {
    const nodes = document.querySelectorAll('[data-bag-price]');
    if (!serverItems || nodes.length !== serverItems.length) return;
    serverItems.forEach((it, i) => {
      nodes[i].textContent = fmt(it.amount_cents);
    });
  }

  const bagItems = Array.isArray(cart.items) && cart.items.length ? cart.items : null;

  if (bagItems) {
    renderBagSummary(bagItems);
    // Commissions take longer than cases: say so before payment.
    if (bagItems.some((i) => i.collectionId === 'commission')) {
      const note = document.querySelector('.checkout-summary-note');
      if (note) {
        note.textContent = bagItems.every((i) => i.collectionId === 'commission')
          ? 'Commissions are made to order on fine art paper and ship within 7 days, rolled in a tube with tracking. Shipping is based on your delivery country.'
          : 'Cases ship within 1–2 days. Commissions are made to order and ship separately within 7 days, rolled in a tube with tracking.';
        if (bagItems.some((i) => i.collectionId === 'commission' && i.frame)) {
          note.textContent += ' Framed pieces are delivered by private courier: we will email your quote for the frame and delivery after you order.';
        }
      }
    }
    // Art of Partnership prints: rolled ones share one tube; frames are quoted.
    if (bagItems.some((i) => i.collectionId === 'partnership')) {
      const note = document.querySelector('.checkout-summary-note');
      if (note) {
        const arts = bagItems.filter((i) => i.collectionId === 'partnership');
        const framed = arts.some((i) => i.presentation && i.presentation !== 'rolled');
        const rolled = arts.some((i) => !i.presentation || i.presentation === 'rolled');
        const artNote = (rolled ? 'Rolled Art of Partnership prints ship in a tube with tracking, priced by your delivery country.' : '')
          + (framed
            ? (rolled ? ' ' : '') + 'For framed pieces you pay for the artwork today. After you order, we will be in touch by email to arrange your frame, with a quote covering the frame and its delivery.'
            : '');
        note.textContent = bagItems.some((i) => i.collectionId === 'commission')
          ? note.textContent + ' ' + artNote
          : artNote;
      }
    }
  } else {
    // Order summary from cart
    const summaryImg = document.getElementById('summaryImage');
    if (cart.image && summaryImg) {
      summaryImg.src = cart.image;
      summaryImg.alt = (cart.collection || '') + ' — ' + (cart.design || '');
    } else if (summaryImg) {
      summaryImg.style.display = 'none';
    }
    setText('summaryCollection', cart.collection || 'Velvet & Valor');
    setText('summaryDesign', cart.design || '');
    setText('summaryModel', cart.iphone_model || cart.model || '');

    const baseCents = cart.is_custom ? 7300 : (cart.unit_amount_cents || 4800);
    setText('summaryUnitPrice', fmt(baseCents));

    if (cart.is_custom) {
      if (cart.add_initials && cart.initials) {
        showLine('summaryAddonInitials');
      }
      if (cart.add_quote && cart.custom_quote) {
        showLine('summaryAddonQuote');
      }
      if (cart.add_furry_friend && cart.furry_friend_photo_url) {
        showLine('summaryAddonFurry');
      }
    }
  } // end single-item summary

  // Pre-fill email if we already have it from the custom-portrait form
  if (cart.email && emailInput) emailInput.value = cart.email;

  /* ── 3. Load Stripe.js + create the PaymentIntent ──────── */
  let stripe, elements, addressElement, paymentElement;
  let totalCents = 0;
  let currentPromoCode = ''; // '' = none applied
  try { currentPromoCode = sessionStorage.getItem('vvResumeCode') || ''; } catch (e) {}

  /* ── Print shipping follows the delivery country ───────────
     Commission prints cost different amounts to ship by region. The
     PaymentIntent starts priced for the region picked in the page's
     shipping calculator (or the UK), then is re-priced on the server as
     soon as the Address Element reports a country. Cases-only bags have
     flat shipping and skip all of this. */
  const hasPrints = !!(bagItems && bagItems.some((i) => i.collectionId === 'commission' || i.collectionId === 'partnership'));
  let shipTo = '';
  try { shipTo = localStorage.getItem('vv_ship_zone') || ''; } catch (e) {}
  let pricedShipTo = shipTo;   // what the current PaymentIntent is priced for
  let currentPiId = '';
  let shippingUpdate = null;   // in-flight update promise
  let shipTimer = null;

  /* ── Remember the bag once we know who it belongs to ───────
     Lets us email a link back to it if they leave before paying. Quiet by
     design: a failure here must never get in the way of paying. */
  const optOutInput = document.getElementById('checkoutOptOut');
  let savedKey = '';
  function saveContact() {
    const email = (emailInput.value || '').trim();
    if (!currentPiId || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return Promise.resolve();
    const optOut = !!(optOutInput && optOutInput.checked);
    const key = [currentPiId, email.toLowerCase(), optOut].join('|');
    if (key === savedKey) return Promise.resolve();
    savedKey = key;
    let token = '';
    try { token = sessionStorage.getItem('vvCartToken') || ''; } catch (e) {}
    return fetch('/api/save-contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payment_intent_id: currentPiId, email, opt_out: optOut, token, cart }),
    }).then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status)))).then((d) => {
      try {
        if (d.token) sessionStorage.setItem('vvCartToken', d.token);
        else if (optOut) sessionStorage.removeItem('vvCartToken');
      } catch (e) {}
    }).catch((e) => {
      if (savedKey === key) savedKey = '';
      console.warn('Could not save the bag:', e && e.message);
    });
  }
  if (emailInput) {
    emailInput.addEventListener('change', saveContact);
    emailInput.addEventListener('blur', saveContact);
  }
  if (optOutInput) optOutInput.addEventListener('change', saveContact);

  function applyPricing(pi) {
    totalCents = pi.amount;
    if (pi.items) reconcileBagPrices(pi.items);
    updateDiscountDisplay(pi);
    if (typeof pi.shipping === 'number') setText('summaryShipping', fmt(pi.shipping, pi.currency));
    setText('summaryTotal', fmt(totalCents, pi.currency));
    submitPriceEl.textContent = fmt(totalCents, pi.currency);
  }

  function updateShipping(country) {
    if (!hasPrints || !country || country === pricedShipTo || !currentPiId) return shippingUpdate || Promise.resolve();
    const run = (async () => {
      submitBtn.disabled = true;
      setText('summaryShipping', 'Updating…');
      try {
        const res = await fetch('/api/update-shipping', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payment_intent_id: currentPiId, items: bagItems, promo_code: currentPromoCode, ship_to: country }),
        });
        const pi = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(pi.error || 'Could not update shipping');
        pricedShipTo = country;
        applyPricing(pi);
        if (elements && typeof elements.fetchUpdates === 'function') await elements.fetchUpdates();
      } finally {
        submitBtn.disabled = false;
        shippingUpdate = null;
      }
    })();
    shippingUpdate = run;
    return run;
  }

  function watchAddress(el) {
    if (!hasPrints || !el) return;
    el.on('change', (ev) => {
      const country = ev && ev.value && ev.value.address && ev.value.address.country;
      if (!country || country === pricedShipTo) return;
      clearTimeout(shipTimer);
      shipTimer = setTimeout(() => {
        updateShipping(country).catch((err) => showError(err.message || 'Could not update shipping.'));
      }, 250);
    });
  }

  async function bootstrap() {
    try {
      // Fetch publishable key
      const cfgRes = await fetch('/api/stripe-config');
      if (!cfgRes.ok) throw new Error('Stripe not configured on the server yet — please add STRIPE_PUBLISHABLE_KEY in Vercel.');
      const cfg = await cfgRes.json();
      if (!cfg.publishable_key) throw new Error('Missing Stripe publishable key');
      if (typeof Stripe === 'undefined') throw new Error('Stripe.js failed to load — refresh the page.');
      stripe = Stripe(cfg.publishable_key);

      // Create PaymentIntent from cart
      const piRes = await fetch('/api/create-payment-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({}, cart, { promo_code: currentPromoCode, ship_to: pricedShipTo })),
      });
      if (!piRes.ok) {
        const errData = await piRes.json().catch(() => ({}));
        throw new Error(errData.error || errData.detail || 'Could not start payment');
      }
      const pi = await piRes.json();
      totalCents = pi.amount;
      // Persist for the success page + browser back
      currentPiId = pi.payment_intent_id;
      try {
        sessionStorage.setItem('vvCheckoutPI', pi.payment_intent_id);
      } catch (e) {}

      // Complete the total display. The server is the authority on every
      // figure here, so overwrite the provisional bag row prices too.
      if (pi.items) reconcileBagPrices(pi.items);
      updateDiscountDisplay(pi);
      if (typeof pi.shipping === 'number') setText('summaryShipping', fmt(pi.shipping, pi.currency));
      setText('summaryTotal', fmt(totalCents, pi.currency));
      submitPriceEl.textContent = fmt(totalCents, pi.currency);

      if (currentPromoCode) {
        // Code carried over from a reminder email.
        if (pi.promo_applied) {
          if (promoInput) promoInput.value = pi.promo_code;
          setPromoStatus('Code applied — ' + fmt(pi.discount_cents, pi.currency) + ' off', 'ok');
        } else {
          currentPromoCode = '';
        }
      }
      saveContact(); // the custom form already gave us their email
      (window.vvEvents = window.vvEvents || []).push(['begin_checkout', { value: totalCents / 100, currency: String(pi.currency || 'usd').toUpperCase() }]);

      // Mount Stripe Elements
      elements = stripe.elements({
        clientSecret: pi.client_secret,
        appearance: buildAppearance(),
        loader: 'auto',
      });

      addressElement = elements.create('address', {
        mode: 'shipping',
        allowedCountries: [
          'US', 'GB', 'CA', 'AU', 'NZ', 'IE', 'DE', 'FR', 'IT', 'ES',
          'NL', 'BE', 'AT', 'CH', 'SE', 'NO', 'DK', 'FI', 'PT', 'PL',
          'CZ', 'GR', 'HU', 'RO', 'BG', 'HR', 'SK', 'SI', 'LT', 'LV',
          'EE', 'LU', 'MT', 'CY', 'JP', 'KR', 'SG', 'HK', 'AE', 'SA',
          'QA', 'BH', 'KW', 'OM', 'IL', 'ZA', 'MX', 'BR', 'AR', 'CL',
          'CO', 'IN', 'MY', 'TH', 'PH', 'ID', 'VN', 'TW',
        ],
        fields: { phone: 'auto' },
      });
      addressElement.mount('#addressElement');
      watchAddress(addressElement);

      paymentElement = elements.create('payment', {
        layout: { type: 'tabs', defaultCollapsed: false },
        // Card first and open by default. The PaymentIntent is card-only
        // (see _create-payment-intent), so Link never appears — but be
        // explicit here too so the card fields are what a customer lands on.
        paymentMethodOrder: ['card'],
        // Apple Pay / Google Pay are card wallets and stay available.
        wallets: { applePay: 'auto', googlePay: 'auto' },
      });
      paymentElement.mount('#paymentElement');

      paymentElement.on('ready', () => {
        submitBtn.disabled = false;
      });
    } catch (err) {
      console.error('Checkout bootstrap failed:', err);
      showFatalError('Could not open checkout.', err.message || 'Please refresh and try again.');
    }
  }

  /* ── 3b. Promo code — Apply button ─────────────────────────
     Re-POSTs to /api/create-payment-intent with promo_code. On success,
     cancel the old PaymentIntent (fire-and-forget on the server) by
     dropping its id and swapping the client_secret, then re-mount the
     Payment Element so the amount shown by Apple Pay / Google Pay
     also updates. Card fields re-render; we announce that in advance. */
  const promoInput = document.getElementById('promoCodeInput');
  const promoApplyBtn = document.getElementById('promoCodeApply');
  const promoStatus = document.getElementById('promoCodeStatus');

  function setPromoStatus(msg, kind) {
    if (!promoStatus) return;
    if (!msg) {
      promoStatus.hidden = true;
      promoStatus.textContent = '';
      promoStatus.classList.remove('is-ok', 'is-err');
      return;
    }
    promoStatus.hidden = false;
    promoStatus.textContent = msg;
    promoStatus.classList.toggle('is-ok',  kind === 'ok');
    promoStatus.classList.toggle('is-err', kind === 'err');
  }

  function updateDiscountDisplay(pi) {
    const line = document.getElementById('summaryDiscountLine');
    const codeEl = document.getElementById('summaryDiscountCode');
    const amtEl = document.getElementById('summaryDiscountAmount');
    if (!line || !codeEl || !amtEl) return;
    if (pi && pi.promo_applied && pi.discount_cents > 0) {
      line.hidden = false;
      codeEl.textContent = pi.promo_code ? '(' + pi.promo_code + ')' : '';
      amtEl.textContent = '− ' + fmt(pi.discount_cents, pi.currency);
    } else {
      line.hidden = true;
    }
  }

  async function applyPromoCode() {
    if (!promoInput || !promoApplyBtn) return;
    // Send the raw value (trimmed) — the server tries the exact case
    // first, then UPPERCASE, so codes like "TESS PURCHASE" or lowercase
    // custom codes both match whatever Kate created in Stripe.
    const raw = (promoInput.value || '').trim();
    if (!raw) {
      setPromoStatus('Enter a code first.', 'err');
      return;
    }
    promoApplyBtn.disabled = true;
    const oldLabel = promoApplyBtn.textContent;
    promoApplyBtn.textContent = 'Applying…';
    setPromoStatus('', '');
    try {
      const res = await fetch('/api/create-payment-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({}, cart, { promo_code: raw, ship_to: pricedShipTo })),
      });
      const pi = await res.json();
      if (!res.ok) {
        setPromoStatus(pi.error || 'Could not apply code.', 'err');
        return;
      }
      if (pi.promo_rejected || !pi.promo_applied) {
        setPromoStatus("That code isn't valid.", 'err');
        return;
      }
      // Success — swap in the new PaymentIntent + remount Elements.
      currentPromoCode = pi.promo_code || raw;
      totalCents = pi.amount;
      currentPiId = pi.payment_intent_id;
      try { sessionStorage.setItem('vvCheckoutPI', pi.payment_intent_id); } catch (e) {}

      if (pi.items) reconcileBagPrices(pi.items);
      updateDiscountDisplay(pi);
      if (typeof pi.shipping === 'number') setText('summaryShipping', fmt(pi.shipping, pi.currency));
      setText('summaryTotal', fmt(totalCents, pi.currency));
      submitPriceEl.textContent = fmt(totalCents, pi.currency);
      setPromoStatus('Code applied — ' + fmt(pi.discount_cents, pi.currency) + ' off', 'ok');
      saveContact();

      // Rebuild the Elements against the new client_secret. The Payment
      // Element remount means wallets refresh to the new amount; the
      // Address Element is preserved because mount() replaces #addressElement
      // children, so we re-mount both for consistency.
      if (paymentElement) paymentElement.unmount();
      if (addressElement) addressElement.unmount();
      elements = stripe.elements({
        clientSecret: pi.client_secret,
        appearance: buildAppearance(),
        loader: 'auto',
      });
      addressElement = elements.create('address', {
        mode: 'shipping',
        allowedCountries: [
          'US', 'GB', 'CA', 'AU', 'NZ', 'IE', 'DE', 'FR', 'IT', 'ES',
          'NL', 'BE', 'AT', 'CH', 'SE', 'NO', 'DK', 'FI', 'PT', 'PL',
          'CZ', 'GR', 'HU', 'RO', 'BG', 'HR', 'SK', 'SI', 'LT', 'LV',
          'EE', 'LU', 'MT', 'CY', 'JP', 'KR', 'SG', 'HK', 'AE', 'SA',
          'QA', 'BH', 'KW', 'OM', 'IL', 'ZA', 'MX', 'BR', 'AR', 'CL',
          'CO', 'IN', 'MY', 'TH', 'PH', 'ID', 'VN', 'TW',
        ],
        fields: { phone: 'auto' },
      });
      addressElement.mount('#addressElement');
      watchAddress(addressElement);
      paymentElement = elements.create('payment', {
        layout: { type: 'tabs', defaultCollapsed: false },
        paymentMethodOrder: ['card'],
        wallets: { applePay: 'auto', googlePay: 'auto' },
      });
      paymentElement.mount('#paymentElement');
      paymentElement.on('ready', () => { submitBtn.disabled = false; });
    } catch (err) {
      console.error('Promo apply failed:', err);
      setPromoStatus('Could not apply code — please try again.', 'err');
    } finally {
      promoApplyBtn.disabled = false;
      promoApplyBtn.textContent = oldLabel;
    }
  }

  if (promoApplyBtn) promoApplyBtn.addEventListener('click', applyPromoCode);
  if (promoInput) {
    promoInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyPromoCode();
      }
    });
  }

  /* ── 4. Submit → confirmPayment ────────────────────────── */
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!stripe || !elements) return;

    hideError();

    const email = (emailInput.value || '').trim();
    if (!email) {
      showError('Please enter your email address.');
      emailInput.focus();
      return;
    }
    if (sourceBox && !selectedSource()) {
      showError('Please tell us how you heard about Velvet & Valor.');
      sourceBox.classList.add('is-invalid');
      const first = sourceBox.querySelector('input[name="heard_about_us"]');
      sourceBox.scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (first) first.focus({ preventScroll: true });
      return;
    }

    submitBtn.disabled = true;
    const originalLabel = submitBtn.querySelector('.checkout-submit-label').textContent;
    submitBtn.querySelector('.checkout-submit-label').textContent = 'Processing…';

    // Make sure print shipping matches the address before taking payment.
    if (hasPrints && addressElement) {
      try {
        const addr = await addressElement.getValue();
        const country = addr && addr.value && addr.value.address && addr.value.address.country;
        clearTimeout(shipTimer);
        await updateShipping(country);
        submitBtn.disabled = true;
      } catch (err) {
        showError(err.message || 'Could not update shipping. Please try again.');
        submitBtn.disabled = false;
        submitBtn.querySelector('.checkout-submit-label').textContent = originalLabel;
        return;
      }
    }

    const piId = currentPiId || (() => {
      try { return sessionStorage.getItem('vvCheckoutPI') || ''; } catch (e) { return ''; }
    })();
    if (sourceBox && piId) {
      try {
        await saveSource(piId);
      } catch (err) {
        showError(err.message);
        submitBtn.disabled = false;
        submitBtn.querySelector('.checkout-submit-label').textContent = originalLabel;
        return;
      }
    }
    // Their email choice belongs on the order; don't hold payment up for it.
    await Promise.race([saveContact(), new Promise((r) => setTimeout(r, 2500))]);
    const returnUrl = window.location.origin + '/order-success?payment_intent=' + encodeURIComponent(piId);

    const { error } = await stripe.confirmPayment({
      elements,
      confirmParams: {
        return_url: returnUrl,
        receipt_email: email,
      },
    });

    // Only reached if there's an immediate error. On success Stripe
    // redirects to return_url before this promise resolves.
    if (error) {
      showError(error.message || 'Payment could not be completed.');
      submitBtn.disabled = false;
      submitBtn.querySelector('.checkout-submit-label').textContent = originalLabel;
    }
  });

  /* ── Helpers ───────────────────────────────────────────── */
  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = false;
  }
  function hideError() {
    errorEl.textContent = '';
    errorEl.hidden = true;
  }
  function showFatalError(title, sub) {
    form.innerHTML =
      '<div class="checkout-fatal">' +
        '<h2>' + title + '</h2>' +
        '<p>' + sub + '</p>' +
        '<a href="/collections/iphone-cases" class="btn-primary" style="justify-content:center; margin-top: 16px; display: inline-flex;">Return to shop</a>' +
      '</div>';
  }

  /* Match the Stripe Elements appearance to V&V's dark navy theme. */
  function buildAppearance() {
    return {
      theme: 'flat',
      variables: {
        colorPrimary: '#1A9090',
        colorBackground: '#0C1E3A',
        colorText: '#FFFFFF',
        colorTextSecondary: 'rgba(255,255,255,0.72)',
        colorTextPlaceholder: 'rgba(255,255,255,0.35)',
        colorDanger: '#D97A73',
        fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        fontSizeBase: '15px',
        spacingUnit: '4px',
        borderRadius: '6px',
      },
      rules: {
        '.Input': {
          backgroundColor: '#071428',
          border: '1px solid rgba(212, 175, 55, 0.22)',
          color: '#FFFFFF',
          padding: '14px 14px',
        },
        '.Input:focus': {
          border: '1px solid #D4AF37',
          boxShadow: '0 0 0 3px rgba(212,175,55,0.15)',
        },
        '.Label': {
          color: '#FFFFFF',
          fontFamily: '"Inter", sans-serif',
          fontSize: '0.6875rem',
          fontWeight: '600',
          letterSpacing: '0.14em',
          textTransform: 'uppercase',
        },
        '.Tab': {
          backgroundColor: '#071428',
          border: '1px solid rgba(212, 175, 55, 0.22)',
          color: 'rgba(255,255,255,0.75)',
        },
        '.Tab--selected': {
          backgroundColor: 'rgba(212, 175, 55, 0.08)',
          border: '1px solid #D4AF37',
          color: '#FFFFFF',
        },
      },
    };
  }

  // Kick off
  bootstrap();
})();
