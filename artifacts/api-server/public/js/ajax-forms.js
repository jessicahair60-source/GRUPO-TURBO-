/*
 * Grupo Turbo — Auto-AJAX for POST forms
 * Intercepts all form POSTs and shows toast notifications.
 * Preserves full-page behavior for file uploads and non-JSON responses.
 * Supports data-confirm="message" attribute for confirm dialogs.
 */

(function() {
  'use strict';

  function initAjaxForms() {
    document.querySelectorAll('form[method="POST"], form[method="post"]').forEach(function(form) {
      if (form._gtAjaxBound) return;
      form._gtAjaxBound = true;

      // Skip multipart/file uploads (those stay full-page)
      if (form.enctype === 'multipart/form-data') return;

      form.addEventListener('submit', function(e) {
        if (form.hasAttribute('data-no-ajax')) return;

        var btn = form.querySelector('button[type="submit"]');
        if (btn && btn.disabled) return;

        // Handle data-confirm attribute (safer than eval'ing onsubmit)
        var confirmMsg = form.getAttribute('data-confirm');
        if (confirmMsg) {
          if (!window.confirm(confirmMsg)) { e.preventDefault(); return; }
        }

        e.preventDefault();

        if (btn) {
          btn.disabled = true;
          btn._gtOriginalHtml = btn.innerHTML;
          btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Aguarde...';
        }

        var fd = new FormData(form);
        var action = form.action || location.href;

        fetch(action, {
          method: 'POST',
          body: fd,
          headers: { 'X-Requested-With': 'XMLHttpRequest' }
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
