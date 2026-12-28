/*
 * Grupo Turbo — Messages Page JS
 * Handles wizard, quick send, edit modal, card interactions.
 */

(function() {
  'use strict';

  /* ══════════════════════════════════════════════════════
     WIZARD STATE
  ══════════════════════════════════════════════════════ */
  var wizStep = 1;
  var wizAudioBlob = null;
  var wizAudioInterval = null;
  var wizAudioElapsed = 0;
  var wizMediaRecorder = null;

  /* ── open / close ── */
  window.openNewMsg = function() {
    var overlay = document.getElementById('wizardOverlay');
    if (!overlay) return;
    overlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';
    wizGoto(1);
  };

  window.closeNewMsg = function() {
    var overlay = document.getElementById('wizardOverlay');
    if (!overlay) return;
    overlay.style.display = 'none';
    document.body.style.overflow = '';
    resetWizard();
  };

  function resetWizard() {
    wizStep = 1;
    wizAudioBlob = null;
    wizAudioElapsed = 0;
    if (wizAudioInterval) { clearInterval(wizAudioInterval); wizAudioInterval = null; }
    if (wizMediaRecorder && wizMediaRecorder.state !== 'inactive') {
      try { wizMediaRecorder.stop(); wizMediaRecorder.stream.getTracks().forEach(function(t){ t.stop(); }); } catch(e){}
    }
    var form = document.getElementById('newMsgForm');
    if (form) form.reset();
    var imgPrev = document.getElementById('wImgPreview');
    var vidPrev = document.getElementById('wVidPreview');
    if (imgPrev) imgPrev.innerHTML = '';
    if (vidPrev) vidPrev.innerHTML = '';
    var recIdle = document.getElementById('recIdle');
    var recRec  = document.getElementById('recRecording');
    var recDone = document.getElementById('recDone');
    var recConf = document.getElementById('recConfirmed');
    if (recIdle) recIdle.style.display = '';
    if (recRec)  recRec.style.display  = 'none';
    if (recDone) recDone.style.display = 'none';
    if (recConf) recConf.style.display = 'none';
    var injected = document.getElementById('wizAudioInput');
    if (injected) injected.remove();
  }

  /* ── navigate wizard ── */
  function wizGoto(step) {
    wizStep = step;
    for (var i = 1; i <= 4; i++) {
      var panel = document.getElementById('wpanel-' + i);
      if (panel) panel.style.display = i === step ? '' : 'none';
      var pill = document.getElementById('wstep-' + i);
      if (pill) {
        pill.classList.toggle('active', i <= step);
        pill.classList.toggle('done', i < step);
      }
    }
    var bar = document.getElementById('wizProgressBar');
    if (bar) bar.style.width = (step * 25) + '%';

    var backBtn = document.getElementById('wBtnBack');
    var nextBtn = document.getElementById('wBtnNext');
    var saveBtn = document.getElementById('wBtnSaveProxy');
    if (backBtn) backBtn.style.display = step > 1 ? '' : 'none';
    if (nextBtn) nextBtn.style.display = step < 4 ? '' : 'none';
    if (saveBtn) saveBtn.style.display = step === 4 ? '' : 'none';
    if (step === 4) updateReview();
    updatePreview();
  }

  window.wizardStep = function(dir) {
    if (dir === 1 && wizStep === 1) {
      var content = document.getElementById('wContent');
      var hasAudio = !!document.getElementById('wizAudioInput');
      var hasImg = document.querySelectorAll('#wImgInput')[0];
      var hasVid = document.querySelectorAll('#wVidInput')[0];
      var hasMedia = (hasImg && hasImg.files.length > 0) || (hasVid && hasVid.files.length > 0) || hasAudio;
      if ((!content || !content.value.trim()) && !hasMedia) {
        window.GTToast && GTToast.warning('Adicione um texto ou mídia antes de continuar.');
        return;
      }
    }
    var next = wizStep + dir;
    if (next >= 1 && next <= 4) wizGoto(next);
  };

  /* ── preview/review ── */
  window.updatePreview = function() {
    var content = document.getElementById('wContent');
    var charEl  = document.getElementById('wCharCount');
    var previewTime   = document.getElementById('prev-time-repeat');
    var previewStatus = document.getElementById('prev-status');
    var previewMsg    = document.getElementById('prev-content-strip');

    var txt = content ? content.value : '';
    if (charEl) charEl.textContent = txt.length + ' caracteres';

    var time = document.getElementById('wSendTime');
    var timeVal = time ? time.value : '';
    var repeat = document.querySelector('input[name="repeat_mode"]:checked');
    var repeatVal = repeat ? repeat.value : 'daily';
    if (previewTime) previewTime.textContent = (timeVal || '🔄 Auto') + ' · ' + (repeatVal === 'daily' ? 'Diariamente' : 'Intervalo');

    var active = document.getElementById('wActive');
    if (previewStatus) previewStatus.textContent = (!active || active.checked) ? 'Ativa' : 'Pausada';
    if (previewMsg) previewMsg.textContent = txt.slice(0, 60) || 'Sem conteúdo';

    updateDaysHint();
    updateGroupsHint();
  };

  function updateReview() {
    var timeEl   = document.getElementById('wSendTime');
    var activeEl = document.getElementById('wActive');
    var repeatEl = document.querySelector('input[name="repeat_mode"]:checked');

    var names = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
    var checked = [0,1,2,3,4,5,6].filter(function(d) {
      var cb = document.getElementById('dp' + d);
      return cb && cb.checked;
    });

    var rvTime   = document.getElementById('rv-time');
    var rvRepeat = document.getElementById('rv-repeat');
    var rvDays   = document.getElementById('rv-days');
    var rvGroups = document.getElementById('rv-groups');
    var rvStatus = document.getElementById('rv-status');
    var rvContent= document.getElementById('rv-content');

    if (rvTime)   rvTime.textContent   = (timeEl && timeEl.value) ? timeEl.value : '🔄 Rotação automática';
    if (rvRepeat) rvRepeat.textContent = (repeatEl && repeatEl.value === 'auto') ? 'Por intervalo' : 'Diariamente';
    if (rvDays)   rvDays.textContent   = checked.length === 7 ? 'Todos' : (checked.length === 0 ? 'Nenhum' : checked.map(function(d){ return names[d]; }).join(', '));
    if (rvGroups) {
      var grpAll     = document.querySelectorAll('#grpPickGrid input[type=checkbox]');
      var grpChecked = document.querySelectorAll('#grpPickGrid input[type=checkbox]:checked');
      rvGroups.textContent = grpAll.length === 0 ? 'Todos os grupos'
        : (grpChecked.length === grpAll.length ? 'Todos (' + grpAll.length + ')' : grpChecked.length + '/' + grpAll.length + ' grupos');
    }
    if (rvStatus) {
      var isActive = !activeEl || activeEl.checked;
      rvStatus.innerHTML = isActive
        ? '<span class="mf-status-pill pill-active"><i class="bi bi-check-circle-fill"></i> Ativa</span>'
        : '<span class="mf-status-pill pill-paused"><i class="bi bi-pause-circle-fill"></i> Pausada</span>';
    }
    var wContent = document.getElementById('wContent');
    if (rvContent) rvContent.textContent = (wContent && wContent.value) ? wContent.value : '—';

    var imgFiles = document.getElementById('wImgInput');
    var vidFiles = document.getElementById('wVidInput');
    var imgCount = imgFiles ? imgFiles.files.length : 0;
    var vidCount = vidFiles ? vidFiles.files.length : 0;
    var audioCount = document.getElementById('wizAudioInput') ? 1 : 0;
    var mediaTotal = imgCount + vidCount + audioCount;

    var rvMediaRow = document.getElementById('rv-media-row');
    var rvMedia    = document.getElementById('rv-media');
    if (rvMediaRow) rvMediaRow.style.display = mediaTotal > 0 ? '' : 'none';
    if (rvMedia && mediaTotal > 0) {
      var parts = [];
      if (imgCount > 0)   parts.push(imgCount + ' imagem(ns)');
      if (vidCount > 0)   parts.push(vidCount + ' vídeo(s)');
      if (audioCount > 0) parts.push('1 áudio');
      rvMedia.textContent = parts.join(', ');
    }
  }

  /* ── schedule helpers ── */
  window.setQuickTime = function(t) {
    var el = document.getElementById('wSendTime');
    if (el) { el.value = t; updatePreview(); }
  };

  window.setAllDays = function(all) {
    for (var d = 0; d <= 6; d++) {
      var cb = document.getElementById('dp' + d);
      if (cb) cb.checked = all;
    }
    updateDaysHint();
  };

  window.setWeekdays = function() {
    for (var d = 0; d <= 6; d++) {
      var cb = document.getElementById('dp' + d);
      if (cb) cb.checked = (d >= 1 && d <= 5);
    }
    updateDaysHint();
  };

  function updateDaysHint() {
    var names = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
    var checked = [0,1,2,3,4,5,6].filter(function(d) {
      var cb = document.getElementById('dp' + d);
      return cb && cb.checked;
    });
    var hint = document.getElementById('daysHint');
    if (!hint) return;
    if (checked.length === 7 || checked.length === 0) hint.textContent = 'Todos os dias';
    else if (checked.length === 5 && checked.join(',') === '1,2,3,4,5') hint.textContent = 'Dias úteis (Seg–Sex)';
    else hint.textContent = checked.map(function(d){ return names[d]; }).join(', ');
  }

  /* ── group picker ── */
  window.toggleAllGroups = function() {
    var all = document.querySelectorAll('#grpPickGrid input[type=checkbox]');
    var someUnchecked = Array.from(all).some(function(cb){ return !cb.checked; });
    all.forEach(function(cb){ cb.checked = someUnchecked; });
    updateGroupsHint();
  };

  window.toggleGrp = function(el) {
    var cb = el.querySelector('input[type=checkbox]');
    if (cb) { cb.checked = !cb.checked; updateGroupsHint(); }
  };

  function updateGroupsHint() {
    var all     = document.querySelectorAll('#grpPickGrid input[type=checkbox]');
    var checked = document.querySelectorAll('#grpPickGrid input[type=checkbox]:checked');
    var hint = document.getElementById('grpsHint');
    if (!hint) return;
    hint.textContent = checked.length === all.length
      ? 'Todos os grupos selecionados (' + all.length + ')'
      : checked.length + ' de ' + all.length + ' grupos';
  }

  /* ── wizard media upload ── */
  window.addFiles = function(files, type) {
    var grid = type === 'img' ? document.getElementById('wImgPreview') : document.getElementById('wVidPreview');
    if (!grid) return;
    Array.from(files).forEach(function(file) {
      var url = URL.createObjectURL(file);
      var wrap = document.createElement('div');
      wrap.style.cssText = 'display:inline-block;margin:.25rem;position:relative';
      if (type === 'img') {
        wrap.innerHTML = '<img src="' + url + '" style="width:80px;height:80px;object-fit:cover;border-radius:8px;border:1px solid rgba(255,255,255,.1)">';
      } else {
        wrap.innerHTML = '<video src="' + url + '" style="width:80px;height:80px;object-fit:cover;border-radius:8px;border:1px solid rgba(255,255,255,.1)" muted></video>';
      }
      grid.appendChild(wrap);
    });
    updatePreview();
  };

  /* ── wizard audio recording ── */
  window.startRecording = function() {
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function(stream) {
      var chunks = [];
      wizMediaRecorder = new MediaRecorder(stream);
      wizMediaRecorder.ondataavailable = function(e){ if (e.data.size > 0) chunks.push(e.data); };
      wizMediaRecorder.onstop = function() {
        wizAudioBlob = new Blob(chunks, { type: 'audio/ogg; codecs=opus' });
        var url = URL.createObjectURL(wizAudioBlob);
        var player = document.getElementById('recAudioPlayer');
        if (player) player.src = url;
        clearInterval(wizAudioInterval);
        wizAudioInterval = null;
        document.getElementById('recRecording').style.display = 'none';
        document.getElementById('recDone').style.display = '';
      };
      wizMediaRecorder.start();
      wizAudioElapsed = 0;
      document.getElementById('recTimer').textContent = '0:00';
      document.getElementById('recIdle').style.display = 'none';
      document.getElementById('recRecording').style.display = '';
      wizAudioInterval = setInterval(function() {
        wizAudioElapsed++;
        var m = Math.floor(wizAudioElapsed / 60);
        var s = wizAudioElapsed % 60;
        document.getElementById('recTimer').textContent = m + ':' + String(s).padStart(2,'0');
      }, 1000);
    }).catch(function() {
      window.GTToast && GTToast.error('Microfone não disponível ou permissão negada.');
    });
  };

  window.stopRecording = function() {
    if (wizMediaRecorder && wizMediaRecorder.state !== 'inactive') {
      wizMediaRecorder.stop();
      wizMediaRecorder.stream.getTracks().forEach(function(t){ t.stop(); });
    }
  };

  window.confirmAudio = function() {
    if (!wizAudioBlob) return;
    try {
      var dt = new DataTransfer();
      dt.items.add(new File([wizAudioBlob], 'audio_recording.ogg', { type: 'audio/ogg' }));
      var existing = document.getElementById('wizAudioInput');
      if (!existing) {
        existing = document.createElement('input');
        existing.type = 'file';
        existing.name = 'media';
        existing.id = 'wizAudioInput';
        existing.style.display = 'none';
        var form = document.getElementById('newMsgForm');
        if (form) form.appendChild(existing);
      }
      existing.files = dt.files;
    } catch(e) {}
    document.getElementById('recDone').style.display = 'none';
    document.getElementById('recConfirmed').style.display = 'flex';
    updatePreview();
  };

  window.redoRecording = function() {
    wizAudioBlob = null;
    clearInterval(wizAudioInterval);
    wizAudioInterval = null;
    var existing = document.getElementById('wizAudioInput');
    if (existing) existing.remove();
    document.getElementById('recDone').style.display = 'none';
    document.getElementById('recConfirmed').style.display = 'none';
    document.getElementById('recIdle').style.display = '';
    var timer = document.getElementById('recTimer');
    if (timer) timer.textContent = '0:00';
    updatePreview();
  };

  /* ══════════════════════════════════════════════════════
     QUICK SEND OVERLAY
  ══════════════════════════════════════════════════════ */
  var qsFile = null;
  var qsAudioBlob = null;
  var qsMediaRecorder = null;
  var qsAudioInterval = null;
  var qsAudioElapsed = 0;

  window.openQuickSend = function() {
    var overlay = document.getElementById('qsOverlay');
    if (!overlay) return;
    overlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';
    loadQsGroups();
  };

  window.closeQuickSend = function() {
    var overlay = document.getElementById('qsOverlay');
    if (!overlay) return;
    overlay.style.display = 'none';
    document.body.style.overflow = '';
    qsFile = null;
    qsAudioBlob = null;
  };

  window.qsOverlayClick = function(e) {
    if (e.target === document.getElementById('qsOverlay')) window.closeQuickSend();
  };

  function loadQsGroups() {
    var list = document.getElementById('qsGroupList');
    if (!list) return;
    list.innerHTML = '<div style="text-align:center;padding:1rem;color:rgba(255,255,255,.35);font-size:.82rem"><div class="spinner-border spinner-border-sm me-1"></div> Carregando grupos...</div>';
    fetch('/api/whatsapp/groups')
      .then(function(r){ return r.json(); })
      .then(function(data) {
        var groups = data.groups || [];
        if (groups.length === 0) {
          list.innerHTML = '<div style="color:#f87171;font-size:.82rem;padding:.5rem 0">Nenhum grupo ativo. Adicione grupos em <a href="/groups" style="color:#FF4FA3">Grupos</a>.</div>';
          return;
        }
        list.innerHTML = groups.map(function(g) {
          return '<div class="qs-grp-item" onclick="qsToggleGrpItem(this)">' +
            '<input type="checkbox" value="' + g.id + '" id="qsg' + g.id + '" checked>' +
            '<label for="qsg' + g.id + '">' +
              '<div class="qs-chk"><i class="bi bi-check2" style="font-size:.7rem;color:#fff"></i></div>' +
              g.name +
            '</label>' +
          '</div>';
        }).join('');
      })
      .catch(function() {
        list.innerHTML = '<div style="color:#f87171;font-size:.82rem">Erro ao carregar grupos.</div>';
      });
  }

  window.qsToggleGrpItem = function(el) {
    var cb = el.querySelector('input[type=checkbox]');
    if (cb) cb.checked = !cb.checked;
  };

  window.qsToggleAll = function(all) {
    document.querySelectorAll('#qsGroupList input[type=checkbox]').forEach(function(cb){ cb.checked = all; });
  };

  window.qsSetTab = function(tab) {
    var tabs = ['Text','Photo','Video','Audio'];
    tabs.forEach(function(t) {
      var btn  = document.getElementById('qsTab' + t);
      var panel= document.getElementById('qsPanel' + t);
      if (btn)  btn.classList.toggle('active', t.toLowerCase() === tab);
      if (panel) panel.style.display = t.toLowerCase() === tab ? '' : 'none';
    });
    var mt = document.getElementById('qsMediaType');
    if (mt) mt.value = tab;
    qsFile = null;
    qsAudioBlob = null;
    qsUpdatePreview();
  };

  window.qsPickFile = function(accept) {
    var inp = document.getElementById('qsMediaInput');
    if (!inp) return;
    inp.accept = accept;
    inp.click();
  };

  window.qsFileSelected = function(inp) {
    var file = inp.files[0];
    if (!file) return;
    qsFile = file;
    var mt = document.getElementById('qsMediaType');
    var tab = mt ? mt.value : 'photo';

    var zoneId   = tab === 'video' ? 'qsVideoZone' : 'qsPhotoZone';
    var previewId= tab === 'video' ? 'qsVideoPreview' : 'qsPhotoPreview';
    var zone   = document.getElementById(zoneId);
    var preview= document.getElementById(previewId);
    var url = URL.createObjectURL(file);

    if (zone) {
      zone.classList.add('has-file');
      zone.innerHTML = '<i class="bi bi-check-circle-fill" style="color:#22c55e;font-size:1.4rem"></i>' +
        '<div style="font-size:.75rem;color:#22c55e;margin-top:.25rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:200px">' + file.name + '</div>';
    }
    if (preview) {
      preview.style.display = '';
      if (tab === 'photo') {
        preview.innerHTML = '<img src="' + url + '" style="max-width:100%;max-height:140px;border-radius:8px;object-fit:cover">';
      } else {
        preview.innerHTML = '<video src="' + url + '" style="max-width:100%;max-height:100px;border-radius:8px" muted controls></video>';
      }
    }
    qsUpdatePreview();
  };

  window.qsUpdatePreview = function() {
    var mt = document.getElementById('qsMediaType');
    var tab = mt ? mt.value : 'text';
    var content = '';
    if (tab === 'text') {
      content = (document.getElementById('qsContent') || {}).value || '';
    } else if (tab === 'photo') {
      content = (document.getElementById('qsPhotoCaption') || {}).value || '';
    } else if (tab === 'video') {
      content = (document.getElementById('qsVideoCaption') || {}).value || '';
    }
    var charEl = document.getElementById('qsCharCount');
    if (charEl) charEl.textContent = content.length + ' caracteres';
  };

  window.doQuickSend = function() {
    var btn = document.getElementById('qsSendBtn');
    if (!btn || btn.disabled) return;

    var mt = document.getElementById('qsMediaType');
    var tab = mt ? mt.value : 'text';
    var content = ((document.getElementById('qsContent') || {}).value || '').trim();

    if (tab === 'text' && !content) {
      window.GTToast && GTToast.warning('Digite uma mensagem antes de enviar.');
      return;
    }
    if ((tab === 'photo' || tab === 'video') && !qsFile) {
      window.GTToast && GTToast.warning('Selecione um arquivo para enviar.');
      return;
    }
    if (tab === 'audio' && !qsAudioBlob && !qsFile) {
      window.GTToast && GTToast.warning('Grave ou selecione um áudio antes de enviar.');
      return;
    }

    var selected = Array.from(document.querySelectorAll('#qsGroupList input[type=checkbox]:checked'))
      .map(function(cb){ return parseInt(cb.value, 10); })
      .filter(function(n){ return !isNaN(n); });
    if (selected.length === 0) {
      window.GTToast && GTToast.warning('Selecione pelo menos um grupo.');
      return;
    }

    btn.disabled = true;
    btn.innerHTML = '<div class="spinner-border spinner-border-sm me-2"></div> Enviando...';

    var fd = new FormData();
    fd.append('media_type', tab);
    fd.append('group_ids', JSON.stringify(selected));

    if (tab === 'text') {
      fd.append('content', content);
    } else if (tab === 'photo' || tab === 'video') {
      fd.append('media_file', qsFile);
      var captionId = tab === 'photo' ? 'qsPhotoCaption' : 'qsVideoCaption';
      var captionEl = document.getElementById(captionId);
      fd.append('caption', captionEl ? captionEl.value : '');
    } else if (tab === 'audio') {
      var audioData = qsAudioBlob || qsFile;
      if (audioData) {
        var audioFile = audioData instanceof File ? audioData : new File([audioData], 'voice_message.ogg', { type: 'audio/ogg' });
        fd.append('media_file', audioFile);
      }
    }

    fetch('/api/whatsapp/quick-send', { method: 'POST', body: fd })
      .then(function(r){ return r.json(); })
      .then(function(data) {
        if (data.ok) {
          var msg = 'Enviado para ' + data.sent + ' grupo(s)!';
          if (data.errors > 0) msg += ' (' + data.errors + ' erro(s))';
          window.GTToast && GTToast.success(msg);
          setTimeout(function(){ window.closeQuickSend(); }, 1800);
        } else {
          window.GTToast && GTToast.error(data.error || 'Erro ao enviar.');
        }
      })
      .catch(function() {
        window.GTToast && GTToast.error('Erro de conexão. Tente novamente.');
      })
      .finally(function() {
        btn.disabled = false;
        btn.innerHTML = '<i class="bi bi-send-fill"></i> Enviar Agora';
      });
  };

  /* ── QS audio recording ── */
  window.qsStartRecording = function() {
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function(stream) {
      var chunks = [];
      qsMediaRecorder = new MediaRecorder(stream);
      qsMediaRecorder.ondataavailable = function(e){ if (e.data.size > 0) chunks.push(e.data); };
      qsMediaRecorder.onstop = function() {
        qsAudioBlob = new Blob(chunks, { type: 'audio/ogg; codecs=opus' });
        var url = URL.createObjectURL(qsAudioBlob);
        var player = document.getElementById('qsRecAudioPlayer');
        if (player) player.src = url;
        clearInterval(qsAudioInterval);
        qsAudioInterval = null;
        document.getElementById('qsRecRecording').style.display = 'none';
        document.getElementById('qsRecDone').style.display = '';
      };
      qsMediaRecorder.start();
      qsAudioElapsed = 0;
      var timerEl = document.getElementById('qsRecTimer');
      if (timerEl) timerEl.textContent = '0:00';
      document.getElementById('qsRecIdle').style.display = 'none';
      document.getElementById('qsRecRecording').style.display = '';
      qsAudioInterval = setInterval(function() {
        qsAudioElapsed++;
        var m = Math.floor(qsAudioElapsed / 60);
        var s = qsAudioElapsed % 60;
        var te = document.getElementById('qsRecTimer');
        if (te) te.textContent = m + ':' + String(s).padStart(2,'0');
      }, 1000);
    }).catch(function() {
      window.GTToast && GTToast.error('Microfone não disponível ou permissão negada.');
    });
  };

  window.qsStopRecording = function() {
    if (qsMediaRecorder && qsMediaRecorder.state !== 'inactive') {
      qsMediaRecorder.stop();
      qsMediaRecorder.stream.getTracks().forEach(function(t){ t.stop(); });
    }
  };

  window.qsConfirmAudio = function() {
    if (!qsAudioBlob) return;
    qsFile = new File([qsAudioBlob], 'voice_message.ogg', { type: 'audio/ogg' });
    document.getElementById('qsRecDone').style.display = 'none';
    document.getElementById('qsRecConfirmed').style.display = 'flex';
  };

  window.qsRedoRecording = function() {
    qsAudioBlob = null;
    qsFile = null;
    clearInterval(qsAudioInterval);
    qsAudioInterval = null;
    document.getElementById('qsRecDone').style.display = 'none';
    document.getElementById('qsRecConfirmed').style.display = 'none';
    document.getElementById('qsRecIdle').style.display = '';
    var te = document.getElementById('qsRecTimer');
    if (te) te.textContent = '0:00';
  };

  /* ══════════════════════════════════════════════════════
     CARD INTERACTIONS
  ══════════════════════════════════════════════════════ */
  window.toggleDetail = function(el) {
    var card   = el.closest ? el.closest('.mf-card') : el.parentNode;
    while (card && !card.classList.contains('mf-card')) card = card.parentNode;
    if (!card) return;
    var expand = card.querySelector('.mf-detail-expand');
    if (!expand) return;
    var isOpen = expand.style.display === 'block';

    document.querySelectorAll('.mf-detail-expand').forEach(function(e){ e.style.display = 'none'; });
    document.querySelectorAll('.mf-detail-btn').forEach(function(b){ b.innerHTML = '<i class="bi bi-eye"></i> Ver detalhes'; });

    if (!isOpen) {
      expand.style.display = 'block';
      el.innerHTML = '<i class="bi bi-eye-slash"></i> Fechar';
    }
  };

  window.filterCards = function() {
    var search = document.getElementById('msgSearch');
    var q = search ? search.value.toLowerCase() : '';
    document.querySelectorAll('.mf-card').forEach(function(card) {
      var attr = card.getAttribute('data-search') || '';
      card.style.display = (!q || attr.includes(q)) ? '' : 'none';
    });
  };

  /* ══════════════════════════════════════════════════════
     EDIT MODAL
  ══════════════════════════════════════════════════════ */
  window.openEdit = function(id) {
    fetch('/api/messages/' + id)
      .then(function(r){ return r.json(); })
      .then(function(msg) {
        var form = document.getElementById('editForm');
        if (!form) return;
        form.action = '/messages/' + id + '/edit';

        var contentEl = document.getElementById('editContent');
        if (contentEl) {
          var txt = msg.content || '';
          try {
            var parsed = JSON.parse(txt);
            if (Array.isArray(parsed)) txt = parsed.join('\n\n');
          } catch(e) {}
          contentEl.value = txt;
        }

        var timeEl = document.getElementById('editSendTime');
        if (timeEl) {
          timeEl.value = msg.send_hour !== null && msg.send_hour !== undefined
            ? (String(msg.send_hour).padStart(2,'0') + ':' + String(msg.send_minute || 0).padStart(2,'0'))
            : '';
        }

        var keepMedia = document.getElementById('editKeepMedia');
        if (keepMedia) keepMedia.value = '1';

        var mediaSection = document.getElementById('editCurrentMedia');
        var mediaGrid    = document.getElementById('editCurrentMediaGrid');
        if (mediaSection && mediaGrid) {
          if (msg.media_paths) {
            try {
              var paths = JSON.parse(msg.media_paths);
              if (paths.length > 0) {
                mediaSection.style.display = '';
                mediaGrid.innerHTML = paths.map(function(p) {
                  if (/\.(mp4|mov|avi|mkv|3gp)$/i.test(p)) {
                    return '<div style="display:inline-flex;align-items:center;gap:.3rem;background:rgba(255,255,255,.05);border-radius:6px;padding:.3rem .6rem;font-size:.75rem"><i class="bi bi-film" style="color:#60a5fa"></i>' + p.split('/').pop() + '</div>';
                  } else if (/\.(ogg|mp3|wav|m4a|webm|oga)$/i.test(p)) {
                    return '<audio controls src="/' + p + '" style="height:40px;max-width:200px;border-radius:8px"></audio>';
                  } else {
                    return '<img src="/' + p + '" style="height:70px;border-radius:8px;object-fit:cover;margin:.15rem">';
                  }
                }).join('');
              } else {
                mediaSection.style.display = 'none';
              }
            } catch(e) { mediaSection.style.display = 'none'; }
          } else {
            mediaSection.style.display = 'none';
          }
        }

        var editPreview = document.getElementById('editMediaPreview');
        if (editPreview) editPreview.innerHTML = '';

        var editInput = document.getElementById('editMediaInput');
        if (editInput) editInput.value = '';

        var modal = document.getElementById('editModal');
        if (modal) {
          if (window.bootstrap && bootstrap.Modal) {
            new bootstrap.Modal(modal).show();
          } else {
            modal.classList.add('show');
            modal.style.display = 'block';
            document.body.classList.add('modal-open');
          }
        }
      })
      .catch(function() {
        window.GTToast && GTToast.error('Erro ao carregar mensagem.');
      });
  };

  window.removeCurrentMedia = function() {
    var keepMedia = document.getElementById('editKeepMedia');
    if (keepMedia) keepMedia.value = '0';
    var mediaSection = document.getElementById('editCurrentMedia');
    if (mediaSection) mediaSection.style.display = 'none';
  };

  /* ── preview for edit media input ── */
  document.addEventListener('DOMContentLoaded', function() {
    var editInput = document.getElementById('editMediaInput');
    if (editInput) {
      editInput.addEventListener('change', function() {
        var preview = document.getElementById('editMediaPreview');
        if (!preview) return;
        preview.innerHTML = '';
        Array.from(editInput.files).forEach(function(f) {
          var url = URL.createObjectURL(f);
          var el = document.createElement('div');
          el.style.cssText = 'display:inline-block;margin:.2rem';
          if (/^video/.test(f.type)) {
            el.innerHTML = '<video src="' + url + '" style="height:70px;border-radius:8px" muted></video>';
          } else {
            el.innerHTML = '<img src="' + url + '" style="height:70px;border-radius:8px;object-fit:cover">';
          }
          preview.appendChild(el);
        });
      });
    }
    updatePreview();
  });

})();
