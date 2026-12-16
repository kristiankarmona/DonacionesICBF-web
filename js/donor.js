/**
 * Lógica del Perfil del Donante (Catálogo, Cantidad, Donar -> WhatsApp y Subir Comprobante)
 */
(function () {
  var PENDING_STORAGE_KEY = 'ICBF_LAST_PENDING_DONATION_V1';

  var state = {
    juguetes: [],
    campanaActiva: true,
    selectedToy: null,
    selectedQty: 1,
    currentIdempotencyKey: null,
    lastCreatedDonation: null,
    activeLookup: null
  };

  function savePendingDonationBg(lookupObj) {
    try {
      localStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify(lookupObj));
    } catch (e) {}
  }

  function loadPendingDonationBg() {
    try {
      var raw = localStorage.getItem(PENDING_STORAGE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (parsed && parsed.code && parsed.token && parsed.data) {
        return parsed;
      }
    } catch (e) {}
    return null;
  }

  function clearPendingDonationBg() {
    try {
      localStorage.removeItem(PENDING_STORAGE_KEY);
    } catch (e) {}
  }

  var STATUS_LABELS = {
    PENDIENTE_PAGO: 'Pendiente Comprobante Pago',
    COMPROBANTE_CARGADO: 'Comprobante en revisión',
    VERIFICADA: 'Pago verificado',
    REQUIERE_NUEVO_COMPROBANTE: 'Requiere nuevo comprobante',
    CANCELADA: 'Cancelada'
  };

  // Detectar si corre dentro de un iframe (window.self !== window.top),
  // ocultar el header y sincronizar altura responsiva con la pagina padre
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
        var modal = document.getElementById('donateModal');
        if (modal && !modal.classList.contains('hidden')) {
          var modalBox = modal.querySelector('.modal-box');
          if (modalBox) {
            var modalNeeded = Math.ceil(modalBox.getBoundingClientRect().height + 64);
            if (modalNeeded > rectHeight) rectHeight = modalNeeded;
          }
        }
        var height = Math.max(360, rectHeight);
        if (Math.abs(height - lastSentHeight) > 2) {
          lastSentHeight = height;
          window.parent.postMessage({ type: 'ICBF_DONACIONES_RESIZE', height: height }, '*');
        }
      } catch (e) {
        // Ignorar si el padre restringe postMessage
      }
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
    if (tabName === 'receipt') {
      document.getElementById('receiptMainCard').classList.remove('hidden');
      document.getElementById('receiptSuccessCard').classList.add('hidden');
      if (!state.activeLookup) {
        var saved = loadPendingDonationBg();
        if (saved) {
          openDirectReceiptUpload(saved);
        } else {
          showManualLookupMode();
        }
      }
    }
  }

  function showManualLookupMode() {
    state.activeLookup = null;
    document.getElementById('receiptLookupSection').classList.remove('hidden');
    document.getElementById('receiptSimpleSubtitle').classList.add('hidden');
    document.getElementById('useOtherDonationBtn').classList.add('hidden');
    document.getElementById('donationDetailBox').classList.add('hidden');
    showAlert('receiptAlert', '');
  }

  function openDirectReceiptUpload(lookupObj) {
    state.activeLookup = lookupObj;
    document.getElementById('receiptLookupSection').classList.add('hidden');
    document.getElementById('receiptSimpleSubtitle').classList.remove('hidden');
    document.getElementById('useOtherDonationBtn').classList.remove('hidden');
    document.getElementById('receiptMainCard').classList.remove('hidden');
    document.getElementById('receiptSuccessCard').classList.add('hidden');
    showAlert('receiptAlert', '');
    renderDonationDetail(lookupObj.data);
  }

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
        document.getElementById('campaignTitle').textContent = data.campana.nombre;
        document.title = data.campana.nombre;
      }
      if (data.campana && data.campana.politica_datos_texto) {
        document.getElementById('policyText').textContent = data.campana.politica_datos_texto;
      }
      if (!state.campanaActiva) {
        showAlert('globalAlert', 'La campaña se encuentra pausada temporalmente.', 'warning');
      }

      renderCatalog();
    } catch (err) {
      showAlert('globalAlert', err.message, 'error');
    } finally {
      loadingEl.classList.add('hidden');
    }
  }

  function getPrimaryToyImageUrl(toy) {
    if (toy.imagen_drive_id) {
      return 'https://lh3.googleusercontent.com/d/' + encodeURIComponent(toy.imagen_drive_id) + '=w1000';
    }
    return toy.imagen_url || 'assets/placeholder-toy.svg';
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

  function renderCatalog() {
    var gridEl = document.getElementById('catalogGrid');
    var emptyEl = document.getElementById('catalogEmpty');
    var query = (document.getElementById('searchInput').value || '').trim().toLowerCase();

    var filtered = state.juguetes.filter(function (toy) {
      if (!query) return true;
      return (
        String(toy.nombre || '').toLowerCase().indexOf(query) !== -1 ||
        String(toy.descripcion || '').toLowerCase().indexOf(query) !== -1
      );
    });

    if (filtered.length === 0) {
      gridEl.innerHTML = '';
      emptyEl.classList.remove('hidden');
      return;
    }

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
              '<span class="stock-badge ' + (available <= 0 ? 'out' : '') + '">' +
                (available > 0 ? 'Disponibles: ' + available : 'Agotado') +
              '</span>' +
              '<h3 class="toy-name">' + ApiClient.escapeHtml(toy.nombre) + '</h3>' +
              (toy.descripcion ? '<p class="toy-desc">' + ApiClient.escapeHtml(toy.descripcion) + '</p>' : '') +
              '<div class="toy-price js-toy-price">' + ApiClient.formatCop(toy.valor) + ' <small>COP</small></div>' +
              '<div class="toy-actions">' +
                '<div class="qty-control" aria-label="Cantidad a donar">' +
                  '<button type="button" class="qty-btn js-qty-minus" ' + (isOut ? 'disabled' : '') + ' aria-label="Disminuir cantidad">−</button>' +
                  '<input type="number" class="qty-input js-qty-input" value="1" min="1" max="' + Math.max(1, available) + '" ' + (isOut ? 'disabled' : '') + ' aria-label="Cantidad" />' +
                  '<button type="button" class="qty-btn js-qty-plus" ' + (isOut ? 'disabled' : '') + ' aria-label="Aumentar cantidad">+</button>' +
                '</div>' +
                '<button type="button" class="btn btn-primary btn-donate js-donate-btn" ' + (isOut ? 'disabled' : '') + '>' +
                  (available > 0 ? 'Donar' : 'Agotado') +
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

  function getToyShareImageUrl(toy) {
    if (toy && toy.imagen_drive_id) {
      return 'https://drive.google.com/file/d/' + encodeURIComponent(toy.imagen_drive_id) + '/view';
    }
    return (toy && toy.imagen_url) || '';
  }

  function ensureImageInWhatsAppUrl(whatsappUrl, toy) {
    var imgShareUrl = getToyShareImageUrl(toy);
    if (!whatsappUrl || !imgShareUrl) return whatsappUrl;
    try {
      var parsed = new URL(whatsappUrl);
      var currentText = parsed.searchParams.get('text') || '';
      if (currentText.indexOf(toy.imagen_drive_id || imgShareUrl) === -1) {
        if (currentText.indexOf('{{IMAGEN_JUGUETE}}') !== -1) {
          currentText = currentText.replace(/\{\{IMAGEN_JUGUETE\}\}/g, imgShareUrl);
        } else {
          currentText = currentText + '\nFoto del juguete: ' + imgShareUrl;
        }
        parsed.searchParams.set('text', currentText);
        return parsed.toString();
      }
    } catch (e) {
      // Si la URL no puede parsearse, devolver original
    }
    return whatsappUrl;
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

    if (e.target.classList.contains('js-donate-btn')) {
      var qty = parseInt(qtyInput.value, 10) || 1;
      qty = Math.max(1, Math.min(maxQty, qty));
      qtyInput.value = qty;
      updateCardDisplayedPrice(card, toy, qty);
      openDonateModal(toy, qty);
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

  function openDonateModal(toy, qty) {
    state.selectedToy = toy;
    state.selectedQty = qty;
    state.currentIdempotencyKey = ApiClient.generateUuid();
    state.lastCreatedDonation = null;

    showAlert('modalAlert', '');
    document.getElementById('donateStepForm').classList.remove('hidden');

    var photo = document.getElementById('modalToyPhoto');
    photo.referrerPolicy = 'no-referrer';
    photo.src = getPrimaryToyImageUrl(toy);
    photo.onerror = function () { photo.src = 'assets/placeholder-toy.svg'; };

    document.getElementById('modalToyName').textContent = toy.nombre;
    document.getElementById('modalToyQtyPrice').textContent =
      qty + ' unidad(es) × ' + ApiClient.formatCop(toy.valor);
    document.getElementById('modalToyTotal').textContent =
      'Total: ' + ApiClient.formatCop(Number(toy.valor) * qty) + ' COP';

    document.getElementById('donateModal').classList.remove('hidden');
    if (detectIsEmbedded()) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      try {
        window.parent.postMessage({ type: 'ICBF_DONACIONES_SCROLL_TOP' }, '*');
      } catch (e) {}
    }
    setTimeout(notifyParentResize, 50);
  }

  function closeDonateModal() {
    document.getElementById('donateModal').classList.add('hidden');
    setTimeout(notifyParentResize, 50);
  }

  async function handleDonateSubmit(e) {
    e.preventDefault();
    if (!state.selectedToy) return;

    var submitBtn = document.getElementById('confirmDonateBtn');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Registrando donación...';
    showAlert('modalAlert', '');

    try {
      var payload = {
        juguete_id: state.selectedToy.juguete_id,
        cantidad: state.selectedQty,
        donante_nombre: document.getElementById('donorName').value.trim(),
        donante_celular: document.getElementById('donorPhone').value.trim(),
        donante_email: document.getElementById('donorEmail').value.trim(),
        acepta_politica_datos: document.getElementById('acceptPolicy').checked,
        website: document.getElementById('honeypotField').value,
        idempotency_key: state.currentIdempotencyKey
      };

      var result = await ApiClient.post('createDonation', payload);
      result.whatsapp_url = ensureImageInWhatsAppUrl(result.whatsapp_url, state.selectedToy);
      state.lastCreatedDonation = result;

      // Actualizar stock en memoria y volver a renderizar catalogo
      state.selectedToy.cantidad_disponible = Math.max(
        0,
        Number(state.selectedToy.cantidad_disponible || 0) - state.selectedQty
      );
      renderCatalog();

      // Guardar metadatos en segundo plano y dejar lista la pantalla limpia de carga de comprobante
      var directLookup = {
        code: result.donacion_id,
        token: result.tracking_token,
        data: {
          donacion_id: result.donacion_id,
          donante_nombre: result.resumen ? result.resumen.donante_nombre : payload.donante_nombre,
          juguete_nombre: result.resumen ? result.resumen.juguete_nombre : state.selectedToy.nombre,
          proveedor_nombre: result.resumen ? result.resumen.proveedor_nombre : (state.selectedToy.proveedor_nombre || ''),
          cantidad: result.resumen ? result.resumen.cantidad : state.selectedQty,
          valor_unitario: result.resumen ? result.resumen.valor_unitario : state.selectedToy.valor,
          total: result.resumen ? result.resumen.total : Number(state.selectedToy.valor) * state.selectedQty,
          estado: result.estado || 'PENDIENTE_PAGO',
          tiene_comprobante: false,
          observaciones_admin: '',
          whatsapp_url: result.whatsapp_url
        }
      };

      savePendingDonationBg(directLookup);
      closeDonateModal();
      switchTab('receipt');
      openDirectReceiptUpload(directLookup);
      window.scrollTo({ top: 0, behavior: 'smooth' });

      // Abrir WhatsApp automaticamente en pestana nueva (compatible con iframe)
      window.open(result.whatsapp_url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showAlert('modalAlert', err.message, 'error');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Ir a Whatsapp de Jugueteria para finalizar compra';
    }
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
    document.getElementById('detailCode').textContent = data.donacion_id;
    var statusEl = document.getElementById('detailStatus');
    statusEl.textContent = STATUS_LABELS[data.estado] || data.estado;
    statusEl.className = 'status-pill status-' + data.estado;

    document.getElementById('detailDonor').textContent = data.donante_nombre;
    document.getElementById('detailToy').textContent = data.juguete_nombre + ' (×' + data.cantidad + ')';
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

      fileInput.value = '';
      document.getElementById('receiptPreview').classList.add('hidden');
      clearPendingDonationBg();
      showReceiptThankYou(state.activeLookup.data, res);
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

    var summaryHtml =
      '<div><strong>Código de donación:</strong> ' + ApiClient.escapeHtml(uploadRes.donacion_id || donationData.donacion_id) + '</div>' +
      '<div><strong>Juguete:</strong> ' + ApiClient.escapeHtml(donationData.juguete_nombre) + ' (×' + ApiClient.escapeHtml(donationData.cantidad) + ')</div>' +
      '<div><strong>Total donado:</strong> ' + ApiClient.formatCop(donationData.total) + ' COP</div>' +
      '<div><strong>Estado:</strong> <span class="status-pill status-COMPROBANTE_CARGADO">Comprobante recibido</span></div>';

    document.getElementById('thankYouSummary').innerHTML = summaryHtml;
    document.getElementById('receiptMainCard').classList.add('hidden');
    document.getElementById('receiptSuccessCard').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleBackToCatalogFromThankYou() {
    clearPendingDonationBg();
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

  function bindEvents() {
    document.querySelectorAll('.tab-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchTab(btn.dataset.tab);
      });
    });

    document.getElementById('searchInput').addEventListener('input', renderCatalog);
    document.getElementById('refreshCatalogBtn').addEventListener('click', loadCatalog);
    document.getElementById('catalogGrid').addEventListener('click', handleCatalogClick);
    document.getElementById('catalogGrid').addEventListener('input', handleCatalogInput);

    document.getElementById('closeDonateModal').addEventListener('click', closeDonateModal);
    document.getElementById('cancelDonateBtn').addEventListener('click', closeDonateModal);
    document.getElementById('donateForm').addEventListener('submit', handleDonateSubmit);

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
    });

    document.getElementById('uploadReceiptForm').addEventListener('submit', handleUploadReceipt);
    document.getElementById('thankYouBackBtn').addEventListener('click', handleBackToCatalogFromThankYou);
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
    setupIframeSupport();
    bindEvents();
    loadCatalog();
    checkUrlParams();
  });
})();
