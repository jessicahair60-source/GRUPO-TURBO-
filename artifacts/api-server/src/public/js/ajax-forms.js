/*
 * Grupo Turbo — Auto-AJAX for POST forms
 * Intercepts all form POSTs and shows toast notifications.
 *
 * CRITICAL: uses URLSearchParams (not FormData) for forms without file inputs.
 * Reason: fetch(FormData) sets Content-Type: multipart/form-data — Express's
 * express.urlencoded() does NOT parse that, leaving req.body === undefined.
 * URLSearchParams → Content-Type: application/x-www-form-urlencoded → parsed correctly.
 *
 * Forms with file inputs (enctype=multipart/form-data) are skipped and fall
 * back to normal full-page submit (handled by multer on the server).
 */

(function() {
  'use strict';

  function formHasFileInput(form) {
    return form.querySelector('input[type="file"]') !== null;
  }

  function serializeForm(form) {
    var params = new URLSearchParams();
    var elements = form.elements;
    for (var i = 0; i < elements.length; i++) {
      var el = elements[i];
      if (!el.name || el.disabled) continue;
      var tag = el.tagName.toUpperCase();
      var type = (el.type || '').toLowerCase();
      if (type === 'file') continue;
      if ((type === 'checkbox' || type === 'radio') && !el.checked) continue;
      if (tag === 'SELECT') {
        for (var j = 0; j < el.options.length; j++) {
          if (el.options[j].selected) {
            params.append(el.name, el.options[j].value);
          }
        }
      } else {
        params.append(el.name, el.value);
      }
    }
    return params;
  }

  function initAjaxForms() {
    document.querySelectorAll('form[method="POST"], form[method="post"]').forEach(function(form) {
      if (form._gtAjaxBound) return;
      form._gtAjaxBound = true;

      // Skip multipart/file uploads — those stay full-page (handled by multer)
      if (form.enctype === 'multipart/form-data') return;
      if (formHasFileInput(form)) return;

      form.addEventListener('submit', function(e) {
        if (form.hasAttribute('data-no-ajax')) return;

        var btn = form.querySelector('button[type="submit"]');
        if (btn && btn.disabled) return;

        var confirmMsg = form.getAttribute('data-confirm');
        if (confirmMsg && !window.confirm(confirmMsg)) { e.preventDefault(); return; }

        e.preventDefault();

        if (btn) {
          btn.disabled = true;
          btn._gtOriginalHtml = btn.innerHTML;
          btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Aguarde...';
        }

        var params = serializeForm(form);
        var action = form.action || location.href;

        fetch(action, {
          method: 'POST',
          body: params,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'X-Requested-With': 'XMLHttpRequest'
          }
        })
        .then(function(r) {
          var ct = r.headers.get('content-type') || '';
          if (!ct.includes('application/json')) {
            if (btn) { btn.disabled = false; btn.innerHTML = btn._gtOriginalHtml; }
            form._gtAjaxBound = false;
            form.submit();
            return null;
          }
          return r.json();
        })
        .then(function(d) {
          if (d === null) return;
          if (btn) { btn.disabled = false; btn.innerHTML = btn._gtOriginalHtml; }
          if (d.ok && d.success) {
            window.GTToast && GTToast.success(d.success);
            setTimeout(function() { location.reload(); }, 1200);
          } else if (d.ok) {
            window.GTToast && GTToast.success('Opera\u00e7\u00e3o realizada com sucesso!');
            setTimeout(function() { location.reload(); }, 1200);
          } else if (d.error) {
            window.GTToast && GTToast.error(d.error);
          } else {
            window.GTToast && GTToast.error('Erro desconhecido.');
          }
        })
        .catch(function() {
          if (btn) { btn.disabled = false; btn.innerHTML = btn._gtOriginalHtml; }
          window.GTToast && GTToast.error('Erro de conex\u00e3o. Tente novamente.');
        });
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAjaxForms);
  } else {
    initAjaxForms();
  }
  setInterval(initAjaxForms, 2000);
})();
