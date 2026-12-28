/* ── Sequence Builder — Grupo Turbo ──────────────────────────────────────────
 * Reusable multi-block message composer.
 * Usage:
 *   var sb = new SequenceBuilder('containerId', { namespace: 'msg' });
 *   sb.reset();            // clear
 *   sb.loadBlocks([...]);  // edit mode
 *   sb.appendToFormData(fd); // before submit
 * ──────────────────────────────────────────────────────────────────────────── */
(function(global) {

  function uidShort() {
    return Math.random().toString(36).slice(2, 10);
  }

  function esc(s) {
    return (s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  var TYPE_LABELS = {
    text:     '<i class="bi bi-chat-text-fill"></i> Texto',
    image:    '<i class="bi bi-image-fill"></i> Imagem',
    video:    '<i class="bi bi-camera-video-fill"></i> Vídeo',
    audio:    '<i class="bi bi-mic-fill"></i> Áudio',
    document: '<i class="bi bi-file-earmark-fill"></i> Documento'
  };

  var TYPE_ACCEPT = {
    text:     '',
    image:    'image/*',
    video:    'video/*',
    audio:    'audio/*,.ogg,.mp3,.wav,.m4a,.webm',
    document: '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.rar,.txt,application/*'
  };

  /* ── Constructor ─────────────────────────────────────────────────────────── */
  function SequenceBuilder(containerId, options) {
    this.container = typeof containerId === 'string'
      ? document.getElementById(containerId)
      : containerId;
    if (!this.container) throw new Error('SequenceBuilder: container not found: ' + containerId);

    this.options = Object.assign({
      namespace:        'sb',
      onBlocksChange:   null,
      skipInitialBlock: false,
      maxBlocks:        30
    }, options || {});

    this.blocks    = [];
    this.dragSrcId = null;

    // Register globally for inline onclick handlers
    global['sbInst_' + this.options.namespace] = this;

    if (!this.options.skipInitialBlock) this.addBlock('text');
  }

  /* ── Public API ──────────────────────────────────────────────────────────── */
  SequenceBuilder.prototype.addBlock = function(type, afterId) {
    if (this.blocks.length >= this.options.maxBlocks) return;
    type = type || 'text';
    var block = {
      id:                   uidShort(),
      type:                 type,
      content:              '',
      delay_seconds:        0,
      mediaFile:            null,
      existingMediaPath:    null,
      existingMediaFilename: null
    };
    if (afterId) {
      var idx = this._idx(afterId);
      if (idx >= 0) { this.blocks.splice(idx + 1, 0, block); }
      else           { this.blocks.push(block); }
    } else {
      this.blocks.push(block);
    }
    this._render();
    this._notify();
    // Scroll new block into view
    var newEl = this.container.querySelector('[data-block-id="' + block.id + '"]');
    if (newEl) newEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  SequenceBuilder.prototype.removeBlock = function(id) {
    this.blocks = this.blocks.filter(function(b) { return b.id !== id; });
    if (this.blocks.length === 0) this.addBlock('text');
    else { this._render(); this._notify(); }
  };

  SequenceBuilder.prototype.duplicateBlock = function(id) {
    var src = this._find(id);
    if (!src) return;
    var clone = Object.assign({}, src, {
      id:                   uidShort(),
      mediaFile:            null,
      existingMediaPath:    null,
      existingMediaFilename: null
    });
    var idx = this._idx(id);
    this.blocks.splice(idx + 1, 0, clone);
    this._render();
    this._notify();
  };

  SequenceBuilder.prototype.setType = function(id, type) {
    var b = this._find(id);
    if (!b) return;
    b.type              = type;
    b.mediaFile         = null;
    b.existingMediaPath = null;
    b.existingMediaFilename = null;
    this._render();
    this._notify();
    // NOTE: do NOT call fi.click() here — _render() destroys the tapped element,
    // which breaks the iOS Safari user-gesture context. The <label for> on the
    // upload zone handles file-picker opening natively on all browsers/devices.
  };

  SequenceBuilder.prototype.reset = function() {
    this.blocks = [];
    this.addBlock('text');
  };

  SequenceBuilder.prototype.loadBlocks = function(blocks) {
    var self = this;
    self.blocks = (blocks || []).map(function(b) {
      return {
        id:                   b.id || uidShort(),
        type:                 b.type || 'text',
        content:              b.content || '',
        delay_seconds:        b.delay_seconds || 0,
        mediaFile:            null,
        existingMediaPath:    b.media_path || null,
        existingMediaFilename: b.media_filename || null
      };
    });
    if (self.blocks.length === 0) self.blocks.push({ id: uidShort(), type: 'text', content: '', delay_seconds: 0, mediaFile: null, existingMediaPath: null, existingMediaFilename: null });
    self._render();
    self._notify();
  };

  SequenceBuilder.prototype.getBlocksMeta = function() {
    return this.blocks.map(function(b, i) {
      // Always sync content from the live DOM textarea — guards against paste /
      // autofill / iOS keyboard scenarios where the `input` event may not fire.
      var ta = document.getElementById('sb_txt_' + b.id);
      if (ta) b.content = ta.value;
      return {
        id:                      b.id,
        position:                i,
        type:                    b.type,
        content:                 b.content,
        delay_seconds:           Number(b.delay_seconds) || 0,
        existing_media_path:     b.existingMediaPath || null,
        existing_media_filename: b.existingMediaFilename || null
      };
    });
  };

  SequenceBuilder.prototype.getBlocksJson = function() {
    return JSON.stringify(this.getBlocksMeta());
  };

  SequenceBuilder.prototype.appendToFormData = function(fd) {
    fd.append('blocks_json', this.getBlocksJson());
    this.blocks.forEach(function(b, i) {
      if (b.mediaFile) {
        fd.append('block_' + i + '_media', b.mediaFile, b.mediaFile.name);
      }
    });
  };

  SequenceBuilder.prototype.hasContent = function() {
    return this.blocks.some(function(b) {
      var ta = document.getElementById('sb_txt_' + b.id);
      var textVal = ta ? ta.value : b.content;
      return textVal.trim() || b.mediaFile || b.existingMediaPath;
    });
  };

  SequenceBuilder.prototype.getBlockCount = function() {
    return this.blocks.length;
  };

  /* ── Internal helpers ────────────────────────────────────────────────────── */
  SequenceBuilder.prototype._idx = function(id) {
    for (var i = 0; i < this.blocks.length; i++) {
      if (this.blocks[i].id === id) return i;
    }
    return -1;
  };

  SequenceBuilder.prototype._find = function(id) {
    return this.blocks.find(function(b) { return b.id === id; }) || null;
  };

  SequenceBuilder.prototype._notify = function() {
    if (this.options.onBlocksChange) this.options.onBlocksChange(this.getBlocksMeta());
  };

  /* ── Render ──────────────────────────────────────────────────────────────── */
  SequenceBuilder.prototype._render = function() {
    var self = this;
    var ns   = self.options.namespace;

    var html = self.blocks.map(function(b, i) {
      return self._renderBlock(b, i, ns);
    }).join('');

    html += [
      '<div class="sb-add-row">',
        '<button type="button" class="sb-add-btn" onclick="sbInst_' + ns + '.addBlock()">',
          '<i class="bi bi-plus-lg"></i> Adicionar bloco',
        '</button>',
      '</div>'
    ].join('');

    self.container.innerHTML = html;
    self._attachEvents();
  };

  SequenceBuilder.prototype._renderBlock = function(b, index, ns) {
    var self   = this;
    var isText = b.type === 'text';
    var hasMedia = !!(b.mediaFile || b.existingMediaPath);
    var showCaption = b.type === 'image' || b.type === 'video' || b.type === 'document';

    /* Delay row (only from block 2 onwards) */
    var delayHtml = index > 0 ? [
      '<div class="sb-delay-row">',
        '<i class="bi bi-hourglass-split sb-delay-icon"></i>',
        '<span class="sb-delay-lbl">Aguardar</span>',
        '<input type="number" id="sb_delay_' + b.id + '" class="sb-delay-inp"',
          ' value="' + (b.delay_seconds || 0) + '" min="0" max="300">',
        '<span class="sb-delay-lbl">seg antes deste bloco</span>',
      '</div>'
    ].join('') : '';

    /* Type pills */
    var typePills = Object.keys(TYPE_LABELS).map(function(t) {
      return '<button type="button" class="sb-type-pill' + (b.type === t ? ' active' : '') + '"' +
        ' onclick="sbInst_' + ns + '.setType(\'' + b.id + '\',\'' + t + '\')">' +
        TYPE_LABELS[t] + '</button>';
    }).join('');

    /* Actions */
    var actions = [
      '<button type="button" class="sb-action-btn sb-btn-dup" title="Duplicar"',
        ' onclick="sbInst_' + ns + '.duplicateBlock(\'' + b.id + '\')">',
        '<i class="bi bi-files"></i>',
      '</button>'
    ].join('');
    if (self.blocks.length > 1) {
      actions += [
        '<button type="button" class="sb-action-btn sb-btn-del" title="Excluir"',
          ' onclick="sbInst_' + ns + '.removeBlock(\'' + b.id + '\')">',
          '<i class="bi bi-trash3"></i>',
        '</button>'
      ].join('');
    }

    /* Content area */
    var contentHtml = '';

    if (isText) {
      contentHtml = [
        '<div class="sb-field">',
          '<textarea id="sb_txt_' + b.id + '" class="sb-textarea" rows="3"',
            ' placeholder="Digite o texto desta mensagem...">' + esc(b.content) + '</textarea>',
        '</div>'
      ].join('');
    } else {
      /* Media upload zone */
      var uploadInner = hasMedia
        ? '<i class="bi bi-check-circle-fill" style="color:#25D366;font-size:1.1rem"></i>' +
          '<span class="sb-upload-fname">' + esc(b.mediaFile ? b.mediaFile.name : (b.existingMediaFilename || 'Arquivo selecionado')) + '</span>' +
          '<span class="sb-upload-hint">Toque para substituir</span>'
        : '<i class="bi bi-cloud-arrow-up-fill sb-upload-icon"></i>' +
          '<span class="sb-upload-hint">Selecionar arquivo(s)</span>' +
          '<span class="sb-upload-hint" style="font-size:.72rem;opacity:.7">Pode selecionar vários de uma vez</span>';

      contentHtml += [
        '<div class="sb-field">',
          '<input type="file" id="sb_file_' + b.id + '"',
            ' name="block_' + index + '_media"',
            ' accept="' + (TYPE_ACCEPT[b.type] || '*/*') + '"',
            ' multiple',
            ' style="display:none">',
          '<label class="sb-upload-zone' + (hasMedia ? ' sb-has-media' : '') + '"',
            ' for="sb_file_' + b.id + '">',
            uploadInner,
          '</label>',
          '<div id="sb_prev_' + b.id + '" class="sb-media-prev"></div>',
        '</div>'
      ].join('');

      if (showCaption) {
        contentHtml += [
          '<div class="sb-field">',
            '<label class="sb-label">Legenda / Texto (opcional)</label>',
            '<textarea id="sb_txt_' + b.id + '" class="sb-textarea" rows="2"',
              ' placeholder="Legenda opcional...">' + esc(b.content) + '</textarea>',
          '</div>'
        ].join('');
      }
    }

    return [
      delayHtml,
      '<div class="sb-block" data-block-id="' + b.id + '" draggable="true">',
        '<div class="sb-block-inner">',
          '<div class="sb-drag-handle"><i class="bi bi-grip-vertical"></i></div>',
          '<div class="sb-block-body">',
            '<div class="sb-block-hdr">',
              '<span class="sb-block-num">Bloco ' + (index + 1) + '</span>',
              '<div class="sb-actions">' + actions + '</div>',
            '</div>',
            '<div class="sb-types">' + typePills + '</div>',
            contentHtml,
          '</div>',
        '</div>',
      '</div>'
    ].join('');
  };

  /* ── Event attachment ────────────────────────────────────────────────────── */
  SequenceBuilder.prototype._attachEvents = function() {
    var self = this;

    self.blocks.forEach(function(b) {
      /* Textarea */
      var ta = document.getElementById('sb_txt_' + b.id);
      if (ta) {
        ta.addEventListener('input', function() {
          b.content = this.value;
          self._notify();
        });
      }

      /* Delay */
      var di = document.getElementById('sb_delay_' + b.id);
      if (di) {
        di.addEventListener('change', function() {
          b.delay_seconds = Math.max(0, Number(this.value) || 0);
          self._notify();
        });
      }

      /* File input — supports multiple selection */
      var fi = document.getElementById('sb_file_' + b.id);
      if (fi) {
        (function(block) {
          fi.addEventListener('change', function() {
            var files = this.files ? Array.prototype.slice.call(this.files) : [];
            if (files.length === 0) return;

            // First file → current block
            block.mediaFile            = files[0];
            block.existingMediaPath    = null;
            block.existingMediaFilename = null;

            // Extra files → create new blocks after the current one
            var insertAfterId = block.id;
            var extraBlocks = [];
            for (var k = 1; k < files.length; k++) {
              if (self.blocks.length >= self.options.maxBlocks) break;
              var nb = {
                id:                    uidShort(),
                type:                  block.type,
                content:               '',
                delay_seconds:         0,
                mediaFile:             files[k],
                existingMediaPath:     null,
                existingMediaFilename: null
              };
              var afterIdx = self._idx(insertAfterId);
              self.blocks.splice(afterIdx + 1, 0, nb);
              extraBlocks.push(nb);
              insertAfterId = nb.id;
            }

            // Single render pass, then update all previews
            self._render();
            self._updatePreview(block);
            extraBlocks.forEach(function(nb) { self._updatePreview(nb); });
            self._notify();
          });
        })(b);
      }
    });

    /* Drag & drop */
    self._attachDrag();
  };

  SequenceBuilder.prototype._updatePreview = function(b) {
    var el = document.getElementById('sb_prev_' + b.id);
    if (!el) return;
    if (!b.mediaFile) { el.innerHTML = ''; return; }
    var file = b.mediaFile;
    if (/^image\//.test(file.type)) {
      var url = URL.createObjectURL(file);
      el.innerHTML = '<img src="' + url + '" class="sb-prev-img">';
    } else if (/^video\//.test(file.type)) {
      el.innerHTML = '<div class="sb-prev-file"><i class="bi bi-camera-video-fill"></i> ' + esc(file.name) + '</div>';
    } else if (/^audio\//.test(file.type)) {
      var aurl = URL.createObjectURL(file);
      el.innerHTML = '<audio controls src="' + aurl + '" class="sb-prev-audio"></audio>';
    } else {
      el.innerHTML = '<div class="sb-prev-file"><i class="bi bi-file-earmark-fill"></i> ' + esc(file.name) + '</div>';
    }
  };

  SequenceBuilder.prototype._attachDrag = function() {
    var self  = this;
    var items = self.container.querySelectorAll('.sb-block');

    items.forEach(function(el) {
      el.addEventListener('dragstart', function(e) {
        self.dragSrcId = this.getAttribute('data-block-id');
        e.dataTransfer.effectAllowed = 'move';
        this.classList.add('sb-dragging');
      });

      el.addEventListener('dragend', function() {
        this.classList.remove('sb-dragging');
        items.forEach(function(b) { b.classList.remove('sb-drag-over'); });
      });

      el.addEventListener('dragover', function(e) {
        e.preventDefault();
        items.forEach(function(b) { b.classList.remove('sb-drag-over'); });
        if (this.getAttribute('data-block-id') !== self.dragSrcId) {
          this.classList.add('sb-drag-over');
        }
      });

      el.addEventListener('dragleave', function() {
        this.classList.remove('sb-drag-over');
      });

      el.addEventListener('drop', function(e) {
        e.preventDefault();
        items.forEach(function(b) { b.classList.remove('sb-drag-over'); });
        var targetId = this.getAttribute('data-block-id');
        if (!targetId || targetId === self.dragSrcId) return;
        var si = self._idx(self.dragSrcId);
        var ti = self._idx(targetId);
        if (si < 0 || ti < 0) return;
        var moved = self.blocks.splice(si, 1)[0];
        self.blocks.splice(ti, 0, moved);
        self._render();
        self._notify();
      });
    });
  };

  global.SequenceBuilder = SequenceBuilder;

})(window);
