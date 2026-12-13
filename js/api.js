/**
 * Cliente HTTP adaptado a Google Apps Script (Web App).
 * Usa POST con Content-Type: text/plain;charset=utf-8 y redirect: 'follow'
 * para evitar bloqueos CORS preflight (OPTIONS) con script.google.com.
 */
(function (global) {
  function getApiUrl() {
    var cfg = global.APP_CONFIG || {};
    return String(cfg.API_URL || '').trim();
  }

  function isConfigured() {
    var url = getApiUrl();
    return url.indexOf('https://script.google.com/') === 0;
  }

  async function requestPost(action, payload) {
    if (!isConfigured()) {
      throw new Error(
        'La aplicación aún no está conectada a Google Apps Script. Configura API_URL en frontend/js/config.js siguiendo la guía.'
      );
    }

    var body = Object.assign({ action: action }, payload || {});
    var response;
    try {
      response = await fetch(getApiUrl(), {
        method: 'POST',
        mode: 'cors',
        redirect: 'follow',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body: JSON.stringify(body)
      });
    } catch (networkErr) {
      throw new Error(
        'No se pudo conectar con el servidor de Google Apps Script. Verifica tu conexión a internet y que la Web App esté publicada con acceso "Cualquier persona".'
      );
    }

    var text = await response.text();
    var json;
    try {
      json = JSON.parse(text);
    } catch (parseErr) {
      throw new Error(
        'El servidor devolvió una respuesta inesperada (posiblemente falta autorizar o publicar la Web App como "Cualquier persona").'
      );
    }

    if (!json.ok) {
      throw new Error(json.error || 'Ocurrió un error al procesar la solicitud.');
    }

    return json.data;
  }

  async function requestGet(action, params) {
    if (!isConfigured()) {
      throw new Error(
        'La aplicación aún no está conectada a Google Apps Script. Configura API_URL en frontend/js/config.js siguiendo la guía.'
      );
    }

    var url = new URL(getApiUrl());
    url.searchParams.set('action', action);
    if (params) {
      Object.keys(params).forEach(function (k) {
        url.searchParams.set(k, params[k]);
      });
    }

    var response = await fetch(url.toString(), {
      method: 'GET',
      mode: 'cors',
      redirect: 'follow'
    });

    var text = await response.text();
    var json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error('Respuesta inválida del servidor. Verifica el despliegue de Apps Script.');
    }

    if (!json.ok) {
      throw new Error(json.error || 'Error al consultar datos.');
    }
    return json.data;
  }

  function formatCop(value) {
    var num = Math.round(Number(value || 0));
    return '$' + num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }

  function formatDate(isoStr) {
    if (!isoStr) return '—';
    try {
      var d = new Date(isoStr);
      return d.toLocaleString('es-CO', {
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (e) {
      return isoStr;
    }
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function generateUuid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return 'id-' + Date.now() + '-' + Math.random().toString(36).slice(2, 11);
  }

  global.ApiClient = {
    isConfigured: isConfigured,
    getApiUrl: getApiUrl,
    post: requestPost,
    get: requestGet,
    formatCop: formatCop,
    formatDate: formatDate,
    escapeHtml: escapeHtml,
    generateUuid: generateUuid
  };
})(window);
