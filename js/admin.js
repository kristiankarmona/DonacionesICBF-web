/**
 * Lógica del Panel Administrador (Login, Juguetes + Fotos + Borrar, WhatsApp y Donaciones/Comprobantes)
 */
(function () {
  var SESSION_STORAGE_KEY = 'ICBF_ADMIN_SESSION_TOKEN';
  var ADMIN_NAME_KEY = 'ICBF_ADMIN_NAME';

  var state = {
    sessionToken: '',
    proveedores: [],
    juguetes: [],
    donaciones: [],
    configuracion: {},
    currentObjectUrl: null
  };

  var STATUS_LABELS = {
    PENDIENTE_PAGO: 'Pendiente Comprobante Pago',
    COMPROBANTE_CARGADO: 'Comprobante cargado',
    VERIFICADA: 'Verificada',
    REQUIERE_NUEVO_COMPROBANTE: 'Requiere nuevo comprobante',
    CANCELADA: 'Cancelada'
  };

  function showAlert(id, msg, type) {
    var el = document.getElementById(id);
    if (!el) return;
    if (!msg) {
      el.className = 'alert hidden';
      el.textContent = '';
      return;
    }
    el.className = 'alert alert-' + (type || 'info');
    el.textContent = msg;
  }

  function setLoggedIn(token, adminName) {
    state.sessionToken = token;
    try {
      sessionStorage.setItem(SESSION_STORAGE_KEY, token);
      sessionStorage.setItem(ADMIN_NAME_KEY, adminName || 'Administrador');
    } catch (e) {}

    document.getElementById('adminUserLabel').textContent = adminName || 'Administrador';
    document.getElementById('loginView').classList.add('hidden');
    document.getElementById('adminApp').classList.remove('hidden');
  }

  function clearSession() {
    state.sessionToken = '';
    try {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
      sessionStorage.removeItem(ADMIN_NAME_KEY);
    } catch (e) {}
    document.getElementById('adminApp').classList.add('hidden');
    document.getElementById('loginView').classList.remove('hidden');
  }

  function switchAdminTab(tab) {
    document.querySelectorAll('[data-admin-tab]').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.adminTab === tab);
    });
    document.querySelectorAll('#adminApp .view-section').forEach(function (sec) {
      sec.classList.toggle('active', sec.id === 'admin-tab-' + tab);
    });
  }

  async function handleLogin(e) {
    e.preventDefault();
    showAlert('loginAlert', '');
    var btn = document.getElementById('loginBtn');
    btn.disabled = true;
    btn.textContent = 'Verificando...';

    try {
      var res = await ApiClient.post('adminLogin', {
        usuario: document.getElementById('loginUser').value.trim(),
        password: document.getElementById('loginPass').value
      });
      document.getElementById('loginPass').value = '';
      setLoggedIn(res.sessionToken, res.admin.nombre || res.admin.usuario);
      await loadDashboard();
    } catch (err) {
      showAlert('loginAlert', err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Ingresar';
    }
  }

  async function handleLogout() {
    try {
      if (state.sessionToken) {
        await ApiClient.post('adminLogout', { sessionToken: state.sessionToken });
      }
    } catch (e) {}
    clearSession();
  }

  async function loadDashboard() {
    showAlert('adminAlert', '');
    try {
      var data = await ApiClient.post('adminGetDashboard', {
        sessionToken: state.sessionToken
      });
      state.proveedores = data.proveedores || [];
      state.juguetes = data.juguetes || [];
      state.donaciones = data.donaciones || [];
      state.configuracion = data.configuracion || {};

      renderProviders();
      populateProviderSelect();
      renderToys();
      renderDonations();
      renderConfigForm();
    } catch (err) {
      if (/sesión|expirado|autorizada/i.test(err.message)) {
        clearSession();
        showAlert('loginAlert', err.message, 'warning');
      } else {
        showAlert('adminAlert', err.message, 'error');
      }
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

  function populateProviderSelect(selectedId) {
    var select = document.getElementById('toyProvider');
    if (!select) return;
    var currentVal = selectedId !== undefined ? selectedId : select.value;

    var html = '<option value="">Selecciona un proveedor...</option>';
    state.proveedores.forEach(function (p) {
      html +=
        '<option value="' + ApiClient.escapeHtml(p.proveedor_id) + '">' +
          ApiClient.escapeHtml(p.nombre) + ' (' + ApiClient.escapeHtml(p.whatsapp) + ')' +
        '</option>';
    });
    select.innerHTML = html;

    if (currentVal && state.proveedores.some(function (p) { return p.proveedor_id === currentVal; })) {
      select.value = currentVal;
    } else if (state.proveedores.length === 1) {
      select.value = state.proveedores[0].proveedor_id;
    }
  }

  function getStarterProviderTemplate() {
    if (state.configuracion && state.configuracion.WHATSAPP_PLANTILLA) {
      return state.configuracion.WHATSAPP_PLANTILLA;
    }
    return (
      'Hola {{PROVEEDOR}}, quiero comprar el siguiente juguete como apoyo a la {{CAMPANA}}.\n\n' +
      'Código de donación: {{CODIGO}}\n' +
      'Donante: {{DONANTE}}\n' +
      'Juguete: {{JUGUETE}}\n' +
      'Cantidad: {{CANTIDAD}}\n' +
      'Valor unitario: {{VALOR_UNITARIO}}\n' +
      'Total a pagar: {{TOTAL}}\n' +
      'Foto del juguete: {{IMAGEN_JUGUETE}}\n\n' +
      'Por favor indícame los datos para realizar el pago. ¡Gracias!'
    );
  }

  function updateProviderWhatsappPreview() {
    var tplEl = document.getElementById('providerTemplate');
    var bubble = document.getElementById('providerWaPreviewBubble');
    if (!tplEl || !bubble) return;

    var tpl = tplEl.value || '';
    var camp =
      (document.getElementById('cfgCampaignName') && document.getElementById('cfgCampaignName').value) ||
      (state.configuracion && state.configuracion.NOMBRE_CAMPANA) ||
      'Campaña de Donación de Juguetes Visita a ICBF 24 Diciembre 2026';
    var provName = (document.getElementById('providerName').value || '').trim() || 'Juguetería Mundo Feliz';
    var provInstr = (document.getElementById('providerInstructions').value || '').trim() || 'Nequi 311 000 0000';

    var sample = tpl
      .replace(/\{\{CAMPANA\}\}/g, camp)
      .replace(/\{\{PROVEEDOR\}\}/g, provName)
      .replace(/\{\{CODIGO\}\}/g, 'ICBF-2026-0001')
      .replace(/\{\{DONANTE\}\}/g, 'María Gómez')
      .replace(/\{\{CELULAR\}\}/g, '3001234567')
      .replace(/\{\{JUGUETE\}\}/g, 'Carro didáctico de madera')
      .replace(/\{\{CANTIDAD\}\}/g, '2')
      .replace(/\{\{VALOR_UNITARIO\}\}/g, '$45.000 COP')
      .replace(/\{\{TOTAL\}\}/g, '$90.000 COP')
      .replace(/\{\{IMAGEN_JUGUETE\}\}/g, 'https://drive.google.com/file/d/EJEMPLO_FOTO/view')
      .replace(/\{\{INSTRUCCIONES_PAGO\}\}/g, provInstr);

    bubble.textContent = sample;
  }

  function renderProviders() {
    var container = document.getElementById('providersList');
    document.getElementById('providersCount').textContent = state.proveedores.length;

    if (state.proveedores.length === 0) {
      container.innerHTML = '<p class="muted">Aún no hay proveedores configurados. Agrega el primero en el formulario.</p>';
      return;
    }

    container.innerHTML = state.proveedores
      .map(function (p) {
        var hasMsg = Boolean(String(p.plantilla_whatsapp || '').trim());
        return (
          '<div class="provider-card" data-provider-id="' + ApiClient.escapeHtml(p.proveedor_id) + '">' +
            '<div class="provider-meta">' +
              '<div><span class="provider-badge">' + ApiClient.escapeHtml(p.proveedor_id) + '</span> <strong>' + ApiClient.escapeHtml(p.nombre) + '</strong></div>' +
              '<div class="muted" style="font-size:0.86rem;">WhatsApp: <strong>' + ApiClient.escapeHtml(p.whatsapp) + '</strong></div>' +
              (p.instrucciones_pago ? '<div class="muted" style="font-size:0.82rem;">Pago: ' + ApiClient.escapeHtml(p.instrucciones_pago) + '</div>' : '') +
              '<div class="muted" style="font-size:0.78rem;">Mensaje WhatsApp: ' + (hasMsg ? '<strong>Configurado</strong>' : '<em>Pendiente de personalizar (Editar)</em>') + '</div>' +
            '</div>' +
            '<div class="provider-actions">' +
              '<button type="button" class="btn btn-secondary btn-sm js-edit-provider">Editar</button>' +
              '<button type="button" class="btn btn-danger btn-sm js-delete-provider">Borrar</button>' +
            '</div>' +
          '</div>'
        );
      })
      .join('');
  }

  function resetProviderForm() {
    document.getElementById('editProviderId').value = '';
    document.getElementById('providerFormTitle').textContent = 'Agregar proveedor';
    document.getElementById('providerName').value = '';
    document.getElementById('providerWhatsapp').value = '';
    document.getElementById('providerInstructions').value = '';
    document.getElementById('providerTemplate').value = getStarterProviderTemplate();
    document.getElementById('cancelEditProviderBtn').classList.add('hidden');
    document.getElementById('saveProviderBtn').textContent = 'Guardar proveedor';
    updateProviderWhatsappPreview();
  }

  function startEditProvider(prov) {
    document.getElementById('editProviderId').value = prov.proveedor_id;
    document.getElementById('providerFormTitle').textContent = 'Editar proveedor (' + prov.proveedor_id + ')';
    document.getElementById('providerName').value = prov.nombre || '';
    document.getElementById('providerWhatsapp').value = prov.whatsapp || '';
    document.getElementById('providerInstructions').value = prov.instrucciones_pago || '';
    document.getElementById('providerTemplate').value = prov.plantilla_whatsapp || getStarterProviderTemplate();
    document.getElementById('cancelEditProviderBtn').classList.remove('hidden');
    document.getElementById('saveProviderBtn').textContent = 'Actualizar proveedor';
    updateProviderWhatsappPreview();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSaveProvider(e) {
    e.preventDefault();
    showAlert('adminAlert', '');

    var editId = document.getElementById('editProviderId').value.trim();
    var btn = document.getElementById('saveProviderBtn');
    btn.disabled = true;
    btn.textContent = 'Guardando...';

    try {
      var payload = {
        sessionToken: state.sessionToken,
        nombre: document.getElementById('providerName').value.trim(),
        whatsapp: document.getElementById('providerWhatsapp').value.trim(),
        instrucciones_pago: document.getElementById('providerInstructions').value.trim(),
        plantilla_whatsapp: document.getElementById('providerTemplate').value.trim()
      };

      if (editId) {
        payload.proveedor_id = editId;
        await ApiClient.post('adminUpdateProvider', payload);
        showAlert('adminAlert', 'Proveedor actualizado correctamente.', 'success');
      } else {
        await ApiClient.post('adminCreateProvider', payload);
        showAlert('adminAlert', 'Proveedor creado correctamente. Ya puedes asignarlo a tus juguetes.', 'success');
      }

      resetProviderForm();
      await loadDashboard();
    } catch (err) {
      showAlert('adminAlert', err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = editId ? 'Actualizar proveedor' : 'Guardar proveedor';
    }
  }

  async function handleDeleteProvider(prov) {
    if (!confirm('¿Seguro que deseas borrar el proveedor "' + prov.nombre + '"?')) {
      return;
    }
    showAlert('adminAlert', '');
    try {
      await ApiClient.post('adminDeleteProvider', {
        sessionToken: state.sessionToken,
        proveedor_id: prov.proveedor_id
      });
      showAlert('adminAlert', 'Proveedor eliminado correctamente.', 'success');
      await loadDashboard();
    } catch (err) {
      showAlert('adminAlert', err.message, 'error');
    }
  }

  function renderToys() {
    var container = document.getElementById('adminToysList');
    document.getElementById('toysCount').textContent = state.juguetes.length;

    if (state.juguetes.length === 0) {
      container.innerHTML = '<p class="muted">Aún no has registrado juguetes. Agrega el primero en el formulario.</p>';
      return;
    }

    container.innerHTML = state.juguetes
      .map(function (toy) {
        var img = getPrimaryToyImageUrl(toy);
        return (
          '<div class="admin-toy-card" data-toy-id="' + ApiClient.escapeHtml(toy.juguete_id) + '">' +
            '<img src="' + ApiClient.escapeHtml(img) + '" referrerpolicy="no-referrer" alt="' + ApiClient.escapeHtml(toy.nombre) + '" onerror="' + buildImageFallbackAttr(toy.imagen_drive_id) + '" />' +
            '<div class="admin-toy-body">' +
              '<strong>' + ApiClient.escapeHtml(toy.nombre) + '</strong>' +
              (toy.proveedor_nombre ? '<div><span class="provider-badge">Proveedor: ' + ApiClient.escapeHtml(toy.proveedor_nombre) + '</span></div>' : '') +
              '<div style="font-weight:800; color:var(--primary-dark);">' + ApiClient.formatCop(toy.valor) + ' COP</div>' +
              '<div class="stock-metrics">' +
                '<span class="metric-chip">Disp: <strong>' + toy.cantidad_disponible + '</strong></span>' +
                '<span class="metric-chip">Res: <strong>' + toy.cantidad_reservada + '</strong></span>' +
                '<span class="metric-chip">Conf: <strong>' + toy.cantidad_confirmada + '</strong></span>' +
              '</div>' +
              '<div class="admin-toy-actions">' +
                '<button type="button" class="btn btn-secondary js-edit-toy">Editar</button>' +
                '<button type="button" class="btn btn-danger js-delete-toy">Borrar</button>' +
              '</div>' +
            '</div>' +
          '</div>'
        );
      })
      .join('');
  }

  function resetToyForm() {
    document.getElementById('editToyId').value = '';
    document.getElementById('toyFormTitle').textContent = 'Agregar nuevo juguete';
    document.getElementById('toyName').value = '';
    populateProviderSelect('');
    document.getElementById('toyDesc').value = '';
    document.getElementById('toyPrice').value = '';
    document.getElementById('toyStock').value = '';
    document.getElementById('toyPhoto').value = '';
    document.getElementById('toyPhotoPreview').classList.add('hidden');
    document.getElementById('photoReqMark').textContent = '*';
    document.getElementById('cancelEditToyBtn').classList.add('hidden');
    document.getElementById('saveToyBtn').textContent = 'Guardar juguete';
  }

  function startEditToy(toy) {
    document.getElementById('editToyId').value = toy.juguete_id;
    document.getElementById('toyFormTitle').textContent = 'Editar juguete (' + toy.juguete_id + ')';
    document.getElementById('toyName').value = toy.nombre;
    populateProviderSelect(toy.proveedor_id || '');
    document.getElementById('toyDesc').value = toy.descripcion || '';
    document.getElementById('toyPrice').value = toy.valor;
    document.getElementById('toyStock').value = toy.cantidad_disponible;
    document.getElementById('toyPhoto').value = '';
    document.getElementById('photoReqMark').textContent = '(opcional al editar)';
    document.getElementById('cancelEditToyBtn').classList.remove('hidden');
    document.getElementById('saveToyBtn').textContent = 'Actualizar juguete';

    var preview = document.getElementById('toyPhotoPreview');
    if (toy.imagen_drive_id || toy.imagen_url) {
      preview.src = getPrimaryToyImageUrl(toy);
      preview.classList.remove('hidden');
    } else {
      preview.classList.add('hidden');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSaveToy(e) {
    e.preventDefault();
    showAlert('adminAlert', '');

    var editId = document.getElementById('editToyId').value.trim();
    var proveedorId = document.getElementById('toyProvider').value.trim();
    var fileInput = document.getElementById('toyPhoto');
    var file = fileInput.files && fileInput.files[0];

    if (!proveedorId) {
      showAlert('adminAlert', 'Por favor selecciona el proveedor de este juguete.', 'error');
      return;
    }

    if (!editId && !file) {
      showAlert('adminAlert', 'Por favor selecciona la fotografía del juguete.', 'error');
      return;
    }

    var btn = document.getElementById('saveToyBtn');
    btn.disabled = true;
    btn.textContent = 'Guardando...';

    try {
      var imageBase64 = '';
      if (file) {
        var prepared = await ImageUtils.prepareFileForUpload(file, {
          allowPdf: false,
          maxImageDimension: 1200,
          jpegQuality: 0.84
        });
        imageBase64 = prepared.base64;
      }

      var payload = {
        sessionToken: state.sessionToken,
        proveedor_id: proveedorId,
        nombre: document.getElementById('toyName').value.trim(),
        descripcion: document.getElementById('toyDesc').value.trim(),
        valor: Number(document.getElementById('toyPrice').value),
        cantidad_disponible: parseInt(document.getElementById('toyStock').value, 10),
        imagen_base64: imageBase64
      };

      if (editId) {
        payload.juguete_id = editId;
        await ApiClient.post('adminUpdateToy', payload);
        showAlert('adminAlert', 'Juguete actualizado correctamente.', 'success');
      } else {
        await ApiClient.post('adminCreateToy', payload);
        showAlert('adminAlert', 'Juguete creado y publicado en el catálogo.', 'success');
      }

      resetToyForm();
      await loadDashboard();
    } catch (err) {
      showAlert('adminAlert', err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = editId ? 'Actualizar juguete' : 'Guardar juguete';
    }
  }

  async function handleDeleteToy(toy) {
    if (!confirm('¿Seguro que deseas borrar "' + toy.nombre + '" del catálogo?')) {
      return;
    }
    showAlert('adminAlert', '');
    try {
      await ApiClient.post('adminDeleteToy', {
        sessionToken: state.sessionToken,
        juguete_id: toy.juguete_id
      });
      showAlert('adminAlert', 'Juguete retirado del catálogo.', 'success');
      await loadDashboard();
    } catch (err) {
      showAlert('adminAlert', err.message, 'error');
    }
  }

  function renderDonations() {
    var tbody = document.getElementById('donationsTableBody');
    document.getElementById('donationsCount').textContent = state.donaciones.length;

    if (state.donaciones.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="muted">Todavía no hay donaciones registradas.</td></tr>';
      return;
    }

    tbody.innerHTML = state.donaciones
      .map(function (d) {
        var isClosed = d.estado === 'VERIFICADA' || d.estado === 'CANCELADA';
        var hasReceipt = Boolean(d.comprobante_drive_id);

        return (
          '<tr data-donation-id="' + ApiClient.escapeHtml(d.donacion_id) + '">' +
            '<td><strong>' + ApiClient.escapeHtml(d.donacion_id) + '</strong><br><span class="muted" style="font-size:0.8rem;">' + ApiClient.formatDate(d.fecha_creacion) + '</span></td>' +
            '<td><strong>' + ApiClient.escapeHtml(d.donante_nombre) + '</strong><br><span class="muted">' + ApiClient.escapeHtml(d.donante_celular) + '</span>' + (d.donante_email ? '<br><span class="muted" style="font-size:0.8rem;">' + ApiClient.escapeHtml(d.donante_email) + '</span>' : '') + '</td>' +
            '<td>' + ApiClient.escapeHtml(d.juguete_nombre) + '<br><span class="muted">Cant: ' + d.cantidad + ' × ' + ApiClient.formatCop(d.valor_unitario) + '</span>' + (d.proveedor_nombre ? '<br><span class="provider-badge" style="margin-top:4px;">' + ApiClient.escapeHtml(d.proveedor_nombre) + '</span>' : '') + '</td>' +
            '<td><strong>' + ApiClient.formatCop(d.total) + '</strong></td>' +
            '<td><span class="status-pill status-' + ApiClient.escapeHtml(d.estado) + '">' + ApiClient.escapeHtml(STATUS_LABELS[d.estado] || d.estado) + '</span>' + (d.observaciones_admin ? '<div class="muted" style="font-size:0.78rem; margin-top:4px;">' + ApiClient.escapeHtml(d.observaciones_admin) + '</div>' : '') + '</td>' +
            '<td>' +
              (hasReceipt
                ? '<div class="actions-col">' +
                    '<button type="button" class="btn btn-secondary btn-sm js-view-receipt">Ver comprobante</button>' +
                    '<a href="' + ApiClient.escapeHtml(d.comprobante_url) + '" target="_blank" rel="noopener noreferrer" style="font-size:0.8rem;">Link Drive</a>' +
                  '</div>'
                : '<span class="muted">Sin comprobante</span>') +
            '</td>' +
            '<td>' +
              (isClosed
                ? '<span class="muted">Finalizada</span>'
                : '<div class="actions-col">' +
                    '<button type="button" class="btn btn-primary btn-sm js-verify-don">Verificar pago</button>' +
                    '<button type="button" class="btn btn-secondary btn-sm js-reject-don">Pedir nuevo</button>' +
                    '<button type="button" class="btn btn-danger btn-sm js-cancel-don">Cancelar</button>' +
                  '</div>') +
            '</td>' +
          '</tr>'
        );
      })
      .join('');
  }

  async function openReceiptViewer(donacionId) {
    var modal = document.getElementById('receiptModal');
    var body = document.getElementById('receiptModalBody');
    var link = document.getElementById('receiptDriveLink');
    document.getElementById('receiptModalTitle').textContent = 'Comprobante — ' + donacionId;
    body.innerHTML = '<div class="loading-state"><div class="spinner"></div><p>Cargando comprobante privado...</p></div>';
    modal.classList.remove('hidden');

    try {
      var res = await ApiClient.post('adminGetReceiptFile', {
        sessionToken: state.sessionToken,
        donacion_id: donacionId
      });

      link.href = res.driveUrl;

      var binary = atob(res.base64);
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      var blob = new Blob([bytes], { type: res.mimeType });
      if (state.currentObjectUrl) URL.revokeObjectURL(state.currentObjectUrl);
      state.currentObjectUrl = URL.createObjectURL(blob);

      if (res.mimeType === 'application/pdf') {
        body.innerHTML = '<iframe src="' + state.currentObjectUrl + '" title="Comprobante PDF"></iframe>';
      } else {
        body.innerHTML = '<img src="' + state.currentObjectUrl + '" alt="Comprobante de pago" />';
      }
    } catch (err) {
      body.innerHTML = '<div class="alert alert-error">' + ApiClient.escapeHtml(err.message) + '</div>';
    }
  }

  function closeReceiptViewer() {
    document.getElementById('receiptModal').classList.add('hidden');
    if (state.currentObjectUrl) {
      URL.revokeObjectURL(state.currentObjectUrl);
      state.currentObjectUrl = null;
    }
  }

  async function updateDonationStatus(donacionId, estado) {
    var obs = '';
    if (estado === 'REQUIERE_NUEVO_COMPROBANTE') {
      obs = prompt('Escribe una observación para el donante (ej. imagen borrosa o incompleta):', 'La imagen no es legible, por favor sube nuevamente tu comprobante.');
      if (obs === null) return;
    } else if (estado === 'CANCELADA') {
      if (!confirm('¿Cancelar la donación ' + donacionId + '? Esto liberará nuevamente las unidades al inventario disponible.')) {
        return;
      }
      obs = prompt('Motivo de cancelación (opcional):', '') || '';
    } else if (estado === 'VERIFICADA') {
      if (!confirm('¿Confirmar que el pago de ' + donacionId + ' fue verificado?')) {
        return;
      }
    }

    showAlert('adminAlert', '');
    try {
      await ApiClient.post('adminUpdateDonationStatus', {
        sessionToken: state.sessionToken,
        donacion_id: donacionId,
        estado: estado,
        observaciones_admin: obs
      });
      showAlert('adminAlert', 'Donación ' + donacionId + ' actualizada a ' + (STATUS_LABELS[estado] || estado) + '.', 'success');
      await loadDashboard();
    } catch (err) {
      showAlert('adminAlert', err.message, 'error');
    }
  }

  function renderConfigForm() {
    var c = state.configuracion || {};
    document.getElementById('cfgCampaignName').value = c.NOMBRE_CAMPANA || '';
    document.getElementById('cfgPolicyText').value = c.POLITICA_DATOS_TEXTO || '';
    document.getElementById('cfgCampaignActive').checked = c.CAMPANA_ACTIVA !== false;

    // Si el formulario de nuevo proveedor esta vacio, precargar plantilla base editable
    if (!document.getElementById('editProviderId').value && !document.getElementById('providerTemplate').value) {
      document.getElementById('providerTemplate').value = getStarterProviderTemplate();
    }
    updateProviderWhatsappPreview();
  }

  async function handleSaveConfig(e) {
    e.preventDefault();
    showAlert('adminAlert', '');
    var btn = document.getElementById('saveConfigBtn');
    btn.disabled = true;
    btn.textContent = 'Guardando...';

    try {
      await ApiClient.post('adminUpdateConfig', {
        sessionToken: state.sessionToken,
        NOMBRE_CAMPANA: document.getElementById('cfgCampaignName').value.trim(),
        WHATSAPP_JUGUETERIA: (state.configuracion && state.configuracion.WHATSAPP_JUGUETERIA) || '',
        WHATSAPP_PLANTILLA: (state.configuracion && state.configuracion.WHATSAPP_PLANTILLA) || getStarterProviderTemplate(),
        POLITICA_DATOS_TEXTO: document.getElementById('cfgPolicyText').value.trim(),
        CAMPANA_ACTIVA: document.getElementById('cfgCampaignActive').checked
      });
      showAlert('adminAlert', 'Configuración general de la campaña guardada correctamente.', 'success');
      await loadDashboard();
    } catch (err) {
      showAlert('adminAlert', err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Guardar configuración';
    }
  }

  function openResetTestModal() {
    showAlert('resetModalAlert', '');
    document.getElementById('resetAdminPassword').value = '';
    document.getElementById('resetTestModal').classList.remove('hidden');
    document.getElementById('resetAdminPassword').focus();
  }

  function closeResetTestModal() {
    document.getElementById('resetTestModal').classList.add('hidden');
    document.getElementById('resetAdminPassword').value = '';
    showAlert('resetModalAlert', '');
  }

  async function handleResetTestData(e) {
    e.preventDefault();
    showAlert('resetModalAlert', '');

    var password = document.getElementById('resetAdminPassword').value;
    if (!password) {
      showAlert('resetModalAlert', 'Debes ingresar tu contraseña de administrador.', 'error');
      return;
    }

    var btn = document.getElementById('confirmResetBtn');
    btn.disabled = true;
    btn.textContent = 'Borrando datos de pruebas...';

    try {
      var res = await ApiClient.post('adminResetTestData', {
        sessionToken: state.sessionToken,
        password: password
      });

      closeResetTestModal();
      resetToyForm();
      showAlert(
        'adminAlert',
        'Datos de pruebas borrados correctamente: ' +
          res.deletedToys + ' juguete(s), ' +
          res.deletedDonations + ' donación(es), ' +
          res.deletedCatalogFiles + ' foto(s) de catálogo, ' +
          res.deletedReceiptFiles + ' comprobante(s) y ' +
          res.deletedAuditLogs + ' registro(s) de auditoría. Tu configuración y acceso administrador se conservaron intactos.',
        'success'
      );
      await loadDashboard();
    } catch (err) {
      showAlert('resetModalAlert', err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Confirmar borrado de datos de pruebas';
    }
  }

  function bindEvents() {
    document.getElementById('loginForm').addEventListener('submit', handleLogin);
    document.getElementById('logoutBtn').addEventListener('click', handleLogout);
    document.getElementById('refreshAdminBtn').addEventListener('click', loadDashboard);

    document.querySelectorAll('[data-admin-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchAdminTab(btn.dataset.adminTab);
      });
    });

    document.getElementById('toyForm').addEventListener('submit', handleSaveToy);
    document.getElementById('cancelEditToyBtn').addEventListener('click', resetToyForm);

    document.getElementById('toyPhoto').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      var preview = document.getElementById('toyPhotoPreview');
      if (file) {
        preview.src = URL.createObjectURL(file);
        preview.classList.remove('hidden');
      } else {
        preview.classList.add('hidden');
      }
    });

    document.getElementById('adminToysList').addEventListener('click', function (e) {
      var card = e.target.closest('.admin-toy-card');
      if (!card) return;
      var toy = state.juguetes.find(function (t) { return t.juguete_id === card.dataset.toyId; });
      if (!toy) return;
      if (e.target.classList.contains('js-edit-toy')) startEditToy(toy);
      if (e.target.classList.contains('js-delete-toy')) handleDeleteToy(toy);
    });

    document.getElementById('donationsTableBody').addEventListener('click', function (e) {
      var row = e.target.closest('tr[data-donation-id]');
      if (!row) return;
      var donId = row.dataset.donationId;
      if (e.target.classList.contains('js-view-receipt')) openReceiptViewer(donId);
      if (e.target.classList.contains('js-verify-don')) updateDonationStatus(donId, 'VERIFICADA');
      if (e.target.classList.contains('js-reject-don')) updateDonationStatus(donId, 'REQUIERE_NUEVO_COMPROBANTE');
      if (e.target.classList.contains('js-cancel-don')) updateDonationStatus(donId, 'CANCELADA');
    });

    document.getElementById('closeReceiptModal').addEventListener('click', closeReceiptViewer);
    document.getElementById('closeReceiptModalBtn').addEventListener('click', closeReceiptViewer);

    document.getElementById('providerVarChips').addEventListener('click', function (e) {
      var chip = e.target.closest('.var-chip');
      if (!chip) return;
      var textarea = document.getElementById('providerTemplate');
      var variable = chip.dataset.var;
      var start = textarea.selectionStart || textarea.value.length;
      var end = textarea.selectionEnd || textarea.value.length;
      textarea.value = textarea.value.slice(0, start) + variable + textarea.value.slice(end);
      textarea.focus();
      updateProviderWhatsappPreview();
    });

    document.getElementById('providerTemplate').addEventListener('input', updateProviderWhatsappPreview);
    document.getElementById('providerName').addEventListener('input', updateProviderWhatsappPreview);
    document.getElementById('providerInstructions').addEventListener('input', updateProviderWhatsappPreview);
    document.getElementById('cfgCampaignName').addEventListener('input', updateProviderWhatsappPreview);
    document.getElementById('configForm').addEventListener('submit', handleSaveConfig);

    document.getElementById('providerForm').addEventListener('submit', handleSaveProvider);
    document.getElementById('cancelEditProviderBtn').addEventListener('click', resetProviderForm);
    document.getElementById('providersList').addEventListener('click', function (e) {
      var card = e.target.closest('.provider-card');
      if (!card) return;
      var prov = state.proveedores.find(function (p) { return p.proveedor_id === card.dataset.providerId; });
      if (!prov) return;
      if (e.target.classList.contains('js-edit-provider')) startEditProvider(prov);
      if (e.target.classList.contains('js-delete-provider')) handleDeleteProvider(prov);
    });

    document.getElementById('openResetModalBtn').addEventListener('click', openResetTestModal);
    document.getElementById('closeResetModal').addEventListener('click', closeResetTestModal);
    document.getElementById('cancelResetBtn').addEventListener('click', closeResetTestModal);
    document.getElementById('resetTestForm').addEventListener('submit', handleResetTestData);
  }

  document.addEventListener('DOMContentLoaded', function () {
    bindEvents();

    if (!ApiClient.isConfigured()) {
      showAlert(
        'loginAlert',
        'Aún falta pegar la URL /exec de tu Google Apps Script en frontend/js/config.js.',
        'warning'
      );
      return;
    }

    try {
      var savedToken = sessionStorage.getItem(SESSION_STORAGE_KEY);
      var savedName = sessionStorage.getItem(ADMIN_NAME_KEY);
      if (savedToken) {
        setLoggedIn(savedToken, savedName);
        loadDashboard();
      }
    } catch (e) {}
  });
})();
