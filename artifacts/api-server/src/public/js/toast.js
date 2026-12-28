/*
 * Grupo Turbo — Toast Notification System
 * Elegant, auto-dismissing toast notifications that match the design system.
 */

(function() {
  'use strict';

  var toastContainer = null;
  var toastId = 0;
  var activeToasts = [];

  function ensureContainer() {
    if (toastContainer) return;
    toastContainer = document.createElement('div');
    toastContainer.id = 'gt-toast-container';
    toastContainer.style.cssText = 'position:fixed;top:1rem;right:1rem;z-index:99999;display:flex;flex-direction:column;gap:.6rem;max-width:380px;pointer-events:none;transition:all .3s ease;';
    document.body.appendChild(toastContainer);
  }

  function createToast(message, type, duration) {
    ensureContainer();
    duration = duration || 4000;
    type = type || 'success';

    var id = 'gt-toast-' + (++toastId);
    var iconMap = {
      success: 'bi-check-circle-fill',
      error:   'bi-x-circle-fill',
      info:    'bi-info-circle-fill',
      warning: 'bi-exclamation-triangle-fill'
    };
    var colorMap = {
      success: { bg: 'rgba(34,197,94,.14)', border: 'rgba(34,197,94,.3)', color: '#22c55e', icon: '#22c55e' },
      error:   { bg: 'rgba(239,68,68,.12)', border: 'rgba(239,68,68,.3)', color: '#f87171', icon: '#f87171' },
      info:    { bg: 'rgba(96,165,250,.12)', border: 'rgba(96,165,250,.3)', color: '#60a5fa', icon: '#60a5fa' },
      warning: { bg: 'rgba(245,158,11,.12)', border: 'rgba(245,158,11,.3)', color: '#f59e0b', icon: '#f59e0b' }
    };
    var c = colorMap[type] || colorMap.success;

    var el = document.createElement('div');
    el.id = id;
    el.style.cssText = 'pointer-events:auto;display:flex;align-items:flex-start;gap:.65rem;padding:.75rem 1rem;border-radius:12px;backdrop-filter:blur(12px);font-size:.82rem;font-weight:600;line-height:1.4;box-shadow:0 8px 28px rgba(0,0,0,.35);animation:gtToastIn .3s ease;transform-origin:top right;background:' + c.bg + ';border:1px solid ' + c.border + ';color:' + c.color + ';';
    el.innerHTML = '<i class="bi ' + (iconMap[type] || iconMap.success) + '" style="font-size:1.05rem;flex-shrink:0;margin-top:.05rem;color:' + c.icon + '"></i>' +
      '<span style="flex:1;min-width:0">' + message + '</span>' +
      '<button style="background:none;border:none;color:' + c.color + ';font-size:1rem;cursor:pointer;padding:0;line-height:1;opacity:.6;flex-shrink:0;margin-left:.2rem" onclick="GTToast.dismiss(\'' + id + '\')">&times;</button>';

    toastContainer.appendChild(el);
    activeToasts.push(id);

    var timer = setTimeout(function() { GTToast.dismiss(id); }, duration);
    el._gtTimer = timer;

    return id;
  }

  function dismiss(id) {
    var el = document.getElementById(id);
    if (!el) return;
    clearTimeout(el._gtTimer);
    el.style.animation = 'gtToastOut .25s ease forwards';
    setTimeout(function() {
      if (el.parentNode) el.parentNode.removeChild(el);
      activeToasts = activeToasts.filter(function(t) { return t !== id; });
    }, 260);
  }

  // Inject keyframes once
  if (!document.getElementById('gt-toast-styles')) {
    var style = document.createElement('style');
    style.id = 'gt-toast-styles';
    style.textContent =
      '@keyframes gtToastIn{from{opacity:0;transform:translateX(20px) scale(.95)}to{opacity:1;transform:translateX(0) scale(1)}}' +
      '@keyframes gtToastOut{from{opacity:1;transform:translateX(0) scale(1)}to{opacity:0;transform:translateX(20px) scale(.95)}}';
    document.head.appendChild(style);
  }

  window.GTToast = {
    success: function(msg, dur) { return createToast(msg, 'success', dur); },
    error:   function(msg, dur) { return createToast(msg, 'error', dur); },
    info:    function(msg, dur) { return createToast(msg, 'info', dur); },
    warning: function(msg, dur) { return createToast(msg, 'warning', dur); },
    dismiss: dismiss
  };
})();
