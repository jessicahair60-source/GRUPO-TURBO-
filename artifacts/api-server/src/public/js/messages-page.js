/* ── card search ── */
function filterCards() {
  var q = document.getElementById('msgSearch').value.toLowerCase();
  document.querySelectorAll('.mf-card').forEach(function(c) {
    c.style.display = (q === '' || (c.dataset.search || '').includes(q)) ? '' : 'none';
  });
}

/* ── detail expand ── */
function toggleDetail(btn) {
  var card = btn.closest('.mf-card');
  var exp  = card.querySelector('.mf-detail-expand');
  var open = exp.classList.toggle('open');
  btn.innerHTML = open ? '<i class="bi bi-eye-slash"></i> Ocultar' : '<i class="bi bi-eye"></i> Ver detalhes';
}

/* ── wizard state ── */
var wizStep = 1;

/* ── day helpers ── */
function setAllDays(checked) {
  for (var i = 0; i <= 6; i++) {
    var el = document.getElementById('dp' + i);
    if (el) el.checked = checked;
  }
  updateDaysHint();
  updatePreview();
}
function setWeekdays() {
  for (var i = 0; i <= 6; i++) {
    var el = document.getElementById('dp' + i);
    if (el) el.checked = (i >= 1 && i <= 5);
  }
  updateDaysHint();
  updatePreview();
}
function getDaysLabel() {
  var names = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  var sel = [];
  for (var i = 0; i <= 6; i++) {
    var el = document.getElementById('dp' + i);
    if (el && el.checked) sel.push(names[i]);
  }
  if (sel.length === 0) return 'Nenhum dia selecionado';
  if (sel.length === 7) return 'Todos os dias';
  if (sel.length === 5 && !document.getElementById('dp0').checked && !document.getElementById('dp6').checked) return 'Dias úteis';
  return sel.join(', ');
}
function updateDaysHint() {
  var h = document.getElementById('daysHint');
  if (h) h.textContent = getDaysLabel();
}

/* ── group helpers ── */
function toggleGrp(item) {
  var cb = item.querySelector('input[type="checkbox"]');
  if (cb) cb.checked = !cb.checked;
  updateGroupsHint();
  updatePreview();
}
function toggleAllGroups() {
  var cbs = document.querySelectorAll('#grpPickGrid input[type="checkbox"]');
  var anyUnchecked = Array.from(cbs).some(function(c){ return !c.checked; });
  cbs.forEach(function(c){ c.checked = anyUnchecked; });
  updateGroupsHint();
  updatePreview();
}
function getGroupsLabel() {
  var cbs = document.querySelectorAll('#grpPickGrid input[type="checkbox"]');
  if (!cbs || cbs.length === 0) return 'Todos';
  var sel = Array.from(cbs).filter(function(c){ return c.checked; });
  if (sel.length === cbs.length) return 'Todos (' + cbs.length + ')';
  if (sel.length === 0) return 'Nenhum grupo';
  return sel.length + ' grupo(s)';
}
function updateGroupsHint() {
  var h = document.getElementById('grpsHint');
  if (h) h.textContent = getGroupsLabel();
}

function openNewMsg() {
  var overlay = document.getElementById('wizardOverlay');
  overlay.style.display = 'flex';
  document.body.style.overflow = 'hidden';

  wizStep = 1;

  var form = document.getElementById('newMsgForm');
  try { if (form) form.reset(); } catch(e) {}

  setAllDays(true);
  document.querySelectorAll('#grpPickGrid input[type="checkbox"]').forEach(function(c){ c.checked = true; });
  updateGroupsHint();

  if (window.msgSB) window.msgSB.reset();

  gotoStep(1);
}

function closeNewMsg() {
  document.getElementById('wizardOverlay').style.display = 'none';
  document.body.style.overflow = '';
}

function gotoStep(n) {
  wizStep = n;
  for (var i = 1; i <= 3; i++) {
    var panel = document.getElementById('wpanel-' + i);
    var pill  = document.getElementById('wstep-' + i);
    if (panel) panel.style.display = (i === n) ? 'block' : 'none';
    if (pill) {
      pill.classList.toggle('active', i === n);
      pill.classList.toggle('done', i < n);
    }
  }
  var pct = [33, 66, 100][n - 1];
  document.getElementById('wizProgressBar').style.width = pct + '%';
  document.getElementById('wBtnBack').style.display      = n > 1 ? 'flex' : 'none';
  document.getElementById('wBtnNext').style.display      = n < 3 ? 'flex' : 'none';
  document.getElementById('wBtnSaveProxy').style.display = n === 3 ? 'flex' : 'none';
  if (n === 3) fillReview();
  updatePreview();
}

function wizardStep(dir) {
  var next = wizStep + dir;
  if (next < 1 || next > 3) return;
  gotoStep(next);
}

function setQuickTime(t) {
  document.getElementById('wSendTime').value = t;
  document.querySelectorAll('.wiz-time-btn').forEach(function(b) {
    b.classList.toggle('active', b.textContent.includes(t));
  });
  updatePreview();
}

function updatePreview() {
  var d = document.getElementById('wSendDate') ? document.getElementById('wSendDate').value : '';
  var t = document.getElementById('wSendTime').value;
  var repeatEls = document.getElementsByName('repeat_mode');
  var repeat = 'Diariamente';
  for (var i = 0; i < repeatEls.length; i++) { if (repeatEls[i].checked) { repeat = repeatEls[i].value === 'auto' ? 'Por intervalo' : 'Diariamente'; } }
  var activeEl = document.getElementById('wActive');
  var active = activeEl ? activeEl.checked : true;
  updateDaysHint();
  updateGroupsHint();

  var timeStr = d ? (d.split('-').reverse().join('/') + (t ? ' às ' + t : '')) : (t || '—');
  var timeEl = document.getElementById('prev-time-repeat');
  if (timeEl) timeEl.textContent = timeStr + ' · ' + (d ? 'Data Fixa' : repeat);
  var statusEl = document.getElementById('prev-status');
  if (statusEl) statusEl.textContent = active ? 'Ativa' : 'Pausada';

  var blockCount = window.msgSB ? window.msgSB.getBlockCount() : 0;
  var strip = blockCount + ' bloco' + (blockCount !== 1 ? 's' : '');
  var stripEl = document.getElementById('prev-content-strip');
  if (stripEl) stripEl.textContent = strip;
}

function fillReview() {
  var d = document.getElementById('wSendDate') ? document.getElementById('wSendDate').value : '';
  var t = document.getElementById('wSendTime').value;
  var repeatEls = document.getElementsByName('repeat_mode');
  var repeat = 'Diariamente';
  for (var i = 0; i < repeatEls.length; i++) { if (repeatEls[i].checked) { repeat = repeatEls[i].value === 'auto' ? 'Por intervalo' : 'Diariamente'; } }
  var activeEl = document.getElementById('wActive');
  var active = activeEl ? activeEl.checked : true;

  var rvTime = document.getElementById('rv-time');
  if (rvTime) rvTime.textContent = d ? (d.split('-').reverse().join('/') + (t ? ' às ' + t : '')) : (t || 'Automático');
  var rvRep  = document.getElementById('rv-repeat');  if (rvRep)    rvRep.textContent    = d ? 'Disparo Único' : repeat;
  var rvDays = document.getElementById('rv-days');    if (rvDays)   rvDays.textContent   = d ? 'Data Específica' : getDaysLabel();
  var rvGrps = document.getElementById('rv-groups');  if (rvGrps)   rvGrps.textContent   = getGroupsLabel();
  var rvStat = document.getElementById('rv-status');
  if (rvStat) rvStat.innerHTML = active
    ? '<span class="mf-status-pill pill-active"><i class="bi bi-check-circle-fill"></i> Ativa</span>'
    : '<span class="mf-status-pill pill-paused"><i class="bi bi-pause-circle-fill"></i> Pausada</span>';

  var blockCount = window.msgSB ? window.msgSB.getBlockCount() : 0;
  var rvContent = document.getElementById('rv-content');
  if (rvContent) rvContent.innerHTML =
    '<span class="sb-summary-chip"><i class="bi bi-collection-play-fill me-1"></i>' +
    blockCount + ' bloco' + (blockCount !== 1 ? 's' : '') + ' de mensagem</span>';

  var rvRow = document.getElementById('rv-media-row');
  if (rvRow) rvRow.style.display = 'none';
}

/* ── Edit modal ── */
function openEdit(id) {
  fetch('/api/messages/' + id)
    .then(function(r){ return r.json(); })
    .then(function(m) {
      var form = document.getElementById('editForm');
      form.action = '/messages/' + id + '/edit';
      var editSendDate = document.getElementById('editSendDate');
      if (editSendDate) editSendDate.value = m.send_date || '';
      document.getElementById('editSendTime').value = (m.send_hour !== null)
        ? String(m.send_hour).padStart(2,'0') + ':' + String(m.send_minute||0).padStart(2,'0') : '';

      if (m.blocks && window.editSB) {
        // Blocks-based message: use SequenceBuilder for editing
        window._editMode = 'blocks';
        var blocks = typeof m.blocks === 'string' ? JSON.parse(m.blocks) : m.blocks;
        window.editSB.loadBlocks(blocks);
        document.getElementById('editBlocksSection').style.display = '';
        document.getElementById('editLegacySection').style.display = 'none';
      } else {
        // Legacy message: plain content + optional media
        window._editMode = 'legacy';
        document.getElementById('editBlocksSection').style.display = 'none';
        document.getElementById('editLegacySection').style.display = '';
        document.getElementById('editContent').value = m.content || '';
        document.getElementById('editKeepMedia').value = '1';
        var grid = document.getElementById('editCurrentMediaGrid');
        grid.innerHTML = '';
        var mediaBlock = document.getElementById('editCurrentMedia');
        if (m.media_paths) {
          try {
            JSON.parse(m.media_paths).forEach(function(p) {
              var item = document.createElement('div'); item.className = 'wiz-media-item';
              if (/\.(mp4|mov|avi|mkv|3gp)$/i.test(p)) {
                item.innerHTML = '<i class="bi bi-camera-video-fill"></i><span>' + p.split('/').pop() + '</span>';
              } else { item.innerHTML = '<img src="/' + p + '" loading="lazy">'; }
              grid.appendChild(item);
            });
            mediaBlock.style.display = '';
          } catch(e) { mediaBlock.style.display = 'none'; }
        } else { mediaBlock.style.display = 'none'; }
      }

      new bootstrap.Modal(document.getElementById('editModal')).show();
    });
}

function removeCurrentMedia() {
  document.getElementById('editKeepMedia').value = '0';
  document.getElementById('editCurrentMedia').style.display = 'none';
}

function submitEdit() {
  var form = document.getElementById('editForm');
  var btn  = document.getElementById('editSaveBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = '<div class="spinner-border spinner-border-sm me-1"></div> Salvando...'; }

  var fd = new FormData();
  var sendDate = document.getElementById('editSendDate') ? document.getElementById('editSendDate').value : '';
  fd.append('send_date', sendDate);
  var sendTime = document.getElementById('editSendTime').value;
  if (sendTime) fd.append('send_time', sendTime);

  if (window._editMode === 'blocks' && window.editSB) {
    if (!window.editSB.hasContent()) {
      if (btn) { btn.disabled = false; btn.innerHTML = '<i class="bi bi-floppy-fill me-1"></i>Salvar'; }
      if (window.GTToast) window.GTToast.error('Adicione pelo menos um bloco com conteúdo.');
      return;
    }
    window.editSB.appendToFormData(fd);
  } else {
    var content = document.getElementById('editContent').value;
    fd.append('content', content);
    fd.append('keep_media', document.getElementById('editKeepMedia').value || '1');
    var mediaInput = document.getElementById('editMediaInput');
    if (mediaInput && mediaInput.files) {
      for (var i = 0; i < mediaInput.files.length; i++) {
        fd.append('media', mediaInput.files[i]);
      }
    }
  }

  fetch(form.action, {
    method: 'POST',
    headers: { 'x-requested-with': 'XMLHttpRequest' },
    body: fd
  })
  .then(function(r) { return r.json(); })
  .then(function(d) {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="bi bi-floppy-fill me-1"></i>Salvar'; }
    var modalEl = document.getElementById('editModal');
    var modal = bootstrap.Modal.getInstance(modalEl);
    if (modal) modal.hide();
    if (d.ok) {
      if (window.GTToast) window.GTToast.success(d.success || 'Mensagem atualizada!');
      setTimeout(function() { location.reload(); }, 900);
    } else {
      if (window.GTToast) window.GTToast.error(d.error || 'Erro ao salvar.');
    }
  })
  .catch(function() {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="bi bi-floppy-fill me-1"></i>Salvar'; }
    if (window.GTToast) window.GTToast.error('Erro de conexão. Tente novamente.');
  });
}

/* ── Disparo Rápido ── */
var _qsGroups = [];

function openQuickSend() {
  document.getElementById('qsResult').style.display = 'none';
  document.getElementById('qsSendBtn').disabled = false;
  document.getElementById('qsSendBtn').innerHTML = '<i class="bi bi-send-fill"></i> Enviar Agora';
  document.getElementById('qsOverlay').style.display = 'flex';
  document.body.style.overflow = 'hidden';
  if (window.qsSB) window.qsSB.reset();
  qsLoadGroups();
}

function closeQuickSend() {
  document.getElementById('qsOverlay').style.display = 'none';
  document.body.style.overflow = '';
}

function qsOverlayClick(e) {
  if (e.target === document.getElementById('qsOverlay')) closeQuickSend();
}

/* ── WhatsApp text formatter ── */
function formatWaText(text) {
  if (!text) return '';
  var B = String.fromCharCode(96);
  var html = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  var triple = B+B+B;
  var parts = html.split(triple);
  for (var i = 1; i < parts.length; i += 2) { parts[i] = '<code>' + parts[i] + '</code>'; }
  html = parts.join('');
  var parts2 = html.split(B);
  for (var j = 1; j < parts2.length; j += 2) { parts2[j] = '<code>' + parts2[j] + '</code>'; }
  html = parts2.join('');
  html = html
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\*(.+?)\*/g, '<b>$1</b>')
    .replace(/_(.+?)_/g, '<i>$1</i>')
    .replace(/~(.+?)~/g, '<s>$1</s>')
    .replace(/(https?:\/\/[^\s]+)/g, '<a href="$1" target="_blank" style="color:#039be5;text-decoration:none">$1</a>')
    .replace(/\n/g, '<br>');
  return html;
}

function qsLoadGroups() {
  var list = document.getElementById('qsGroupList');
  if (_qsGroups.length > 0) { qsRenderGroups(); return; }
  list.innerHTML = '<div style="text-align:center;padding:1rem;color:rgba(255,255,255,.35);font-size:.82rem"><div class="spinner-border spinner-border-sm me-1"></div> Carregando...</div>';
  fetch('/api/whatsapp/groups')
    .then(function(r) { return r.json(); })
    .then(function(d) {
      _qsGroups = d.groups || [];
      qsRenderGroups();
      qsUpdateGroupCount();
    })
    .catch(function() {
      list.innerHTML = '<div style="color:#ff5252;font-size:.82rem;padding:.5rem">Erro ao carregar grupos.</div>';
    });
}

function qsRenderGroups() {
  var list = document.getElementById('qsGroupList');
  if (_qsGroups.length === 0) {
    list.innerHTML = '<div style="color:rgba(255,170,0,.8);font-size:.82rem;padding:.4rem"><i class="bi bi-exclamation-triangle me-1"></i>Nenhum grupo conectado.</div>';
    return;
  }
  list.innerHTML = _qsGroups.map(function(g) {
    return '<div class="qs-grp-item">' +
      '<input type="checkbox" id="qsgrp' + g.id + '" value="' + g.id + '" checked onchange="qsUpdateGroupCount()">' +
      '<label for="qsgrp' + g.id + '">' +
        '<div class="qs-chk"><i class="bi bi-check2" style="font-size:.72rem;color:#fff"></i></div>' +
        g.name +
      '</label>' +
    '</div>';
  }).join('');
  qsUpdateGroupCount();
}

function qsToggleAll(val) {
  document.querySelectorAll('#qsGroupList input[type="checkbox"]').forEach(function(c){ c.checked = val; });
  qsUpdateGroupCount();
}

function qsUpdateGroupCount() {
  var cbs = document.querySelectorAll('#qsGroupList input[type="checkbox"]');
  var sel = Array.from(cbs).filter(function(c){ return c.checked; }).length;
  var el = document.getElementById('qsGroupCount');
  if (el) el.textContent = sel + ' de ' + cbs.length + ' grupo(s) selecionado(s)';
}

function doQuickSend() {
  var qsSB = window.qsSB;
  if (!qsSB || !qsSB.hasContent()) {
    showQsError('Adicione pelo menos um bloco com conteúdo.');
    return;
  }

  var cbs = document.querySelectorAll('#qsGroupList input[type="checkbox"]:checked');
  var groupIds = Array.from(cbs).map(function(c){ return parseInt(c.value); });
  if (groupIds.length === 0) { showQsError('Selecione pelo menos um grupo.'); return; }

  var btn = document.getElementById('qsSendBtn');
  var resEl = document.getElementById('qsResult');
  btn.disabled = true;
  btn.innerHTML = '<div class="spinner-border spinner-border-sm me-2"></div> Enviando...';
  resEl.style.display = 'none';

  var fd = new FormData();
  qsSB.appendToFormData(fd);
  fd.append('group_ids', JSON.stringify(groupIds));

  fetch('/api/whatsapp/quick-send', { method: 'POST', body: fd })
  .then(function(r) { return r.json(); })
  .then(function(d) {
    btn.disabled = false;
    btn.innerHTML = '<i class="bi bi-send-fill"></i> Enviar Agora';
    if (d.ok) {
      resEl.className = 'qs-result ok';
      resEl.innerHTML = '<i class="bi bi-check-circle-fill me-1"></i> Enviado para <strong>' + d.sent + '</strong> grupo(s)' + (d.errors > 0 ? ' · ' + d.errors + ' erro(s)' : '') + '.';
      if (window.GTToast) { window.GTToast.success('Enviado para ' + d.sent + ' grupo(s) com sucesso!'); }
      qsSB.reset();
    } else {
      resEl.className = 'qs-result err'; resEl.textContent = d.error || 'Erro ao enviar.';
      if (window.GTToast) { window.GTToast.error(d.error || 'Erro ao enviar.'); }
    }
    resEl.style.display = '';
  })
  .catch(function() {
    btn.disabled = false;
    btn.innerHTML = '<i class="bi bi-send-fill"></i> Enviar Agora';
    resEl.className = 'qs-result err'; resEl.textContent = 'Erro de conexão. Tente novamente.'; resEl.style.display = '';
    if (window.GTToast) { window.GTToast.error('Erro de conexão. Tente novamente.'); }
  });
}

function showQsError(msg) {
  var resEl = document.getElementById('qsResult');
  resEl.className = 'qs-result err'; resEl.textContent = msg; resEl.style.display = '';
}

function submitNewMsgBlocks() {
  var msgSB = window.msgSB;
  if (!msgSB || !msgSB.hasContent()) {
    if (window.GTToast) window.GTToast.error('Adicione pelo menos um bloco com conteúdo na Sequência.');
    gotoStep(1);
    return;
  }

  var btn = document.getElementById('wBtnSaveProxy');
  if (btn) { btn.disabled = true; btn.innerHTML = '<div class="spinner-border spinner-border-sm me-2"></div> Salvando...'; }

  var fd = new FormData();
  msgSB.appendToFormData(fd);

  var sendDate = document.getElementById('wSendDate');
  if (sendDate && sendDate.value) fd.append('send_date', sendDate.value);

  var sendTime = document.getElementById('wSendTime');
  if (sendTime && sendTime.value) fd.append('send_time', sendTime.value);

  document.querySelectorAll('[name="send_days"]:checked').forEach(function(cb){ fd.append('send_days', cb.value); });
  document.querySelectorAll('#grpPickGrid [name="group_ids"]:checked').forEach(function(cb){ fd.append('group_ids', cb.value); });

  var activeEl = document.getElementById('wActive');
  if (activeEl && activeEl.checked) fd.append('active_flag', '1');

  fetch('/messages', {
    method: 'POST',
    headers: { 'x-requested-with': 'XMLHttpRequest' },
    body: fd
  })
  .then(function(r) { return r.json(); })
  .then(function(d) {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="bi bi-floppy-fill"></i> Salvar Sequência'; }
    if (d.ok) {
      closeNewMsg();
      if (window.GTToast) window.GTToast.success(d.success || 'Sequência criada com sucesso!');
      setTimeout(function(){ location.reload(); }, 900);
    } else {
      if (window.GTToast) window.GTToast.error(d.error || 'Erro ao salvar. Tente novamente.');
    }
  })
  .catch(function() {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="bi bi-floppy-fill"></i> Salvar Sequência'; }
    if (window.GTToast) window.GTToast.error('Erro de conexão. Tente novamente.');
  });
}
