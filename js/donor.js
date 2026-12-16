/**
 * Lógica del Perfil del Donante:
 * - Catálogo con selector de cantidad y botón "Añadir"
 * - Carritos independientes por proveedor con botones flotantes grandes (contador + total)
 * - Ventana emergente "¿Finalizar donación o agregar más productos?"
 * - Consolidación en WhatsApp por proveedor
 * - Carga de comprobantes por cada proveedor usado + Pantalla de gratitud
 * - Compatibilidad total con iframe (oculta header, postMessage de altura)
 */
(function () {
  var PENDING_STORAGE_KEY = 'ICBF_PENDING_DONATIONS_V2';
  var LEGACY_PENDING_KEY = 'ICBF_LAST_PENDING_DONATION_V1';

  var state = {
    juguetes: [],
    campanaActiva: true,
    carts: {}, // { [providerId]: { proveedor_id, proveedor_nombre, items: [ { juguete_id, toy, cantidad } ] } }
    promptProviderId: null,
    checkoutProviderId: null,
    lastAnchorY: 20,
    currentIdempotencyKey: null,
    pendingDonations: [], // [ { code, token, data } ]
    activeLookup: null
  };

  var STATUS_LABELS = {
    PENDIENTE_PAGO: 'Pendiente Comprobante Pago',
    COMPROBANTE_CARGADO: 'Comprobante en revisión',
    VERIFICADA: 'Pago verificado',
    REQUIERE_NUEVO_COMPROBANTE: 'Requiere nuevo comprobante',
    CANCELADA: 'Cancelada'
  };

  // ==========================================================================
  // PERSISTENCIA SILENCIOSA EN SEGUNDO PLANO DE DONACIONES PENDIENTES
  // ==========================================================================

  function loadPendingDonationsBg() {
    var list = [];
    try {
      var raw = localStorage.getItem(PENDING_STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          list = parsed.filter(function (x) { return x && x.code && x.token && x.data; });
        }
      } else {
        var legacyRaw = localStorage.getItem(LEGACY_PENDING_KEY);
        if (legacyRaw) {
          var legacyObj = JSON.parse(legacyRaw);
          if (legacyObj && legacyObj.code && legacyObj.token && legacyObj.data) {
            list = [legacyObj];
          }
        }
      }
    } catch (e) {}
    return list;
  }

  function savePendingDonationsBg(list) {
    state.pendingDonations = list || [];
    try {
      if (state.pendingDonations.length > 0) {
        localStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify(state.pendingDonations));
      } else {
        localStorage.removeItem(PENDING_STORAGE_KEY);
      }
      localStorage.removeItem(LEGACY_PENDING_KEY);
    } catch (e) {}
  }

  function addPendingDonationBg(lookupObj) {
    var filtered = state.pendingDonations.filter(function (d) { return d.code !== lookupObj.code; });
    filtered.unshift(lookupObj);
    savePendingDonationsBg(filtered);
  }

  function removePendingDonationBg(code) {
    var filtered = state.pendingDonations.filter(function (d) { return d.code !== code; });
    savePendingDonationsBg(filtered);
  }

  // ==========================================================================
  // DETECCIÓN DE IFRAME Y SINCRONIZACIÓN DE ALTURA
  // ==========================================================================

  var notifyParentResize = function () {};

  function detectIsEmbedded() {
    try {
      return window.self !== window.top;
    } catch (e) {
      return true;
    }
  }

  function setupIframeSupport() {
    var isEmbedded = detectIsEmbedded();
    var headerEl = document.getElementById('siteHeader') || document.querySelector('header');

    if (isEmbedded) {
      document.documentElement.classList.add('is-embedded');
      document.body.classList.add('is-embedded');
      if (headerEl) {
        headerEl.style.display = 'none';
        headerEl.setAttribute('aria-hidden', 'true');
      }
    }

    var lastSentHeight = 0;

    function sendHeight() {
      if (!isEmbedded) return;
      try {
        var rootEl = document.getElementById('icbf-donaciones-app') || document.body;
        var rectHeight = Math.ceil(rootEl.getBoundingClientRect().height);

        ['addPromptModal', 'donateModal'].forEach(function (modalId) {
          var modal = document.getElementById(modalId);
          if (modal && !modal.classList.contains('hidden')) {
            var modalBox = modal.querySelector('.modal-box');
            if (modalBox) {
              var boxMarginTop = parseInt(modalBox.style.marginTop || '0', 10) || 0;
              var needed = Math.ceil(boxMarginTop + modalBox.getBoundingClientRect().height + 48);
              if (needed > rectHeight) rectHeight = needed;
            }
          }
        });

        var height = Math.max(360, rectHeight);
        if (Math.abs(height - lastSentHeight) > 2) {
          lastSentHeight = height;
          window.parent.postMessage({ type: 'ICBF_DONACIONES_RESIZE', height: height }, '*');
        }
      } catch (e) {}
    }

    notifyParentResize = sendHeight;

    if (typeof ResizeObserver !== 'undefined') {
      var ro = new ResizeObserver(sendHeight);
      var target = document.getElementById('icbf-donaciones-app') || document.body;
      ro.observe(target);
    }
    window.addEventListener('resize', sendHeight);
    window.addEventListener('load', sendHeight);
    setTimeout(sendHeight, 150);
  }

  function captureAnchorFromElement(el) {
    if (!el) return;
    try {
      var rootEl = document.getElementById('icbf-donaciones-app') || document.body;
      var rootRect = rootEl.getBoundingClientRect();
      var elRect = el.getBoundingClientRect();
      state.lastAnchorY = Math.max(12, Math.round(elRect.top - rootRect.top));
    } catch (e) {
      state.lastAnchorY = 16;
    }
  }

  function positionModalInFocus(modalId) {
    var modal = document.getElementById(modalId);
    if (!modal) return;
    var modalBox = modal.querySelector('.modal-box');
    if (!modalBox) return;

    if (detectIsEmbedded()) {
      var targetTop = Math.max(12, (state.lastAnchorY || 16) - 24);
      modalBox.style.marginTop = targetTop + 'px';
      setTimeout(function () {
        notifyParentResize();
        try {
          modalBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch (e) {}
      }, 40);
    } else {
      modalBox.style.marginTop = '0px';
    }
  }

  // ==========================================================================
  // UTILIDADES UI Y PESTAÑAS
  // ==========================================================================

  function showAlert(elId, message, type) {
    var el = document.getElementById(elId);
    if (!el) return;
    if (!message) {
      el.className = 'alert hidden';
      el.textContent = '';
      return;
    }
    el.className = 'alert alert-' + (type || 'info');
    el.textContent = message;
  }

  function switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
      if (btn.dataset.tab === 'receipt') {
        btn.classList.toggle('hidden', tabName === 'receipt');
      }
    });
    document.querySelectorAll('.view-section').forEach(function (sec) {
      sec.classList.toggle('active', sec.id === 'tab-' + tabName);
    });

    renderFloatingCartsDock();

    if (tabName === 'receipt') {
      document.getElementById('receiptMainCard').classList.remove('hidden');
      document.getElementById('receiptSuccessCard').classList.add('hidden');
      if (!state.activeLookup) {
        if (state.pendingDonations.length > 0) {
          openDirectReceiptUpload(state.pendingDonations[0]);
        } else {
          showManualLookupMode();
        }
      } else {
        renderPendingProvidersBar();
      }
    }
    setTimeout(notifyParentResize, 50);
  }

  // ==========================================================================
  // CATÁLOGO DE JUGUETES
  // ==========================================================================

  async function loadCatalog() {
    var loadingEl = document.getElementById('catalogLoading');
    var emptyEl = document.getElementById('catalogEmpty');
    var gridEl = document.getElementById('catalogGrid');

    showAlert('globalAlert', '');
    loadingEl.classList.remove('hidden');
    emptyEl.classList.add('hidden');
    gridEl.innerHTML = '';

    if (!ApiClient.isConfigured()) {
      loadingEl.classList.add('hidden');
      showAlert(
        'globalAlert',
        'Aún falta conectar tu Google Apps Script. Sigue documentation/GUIA_CONFIGURACION_GOOGLE.md y pega tu URL /exec en frontend/js/config.js.',
        'warning'
      );
      return;
    }

    try {
      var data = await ApiClient.get('getCatalog');
      state.juguetes = data.juguetes || [];
      state.campanaActiva = data.campana ? data.campana.activa !== false : true;

      if (data.campana && data.campana.nombre) {
        var titleEl = document.getElementById('campaignTitle');
        if (titleEl) titleEl.textContent = data.campana.nombre;
        document.title = data.campana.nombre;
      }
      if (data.campana && data.campana.politica_datos_texto) {
        document.getElementById('policyText').textContent = data.campana.politica_datos_texto;
      }
      if (!state.campanaActiva) {
        showAlert('globalAlert', 'La campaña se encuentra pausada temporalmente.', 'warning');
      }

      syncCartsWithLatestCatalog();
      renderCatalog();
      renderFloatingCartsDock();
    } catch (err) {
      showAlert('globalAlert', err.message, 'error');
    } finally {
      loadingEl.classList.add('hidden');
      setTimeout(notifyParentResize, 80);
    }
  }

  function getPrimaryToyImageUrl(toy) {
    if (toy && toy.imagen_drive_id) {
      return 'https://lh3.googleusercontent.com/d/' + encodeURIComponent(toy.imagen_drive_id) + '=w1000';
    }
    return (toy && toy.imagen_url) || 'assets/placeholder-toy.svg';
  }

  function buildImageFallbackAttr(driveId) {
    if (!driveId) {
      return "this.onerror=null;this.src='assets/placeholder-toy.svg';";
    }
    var idEnc = encodeURIComponent(driveId);
    return (
      "var step=Number(this.dataset.fbStep||0);" +
      "if(step===0){this.dataset.fbStep='1';this.src='https://drive.google.com/thumbnail?id=" + idEnc + "&sz=w1000';}" +
      "else if(step===1){this.dataset.fbStep='2';this.src='https://drive.google.com/uc?export=view&id=" + idEnc + "';}" +
      "else{this.onerror=null;this.src='assets/placeholder-toy.svg';}"
    );
  }

  function getToyProviderKey(toy) {
    return String(toy.proveedor_id || 'DEFAULT_PROVIDER').trim();
  }

  function getToyProviderName(toy) {
    return String(toy.proveedor_nombre || 'Juguetería').trim();
  }

  function hasMultipleProvidersInCatalog() {
    var seen = {};
    var count = 0;
    state.juguetes.forEach(function (t) {
      var k = getToyProviderKey(t);
      if (!seen[k]) {
        seen[k] = true;
        count++;
      }
    });
    return count > 1;
  }

  function renderCatalog() {
    var gridEl = document.getElementById('catalogGrid');
    var emptyEl = document.getElementById('catalogEmpty');
    var filtered = state.juguetes;

    if (filtered.length === 0) {
      gridEl.innerHTML = '';
      emptyEl.classList.remove('hidden');
      return;
    }

    var showProviderBadge = hasMultipleProvidersInCatalog();
    emptyEl.classList.add('hidden');
    gridEl.innerHTML = filtered
      .map(function (toy) {
        var available = Number(toy.cantidad_disponible || 0);
        var isOut = available <= 0 || !state.campanaActiva;
        var imgSrc = getPrimaryToyImageUrl(toy);

        return (
          '<article class="toy-card" data-toy-id="' + ApiClient.escapeHtml(toy.juguete_id) + '">' +
            '<div class="toy-photo-wrap">' +
              '<img class="toy-photo" loading="lazy" referrerpolicy="no-referrer" src="' + ApiClient.escapeHtml(imgSrc) + '" alt="' + ApiClient.escapeHtml(toy.nombre) + '" onerror="' + buildImageFallbackAttr(toy.imagen_drive_id) + '" />' +
            '</div>' +
            '<div class="toy-body">' +
              '<div class="toy-badges-row">' +
                '<span class="stock-badge ' + (available <= 0 ? 'out' : '') + '">' +
                  (available > 0 ? 'Disponibles: ' + available : 'Agotado') +
                '</span>' +
                (showProviderBadge && toy.proveedor_nombre
                  ? '<span class="toy-provider-pill">' + ApiClient.escapeHtml(toy.proveedor_nombre) + '</span>'
                  : '') +
              '</div>' +
              '<h3 class="toy-name">' + ApiClient.escapeHtml(toy.nombre) + '</h3>' +
              (toy.descripcion ? '<p class="toy-desc">' + ApiClient.escapeHtml(toy.descripcion) + '</p>' : '') +
              '<div class="toy-price js-toy-price">' + ApiClient.formatCop(toy.valor) + ' <small>COP</small></div>' +
              '<div class="toy-actions">' +
                '<div class="qty-control" aria-label="Cantidad a añadir">' +
                  '<button type="button" class="qty-btn js-qty-minus" ' + (isOut ? 'disabled' : '') + ' aria-label="Disminuir cantidad">−</button>' +
                  '<input type="number" class="qty-input js-qty-input" value="1" min="1" max="' + Math.max(1, available) + '" ' + (isOut ? 'disabled' : '') + ' aria-label="Cantidad" />' +
                  '<button type="button" class="qty-btn js-qty-plus" ' + (isOut ? 'disabled' : '') + ' aria-label="Aumentar cantidad">+</button>' +
                '</div>' +
                '<button type="button" class="btn btn-primary btn-donate js-add-cart-btn" ' + (isOut ? 'disabled' : '') + '>' +
                  (available > 0 ? 'Añadir' : 'Agotado') +
                '</button>' +
              '</div>' +
            '</div>' +
          '</article>'
        );
      })
      .join('');
  }

  function updateCardDisplayedPrice(card, toy, qty) {
    var priceEl = card.querySelector('.js-toy-price');
    if (!priceEl) return;
    var unitVal = Number(toy.valor || 0);
    var totalVal = unitVal * qty;
    if (qty > 1) {
      priceEl.innerHTML =
        ApiClient.formatCop(totalVal) +
        ' <small>COP</small>' +
        '<span class="toy-unit-note">' + qty + ' × ' + ApiClient.formatCop(unitVal) + ' c/u</span>';
    } else {
      priceEl.innerHTML = ApiClient.formatCop(unitVal) + ' <small>COP</small>';
    }
  }

  function handleCatalogClick(e) {
    var card = e.target.closest('.toy-card');
    if (!card) return;

    var toyId = card.dataset.toyId;
    var toy = state.juguetes.find(function (t) { return t.juguete_id === toyId; });
    if (!toy) return;

    var qtyInput = card.querySelector('.js-qty-input');
    var maxQty = Math.max(1, Number(toy.cantidad_disponible || 1));

    if (e.target.classList.contains('js-qty-minus')) {
      var valM = Math.max(1, (parseInt(qtyInput.value, 10) || 1) - 1);
      qtyInput.value = valM;
      updateCardDisplayedPrice(card, toy, valM);
      return;
    }

    if (e.target.classList.contains('js-qty-plus')) {
      var valP = Math.min(maxQty, (parseInt(qtyInput.value, 10) || 1) + 1);
      qtyInput.value = valP;
      updateCardDisplayedPrice(card, toy, valP);
      return;
    }

    if (e.target.classList.contains('js-add-cart-btn')) {
      captureAnchorFromElement(card);
      var qty = parseInt(qtyInput.value, 10) || 1;
      qty = Math.max(1, Math.min(maxQty, qty));
      qtyInput.value = 1;
      updateCardDisplayedPrice(card, toy, 1);
      addToProviderCart(toy, qty);
    }
  }

  function handleCatalogInput(e) {
    if (!e.target.classList.contains('js-qty-input')) return;
    var card = e.target.closest('.toy-card');
    if (!card) return;
    var toy = state.juguetes.find(function (t) { return t.juguete_id === card.dataset.toyId; });
    if (!toy) return;
    var maxQty = Math.max(1, Number(toy.cantidad_disponible || 1));
    var qty = parseInt(e.target.value, 10);
    if (isNaN(qty) || qty < 1) qty = 1;
    if (qty > maxQty) {
      qty = maxQty;
      e.target.value = qty;
    }
    updateCardDisplayedPrice(card, toy, qty);
  }

  // ==========================================================================
  // CARRITOS INDEPENDIENTES POR PROVEEDOR + BOTONES FLOTANTES
  // ==========================================================================

  function syncCartsWithLatestCatalog() {
    Object.keys(state.carts).forEach(function (provId) {
      var cart = state.carts[provId];
      cart.items = cart.items
        .map(function (entry) {
          var fresh = state.juguetes.find(function (t) { return t.juguete_id === entry.juguete_id; });
          if (!fresh || Number(fresh.cantidad_disponible || 0) <= 0) return null;
          return {
            juguete_id: fresh.juguete_id,
            toy: fresh,
            cantidad: Math.min(entry.cantidad, Number(fresh.cantidad_disponible))
          };
        })
        .filter(Boolean);
      if (cart.items.length === 0) {
        delete state.carts[provId];
      }
    });
  }

  function getCartTotals(cart) {
    var totalUnits = 0;
    var totalValue = 0;
    if (!cart || !cart.items) return { totalUnits: 0, totalValue: 0 };
    cart.items.forEach(function (it) {
      totalUnits += Number(it.cantidad || 0);
      totalValue += Number(it.toy.valor || 0) * Number(it.cantidad || 0);
    });
    return { totalUnits: totalUnits, totalValue: totalValue };
  }

  function addToProviderCart(toy, qty) {
    var provId = getToyProviderKey(toy);
    var provName = getToyProviderName(toy);
    var maxAvail = Math.max(0, Number(toy.cantidad_disponible || 0));
    if (maxAvail <= 0) return;

    if (!state.carts[provId]) {
      state.carts[provId] = {
        proveedor_id: provId,
        proveedor_nombre: provName,
        items: []
      };
    }

    var cart = state.carts[provId];
    var existing = cart.items.find(function (it) { return it.juguete_id === toy.juguete_id; });
    if (existing) {
      existing.cantidad = Math.min(maxAvail, existing.cantidad + qty);
      existing.toy = toy;
    } else {
      cart.items.push({
        juguete_id: toy.juguete_id,
        toy: toy,
        cantidad: Math.min(maxAvail, qty)
      });
    }

    renderFloatingCartsDock();
    openAddPromptModal(provId, toy, qty);
  }

  function renderFloatingCartsDock() {
    var dock = document.getElementById('floatingCartsDock');
    if (!dock) return;

    var isCatalogActive = document.getElementById('tab-catalog').classList.contains('active');
    var providerIds = Object.keys(state.carts).filter(function (pid) {
      return state.carts[pid] && state.carts[pid].items.length > 0;
    });

    if (!isCatalogActive || providerIds.length === 0) {
      dock.innerHTML = '';
      dock.classList.add('hidden');
      setTimeout(notifyParentResize, 40);
      return;
    }

    var cartSvg =
      '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
        '<circle cx="9" cy="21" r="1"></circle>' +
        '<circle cx="20" cy="21" r="1"></circle>' +
        '<path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path>' +
      '</svg>';

    dock.innerHTML = providerIds
      .map(function (pid) {
        var cart = state.carts[pid];
        var totals = getCartTotals(cart);
        return (
          '<button type="button" class="floating-cart-btn js-open-provider-cart" data-provider-id="' + ApiClient.escapeHtml(pid) + '">' +
            '<span class="floating-cart-icon">' +
              cartSvg +
              '<span class="floating-cart-count">' + totals.totalUnits + '</span>' +
            '</span>' +
            '<span class="floating-cart-info">' +
              '<span class="floating-cart-provider">Carrito · ' + ApiClient.escapeHtml(cart.proveedor_nombre) + '</span>' +
              '<span class="floating-cart-total">' + ApiClient.formatCop(totals.totalValue) + ' COP</span>' +
              '<span class="floating-cart-cta">Toca aquí para finalizar donación</span>' +
            '</span>' +
          '</button>'
        );
      })
      .join('');

    dock.classList.remove('hidden');
    setTimeout(notifyParentResize, 40);
  }

  // ==========================================================================
  // MODAL RÁPIDO: ¿FINALIZAR DONACIÓN O AGREGAR MÁS PRODUCTOS?
  // ==========================================================================

  function openAddPromptModal(providerId, addedToy, addedQty) {
    var cart = state.carts[providerId];
    if (!cart) return;

    state.promptProviderId = providerId;
    var totals = getCartTotals(cart);

    var photo = document.getElementById('promptToyPhoto');
    photo.referrerPolicy = 'no-referrer';
    photo.src = getPrimaryToyImageUrl(addedToy);
    photo.onerror = function () { photo.src = 'assets/placeholder-toy.svg'; };

    document.getElementById('promptToyName').textContent = addedToy.nombre + ' (×' + addedQty + ')';
    document.getElementById('promptProviderLabel').textContent = 'Carrito de: ' + cart.proveedor_nombre;
    document.getElementById('promptCartTotals').textContent =
      'En este carrito: ' + totals.totalUnits + ' producto(s) · ' + ApiClient.formatCop(totals.totalValue) + ' COP';

    document.getElementById('addPromptModal').classList.remove('hidden');
    positionModalInFocus('addPromptModal');
  }

  function closeAddPromptModal() {
    document.getElementById('addPromptModal').classList.add('hidden');
    setTimeout(notifyParentResize, 50);
  }

  // ==========================================================================
  // MODAL DE CHECKOUT CONSOLIDADO POR PROVEEDOR
  // ==========================================================================

  function openCheckoutModal(providerId) {
    var cart = state.carts[providerId];
    if (!cart || cart.items.length === 0) return;

    state.checkoutProviderId = providerId;
    state.currentIdempotencyKey = ApiClient.generateUuid();
    showAlert('modalAlert', '');

    document.getElementById('donateModalTitle').textContent = 'Finalizar donación';
    document.getElementById('cartModalProviderTag').textContent = 'Proveedor: ' + cart.proveedor_nombre;

    var submitBtn = document.getElementById('confirmDonateBtn');
    submitBtn.textContent = 'Ir a Whatsapp de ' + cart.proveedor_nombre + ' para finalizar compra';

    renderCheckoutCartItems();
    document.getElementById('donateModal').classList.remove('hidden');
    positionModalInFocus('donateModal');
  }

  function closeDonateModal() {
    document.getElementById('donateModal').classList.add('hidden');
    setTimeout(notifyParentResize, 50);
  }

  function renderCheckoutCartItems() {
    var cart = state.carts[state.checkoutProviderId];
    var listEl = document.getElementById('cartItemsList');
    var totalEl = document.getElementById('modalCartGrandTotal');

    if (!cart || cart.items.length === 0) {
      closeDonateModal();
      renderFloatingCartsDock();
      return;
    }

    var totals = getCartTotals(cart);
    totalEl.textContent = ApiClient.formatCop(totals.totalValue) + ' COP';

    listEl.innerHTML = cart.items
      .map(function (entry) {
        var img = getPrimaryToyImageUrl(entry.toy);
        var subtotal = Number(entry.toy.valor || 0) * Number(entry.cantidad || 0);
        return (
          '<div class="cart-item-row" data-toy-id="' + ApiClient.escapeHtml(entry.juguete_id) + '">' +
            '<img class="cart-item-thumb" referrerpolicy="no-referrer" src="' + ApiClient.escapeHtml(img) + '" alt="" onerror="this.onerror=null;this.src=\'assets/placeholder-toy.svg\';" />' +
            '<div class="cart-item-meta">' +
              '<div class="cart-item-name">' + ApiClient.escapeHtml(entry.toy.nombre) + '</div>' +
              '<div class="cart-item-sub">' + entry.cantidad + ' × ' + ApiClient.formatCop(entry.toy.valor) + ' = <strong>' + ApiClient.formatCop(subtotal) + '</strong></div>' +
            '</div>' +
            '<div class="cart-item-controls">' +
              '<button type="button" class="cart-mini-btn js-cart-minus" aria-label="Restar">−</button>' +
              '<button type="button" class="cart-mini-btn js-cart-plus" aria-label="Sumar">+</button>' +
              '<button type="button" class="cart-mini-btn cart-mini-remove js-cart-remove" aria-label="Quitar">&times;</button>' +
            '</div>' +
          '</div>'
        );
      })
      .join('');
  }

  function handleCheckoutCartListClick(e) {
    var row = e.target.closest('.cart-item-row');
    if (!row) return;
    var cart = state.carts[state.checkoutProviderId];
    if (!cart) return;

    var toyId = row.dataset.toyId;
    var idx = cart.items.findIndex(function (it) { return it.juguete_id === toyId; });
    if (idx === -1) return;

    var entry = cart.items[idx];
    var maxAvail = Math.max(1, Number(entry.toy.cantidad_disponible || 1));

    if (e.target.classList.contains('js-cart-minus')) {
      if (entry.cantidad > 1) {
        entry.cantidad -= 1;
      } else {
        cart.items.splice(idx, 1);
      }
    } else if (e.target.classList.contains('js-cart-plus')) {
      entry.cantidad = Math.min(maxAvail, entry.cantidad + 1);
    } else if (e.target.classList.contains('js-cart-remove')) {
      cart.items.splice(idx, 1);
    } else {
      return;
    }

    if (cart.items.length === 0) {
      delete state.carts[state.checkoutProviderId];
    }
    state.currentIdempotencyKey = ApiClient.generateUuid();
    renderFloatingCartsDock();
    renderCheckoutCartItems();
  }

  async function handleDonateSubmit(e) {
    e.preventDefault();
    var cart = state.carts[state.checkoutProviderId];
    if (!cart || cart.items.length === 0) return;

    var providerName = cart.proveedor_nombre;
    var submitBtn = document.getElementById('confirmDonateBtn');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Registrando donación...';
    showAlert('modalAlert', '');

    try {
      var itemsPayload = cart.items.map(function (entry) {
        return {
          juguete_id: entry.juguete_id,
          cantidad: entry.cantidad
        };
      });

      var payload = {
        items: itemsPayload,
        // Compatibilidad si hubiera 1 solo juguete
        juguete_id: itemsPayload[0].juguete_id,
        cantidad: itemsPayload[0].cantidad,
        donante_nombre: document.getElementById('donorName').value.trim(),
        donante_celular: document.getElementById('donorPhone').value.trim(),
        donante_email: document.getElementById('donorEmail').value.trim(),
        acepta_politica_datos: document.getElementById('acceptPolicy').checked,
        website: document.getElementById('honeypotField').value,
        idempotency_key: state.currentIdempotencyKey
      };

      var result = await ApiClient.post('createDonation', payload);

      // Descontar stock local en memoria para todos los artículos del carrito
      cart.items.forEach(function (entry) {
        entry.toy.cantidad_disponible = Math.max(
          0,
          Number(entry.toy.cantidad_disponible || 0) - entry.cantidad
        );
      });

      var totals = getCartTotals(cart);
      var summaryLabel = cart.items.length === 1
        ? cart.items[0].toy.nombre
        : cart.items.map(function (it) { return it.toy.nombre + ' (×' + it.cantidad + ')'; }).join(' | ');

      var directLookup = {
        code: result.donacion_id,
        token: result.tracking_token,
        data: {
          donacion_id: result.donacion_id,
          donante_nombre: result.resumen ? result.resumen.donante_nombre : payload.donante_nombre,
          juguete_nombre: result.resumen ? result.resumen.juguete_nombre : summaryLabel,
          proveedor_nombre: (result.resumen && result.resumen.proveedor_nombre) || providerName,
          cantidad: result.resumen ? result.resumen.cantidad : totals.totalUnits,
          total: result.resumen ? result.resumen.total : totals.totalValue,
          estado: result.estado || 'PENDIENTE_PAGO',
          tiene_comprobante: false,
          observaciones_admin: '',
          whatsapp_url: result.whatsapp_url
        }
      };

      // Vaciar UNICAMENTE el carrito de este proveedor (si hay otros proveedores, sus carritos siguen intactos)
      delete state.carts[state.checkoutProviderId];
      addPendingDonationBg(directLookup);

      renderCatalog();
      renderFloatingCartsDock();
      closeDonateModal();

      switchTab('receipt');
      openDirectReceiptUpload(directLookup);
      window.scrollTo({ top: 0, behavior: 'smooth' });

      // Abrir WhatsApp del proveedor en nueva pestaña (compatible con iframe)
      window.open(result.whatsapp_url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showAlert('modalAlert', err.message, 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Ir a Whatsapp de ' + providerName + ' para finalizar compra';
    }
  }

  // ==========================================================================
  // CARGA DE COMPROBANTES POR PROVEEDOR + PANTALLA DE GRATITUD
  // ==========================================================================

  function showManualLookupMode() {
    state.activeLookup = null;
    document.getElementById('receiptLookupSection').classList.remove('hidden');
    document.getElementById('receiptSimpleSubtitle').classList.add('hidden');
    document.getElementById('pendingProvidersBar').classList.add('hidden');
    document.getElementById('useOtherDonationBtn').classList.add('hidden');
    document.getElementById('donationDetailBox').classList.add('hidden');
    showAlert('receiptAlert', '');
  }

  function renderPendingProvidersBar() {
    var bar = document.getElementById('pendingProvidersBar');
    if (!bar) return;

    if (state.pendingDonations.length <= 1) {
      bar.innerHTML = '';
      bar.classList.add('hidden');
      return;
    }

    var activeCode = state.activeLookup ? state.activeLookup.code : '';
    bar.innerHTML = state.pendingDonations
      .map(function (item) {
        var provLabel = (item.data && item.data.proveedor_nombre) || item.code;
        var totalLabel = ApiClient.formatCop(item.data ? item.data.total : 0);
        var isActive = item.code === activeCode;
        return (
          '<button type="button" class="pending-prov-pill ' + (isActive ? 'active' : '') + '" data-pending-code="' + ApiClient.escapeHtml(item.code) + '">' +
            ApiClient.escapeHtml(provLabel) + ' · ' + totalLabel +
          '</button>'
        );
      })
      .join('');
    bar.classList.remove('hidden');
  }

  function openDirectReceiptUpload(lookupObj) {
    state.activeLookup = lookupObj;
    document.getElementById('receiptLookupSection').classList.add('hidden');
    document.getElementById('receiptSimpleSubtitle').classList.remove('hidden');
    document.getElementById('useOtherDonationBtn').classList.remove('hidden');
    document.getElementById('receiptMainCard').classList.remove('hidden');
    document.getElementById('receiptSuccessCard').classList.add('hidden');
    showAlert('receiptAlert', '');
    renderPendingProvidersBar();
    renderDonationDetail(lookupObj.data);
  }

  async function lookupDonation(code, token) {
    var btn = document.getElementById('lookupBtn');
    var detailBox = document.getElementById('donationDetailBox');
    showAlert('receiptAlert', '');
    detailBox.classList.add('hidden');

    btn.disabled = true;
    btn.textContent = 'Buscando...';

    try {
      var data = await ApiClient.post('getDonationStatus', {
        donacion_id: code,
        tracking_token: token
      });
      state.activeLookup = { code: data.donacion_id, token: token, data: data };
      renderDonationDetail(data);
    } catch (err) {
      showAlert('receiptAlert', err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Consultar donación';
    }
  }

  function renderDonationDetail(data) {
    document.getElementById('detailCode').textContent =
      data.proveedor_nombre ? data.donacion_id + ' · ' + data.proveedor_nombre : data.donacion_id;
    var statusEl = document.getElementById('detailStatus');
    statusEl.textContent = STATUS_LABELS[data.estado] || data.estado;
    statusEl.className = 'status-pill status-' + data.estado;

    document.getElementById('detailDonor').textContent = data.donante_nombre;
    var isMulti = String(data.juguete_nombre || '').indexOf(' | ') !== -1;
    document.getElementById('detailToy').textContent = isMulti
      ? data.juguete_nombre
      : data.juguete_nombre + ' (×' + data.cantidad + ')';
    document.getElementById('detailTotal').textContent = ApiClient.formatCop(data.total) + ' COP';

    var waBtn = document.getElementById('detailWhatsappLink');
    waBtn.href = data.whatsapp_url;
    waBtn.textContent = data.proveedor_nombre
      ? 'Abrir WhatsApp de ' + data.proveedor_nombre
      : 'Abrir WhatsApp de la juguetería';

    var obsWrap = document.getElementById('detailObsWrap');
    if (data.observaciones_admin) {
      document.getElementById('detailObs').textContent = data.observaciones_admin;
      obsWrap.classList.remove('hidden');
    } else {
      obsWrap.classList.add('hidden');
    }

    var recWrap = document.getElementById('detailReceiptWrap');
    if (data.tiene_comprobante) {
      document.getElementById('detailReceiptName').textContent =
        data.comprobante_nombre + ' (' + ApiClient.formatDate(data.fecha_comprobante) + ')';
      recWrap.classList.remove('hidden');
    } else {
      recWrap.classList.add('hidden');
    }

    var canUpload = data.estado !== 'VERIFICADA' && data.estado !== 'CANCELADA';
    document.getElementById('uploadFormWrap').classList.toggle('hidden', !canUpload);

    document.getElementById('donationDetailBox').classList.remove('hidden');
    setTimeout(notifyParentResize, 50);
  }

  async function handleUploadReceipt(e) {
    e.preventDefault();
    if (!state.activeLookup) return;

    var fileInput = document.getElementById('receiptFile');
    var file = fileInput.files && fileInput.files[0];
    if (!file) {
      showAlert('receiptAlert', 'Selecciona un archivo de comprobante primero.', 'error');
      return;
    }

    var btn = document.getElementById('uploadReceiptBtn');
    btn.disabled = true;
    btn.textContent = 'Optimizando y subiendo comprobante...';
    showAlert('receiptAlert', '');

    try {
      var prepared = await ImageUtils.prepareFileForUpload(file, { allowPdf: true });
      var res = await ApiClient.post('uploadReceipt', {
        donacion_id: state.activeLookup.code,
        tracking_token: state.activeLookup.token,
        file_name: prepared.fileName,
        file_base64: prepared.base64
      });

      var completedData = state.activeLookup.data;
      fileInput.value = '';
      document.getElementById('receiptPreview').classList.add('hidden');
      removePendingDonationBg(state.activeLookup.code);
      state.activeLookup = null;
      showReceiptThankYou(completedData, res);
    } catch (err) {
      showAlert('receiptAlert', err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Enviar comprobante de pago';
    }
  }

  function showReceiptThankYou(donationData, uploadRes) {
    var donorName = (donationData && donationData.donante_nombre) || 'donante';
    document.getElementById('thankYouDonorName').textContent = donorName;

    var isMulti = String(donationData.juguete_nombre || '').indexOf(' | ') !== -1;
    var summaryHtml =
      '<div><strong>Código de donación:</strong> ' + ApiClient.escapeHtml(uploadRes.donacion_id || donationData.donacion_id) + '</div>' +
      (donationData.proveedor_nombre
        ? '<div><strong>Proveedor:</strong> ' + ApiClient.escapeHtml(donationData.proveedor_nombre) + '</div>'
        : '') +
      '<div><strong>Juguete(s):</strong> ' + ApiClient.escapeHtml(isMulti ? donationData.juguete_nombre : donationData.juguete_nombre + ' (×' + donationData.cantidad + ')') + '</div>' +
      '<div><strong>Total donado:</strong> ' + ApiClient.formatCop(donationData.total) + ' COP</div>' +
      '<div><strong>Estado:</strong> <span class="status-pill status-COMPROBANTE_CARGADO">Comprobante recibido</span></div>';

    document.getElementById('thankYouSummary').innerHTML = summaryHtml;

    var nextBtn = document.getElementById('thankYouNextReceiptBtn');
    var backBtn = document.getElementById('thankYouBackBtn');
    if (state.pendingDonations.length > 0) {
      var nextProv = state.pendingDonations[0].data.proveedor_nombre || 'siguiente proveedor';
      nextBtn.textContent = 'Subir comprobante de ' + nextProv;
      nextBtn.classList.remove('hidden');
      backBtn.classList.remove('btn-primary');
      backBtn.classList.add('btn-secondary');
    } else {
      nextBtn.classList.add('hidden');
      backBtn.classList.remove('btn-secondary');
      backBtn.classList.add('btn-primary');
    }

    document.getElementById('receiptMainCard').classList.add('hidden');
    document.getElementById('receiptSuccessCard').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(notifyParentResize, 50);
  }

  function handleBackToCatalogFromThankYou() {
    state.activeLookup = null;
    document.getElementById('lookupCode').value = '';
    document.getElementById('lookupToken').value = '';
    document.getElementById('donationDetailBox').classList.add('hidden');
    showAlert('receiptAlert', '');
    document.getElementById('receiptSuccessCard').classList.add('hidden');
    document.getElementById('receiptMainCard').classList.remove('hidden');
    switchTab('catalog');
    loadCatalog();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ==========================================================================
  // EVENTOS
  // ==========================================================================

  function bindEvents() {
    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchTab(btn.dataset.tab);
      });
    });

    document.getElementById('catalogGrid').addEventListener('click', handleCatalogClick);
    document.getElementById('catalogGrid').addEventListener('input', handleCatalogInput);

    // Dock de botones flotantes por proveedor
    document.getElementById('floatingCartsDock').addEventListener('click', function (e) {
      var btn = e.target.closest('.js-open-provider-cart');
      if (!btn) return;
      captureAnchorFromElement(btn);
      openCheckoutModal(btn.dataset.providerId);
    });

    // Modal rapido al añadir juguete
    document.getElementById('closeAddPromptModal').addEventListener('click', closeAddPromptModal);
    document.getElementById('promptContinueBtn').addEventListener('click', closeAddPromptModal);
    document.getElementById('promptFinishBtn').addEventListener('click', function () {
      var pid = state.promptProviderId;
      closeAddPromptModal();
      if (pid) openCheckoutModal(pid);
    });

    // Modal de carrito y checkout
    document.getElementById('closeDonateModal').addEventListener('click', closeDonateModal);
    document.getElementById('cancelDonateBtn').addEventListener('click', closeDonateModal);
    document.getElementById('cartItemsList').addEventListener('click', handleCheckoutCartListClick);
    document.getElementById('donateForm').addEventListener('submit', handleDonateSubmit);

    // Selector de proveedores pendientes de comprobante
    document.getElementById('pendingProvidersBar').addEventListener('click', function (e) {
      var pill = e.target.closest('.pending-prov-pill');
      if (!pill) return;
      var found = state.pendingDonations.find(function (d) { return d.code === pill.dataset.pendingCode; });
      if (found) openDirectReceiptUpload(found);
    });

    document.getElementById('useOtherDonationBtn').addEventListener('click', function () {
      showManualLookupMode();
    });

    document.getElementById('lookupForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var code = document.getElementById('lookupCode').value.trim().toUpperCase();
      var token = document.getElementById('lookupToken').value.trim();
      lookupDonation(code, token);
    });

    document.getElementById('receiptFile').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      var preview = document.getElementById('receiptPreview');
      if (file && file.type.indexOf('image/') === 0) {
        preview.src = URL.createObjectURL(file);
        preview.classList.remove('hidden');
      } else {
        preview.classList.add('hidden');
      }
      setTimeout(notifyParentResize, 50);
    });

    document.getElementById('uploadReceiptForm').addEventListener('submit', handleUploadReceipt);
    document.getElementById('thankYouBackBtn').addEventListener('click', handleBackToCatalogFromThankYou);
    document.getElementById('thankYouNextReceiptBtn').addEventListener('click', function () {
      if (state.pendingDonations.length > 0) {
        openDirectReceiptUpload(state.pendingDonations[0]);
      } else {
        handleBackToCatalogFromThankYou();
      }
    });
  }

  function checkUrlParams() {
    var params = new URLSearchParams(window.location.search);
    var code = params.get('codigo');
    var token = params.get('token');
    if (code && token) {
      switchTab('receipt');
      document.getElementById('lookupCode').value = code;
      document.getElementById('lookupToken').value = token;
      if (ApiClient.isConfigured()) {
        lookupDonation(code, token);
      }
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    state.pendingDonations = loadPendingDonationsBg();
    setupIframeSupport();
    bindEvents();
    loadCatalog();
    checkUrlParams();
  });
})();
