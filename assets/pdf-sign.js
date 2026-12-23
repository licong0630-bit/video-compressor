/* =========================================================
 * PDF 签名 / 表单 / 加密 · 纯前端本地处理
 * 引擎：@cantoo/pdf-lib 2.4.1（支持加密保存）+ pdf.js 3.11.174（页面预览）
 * 本文件是普通脚本（非 module），不能有顶层 import / export。
 * ========================================================= */

(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var dropZone = $('dropZone');
  var fileInput = $('fileInput');
  var pickBtn = $('pickBtn');
  var pwdPanel = $('pwdPanel');
  var openPwd = $('openPwd');
  var unlockBtn = $('unlockBtn');
  var workArea = $('workArea');
  var fileNameEl = $('fileName');
  var fileMetaEl = $('fileMeta');
  var pagesView = $('pagesView');
  var tabBtns = document.querySelectorAll('.ps-tab');
  var panes = { sign: $('paneSign'), form: $('paneForm'), crypt: $('paneCrypt') };
  var sigText = $('sigText');
  var sigFont = $('sigFont');
  var sigColor = $('sigColor');
  var sigWeight = $('sigWeight');
  var sigWeightValue = $('sigWeightValue');
  var sigPreview = $('sigPreview');
  var sigPreviewEmpty = $('sigPreviewEmpty');
  var sigFile = $('sigFile');
  var uploadSigBtn = $('uploadSig');
  var clearSigBtn = $('clearSig');
  var sigWidth = $('sigWidth');
  var sigWidthValue = $('sigWidthValue');
  var sigList = $('sigList');
  var formList = $('formList');
  var formEmpty = $('formEmpty');
  var userPwd = $('userPwd');
  var ownerPwd = $('ownerPwd');
  var exportBtn = $('exportBtn');
  var resetBtn = $('resetBtn');
  var statusLine = $('statusLine');
  var errorBox = $('errorBox');

  if (!dropZone) return;

  var state = {
    file: null,
    buffer: null,
    password: '',
    libDoc: null,
    pdfjsDoc: null,
    pageCount: 0,
    pageSizes: [],
    placements: [],
    activeTab: 'sign',
    drawing: false,
  };

  var MAX_RENDER_PAGES = 30;

  function fmtSize(n) {
    if (!n && n !== 0) return '—';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.classList.remove('hidden');
  }

  function clearError() {
    errorBox.textContent = '';
    errorBox.classList.add('hidden');
  }

  function setStatus(t) {
    statusLine.textContent = t || '';
  }

  /* ================= 签名来源：右侧输入 → 左侧同步 ================= */
  var signState = { png: null, ratio: 0.4, sel: -1 };

  function currentFontCss() {
    return (sigFont && sigFont.value) ? sigFont.value : "cursive";
  }

  function sigWidthPt() {
    return parseInt(sigWidth && sigWidth.value, 10) || 140;
  }

  // 裁掉透明边，返回 { png, ratio }
  function cropCanvas(cv) {
    var w = cv.width, h = cv.height;
    var data = cv.getContext('2d').getImageData(0, 0, w, h).data;
    var minX = w, minY = h, maxX = -1, maxY = -1;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] > 8) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    var pad = Math.round(h * 0.06) + 2;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(w - 1, maxX + pad); maxY = Math.min(h - 1, maxY + pad);
    var out = document.createElement('canvas');
    out.width = maxX - minX + 1;
    out.height = maxY - minY + 1;
    out.getContext('2d').drawImage(cv, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
    return { png: out.toDataURL('image/png'), ratio: out.height / out.width };
  }

  // 输入的文字 → 透明底签名 PNG
  function buildTextSig() {
    var text = (sigText && sigText.value) ? sigText.value.trim() : '';
    if (!text) return null;
    var weight = (sigWeight && sigWeight.value) ? sigWeight.value : '500';
    var fontPx = 128;
    var font = weight + ' ' + fontPx + 'px ' + currentFontCss();

    var probe = document.createElement('canvas').getContext('2d');
    probe.font = font;
    var tw = Math.ceil(probe.measureText(text).width);

    var cv = document.createElement('canvas');
    cv.width = Math.max(tw + fontPx, 48);
    cv.height = Math.round(fontPx * 1.9);
    var ctx = cv.getContext('2d');
    ctx.font = font;
    ctx.fillStyle = (sigColor && sigColor.value) ? sigColor.value : '#111111';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(text, cv.width / 2, cv.height / 2);

    return cropCanvas(cv);
  }

  function renderSigPreview() {
    if (!sigPreview) return;
    if (signState.png) {
      sigPreview.src = signState.png;
      sigPreview.classList.remove('hidden');
      if (sigPreviewEmpty) sigPreviewEmpty.classList.add('hidden');
    } else {
      sigPreview.removeAttribute('src');
      sigPreview.classList.add('hidden');
      if (sigPreviewEmpty) sigPreviewEmpty.classList.remove('hidden');
    }
  }

  // 更新签名图像：已有一处就替换，没有就新建一处（默认落在第 1 页右下）
  function applySigImage(png, ratio) {
    signState.png = png;
    signState.ratio = ratio;
    renderSigPreview();
    if (!state.libDoc) return;

    var idx = signState.sel;
    if (idx < 0 || idx >= state.placements.length) {
      idx = state.placements.length ? 0 : -1;
    }
    if (idx === -1) {
      state.placements.push({ page: 0, xr: 0.72, yr: 0.86, width: sigWidthPt(), png: png, ratio: ratio });
      signState.sel = 0;
    } else {
      var p = state.placements[idx];
      p.png = png;
      p.ratio = ratio;
      signState.sel = idx;
    }
    renderPlacements();
    renderOverlays();
  }

  function clearSignature() {
    signState.png = null;
    signState.sel = -1;
    state.placements = [];
    if (sigText) sigText.value = '';
    renderSigPreview();
    renderPlacements();
    renderOverlays();
  }

  var sigTextTimer = null;
  if (sigText) {
    sigText.addEventListener('input', function () {
      if (sigTextTimer) clearTimeout(sigTextTimer);
      sigTextTimer = setTimeout(function () {
        var sig = buildTextSig();
        if (sig) applySigImage(sig.png, sig.ratio);
      }, 60);
    });
  }

  if (sigFont) {
    sigFont.addEventListener('change', function () {
      var sig = buildTextSig();
      if (sig) applySigImage(sig.png, sig.ratio);
    });
  }

  if (sigColor) {
    sigColor.addEventListener('input', function () {
      var sig = buildTextSig();
      if (sig) applySigImage(sig.png, sig.ratio);
    });
  }

  if (sigWeight) {
    sigWeight.addEventListener('input', function () {
      if (sigWeightValue) sigWeightValue.textContent = sigWeight.value;
      var sig = buildTextSig();
      if (sig) applySigImage(sig.png, sig.ratio);
    });
  }

  if (clearSigBtn) {
    clearSigBtn.addEventListener('click', function () {
      clearSignature();
      clearError();
      setStatus('已清除签名，可重新输入文字或上传图片。');
    });
  }

  if (uploadSigBtn && sigFile) {
    uploadSigBtn.addEventListener('click', function () { sigFile.click(); });
    sigFile.addEventListener('change', function () {
      var f = sigFile.files && sigFile.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        var img = new Image();
        img.onload = function () {
          var maxW = 1000;
          var scale = Math.min(1, maxW / img.width);
          var cv = document.createElement('canvas');
          cv.width = Math.max(1, Math.round(img.width * scale));
          cv.height = Math.max(1, Math.round(img.height * scale));
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          var sig = cropCanvas(cv);
          if (!sig) { showError('这张图片没有可用内容，换一张试试。'); return; }
          if (sigText) sigText.value = '';
          applySigImage(sig.png, sig.ratio);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(f);
      sigFile.value = '';
    });
  }

  /* ================= 左侧页面叠加与拖动 ================= */
  function pageHolder(index) {
    return pagesView.querySelector('.ps-page[data-page="' + index + '"]');
  }

  function renderOverlays() {
    Array.prototype.forEach.call(pagesView.querySelectorAll('.ps-page'), function (h) {
      Array.prototype.forEach.call(h.querySelectorAll('.ps-sig'), function (n) {
        if (n.parentNode) n.parentNode.removeChild(n);
      });
    });
    if (!state.placements.length) return;

    state.placements.forEach(function (p, idx) {
      var h = pageHolder(p.page);
      if (!h) return;
      var pw = parseFloat(h.getAttribute('data-pw')) || 1;
      var pxw = parseFloat(h.getAttribute('data-pxw')) || 1;
      var img = document.createElement('img');
      img.className = 'ps-sig' + (idx === signState.sel ? ' is-active' : '');
      img.src = p.png;
      img.alt = '第 ' + (p.page + 1) + ' 页签名';
      img.style.left = (p.xr * 100) + '%';
      img.style.top = (p.yr * 100) + '%';
      img.style.width = Math.max(18, p.width * (pxw / pw)) + 'px';
      img.addEventListener('pointerdown', function (e) { startDrag(e, idx); });
      img.addEventListener('click', function (e) {
        e.stopPropagation();
        signState.sel = idx;
        renderPlacements();
        renderOverlays();
      });
      h.appendChild(img);
    });
  }

  var dragState = null;

  function startDrag(e, idx) {
    var p = state.placements[idx];
    if (!p) return;
    var h = pageHolder(p.page);
    if (!h) return;
    e.preventDefault();
    e.stopPropagation();
    signState.sel = idx;
    dragState = {
      idx: idx,
      el: e.currentTarget,
      startX: e.clientX,
      startY: e.clientY,
      xr: p.xr,
      yr: p.yr,
      pxw: parseFloat(h.getAttribute('data-pxw')) || h.clientWidth || 1,
      pxh: parseFloat(h.getAttribute('data-pxh')) || h.clientHeight || 1
    };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
    e.currentTarget.classList.add('is-dragging');
    renderPlacements();
  }

  document.addEventListener('pointermove', function (e) {
    if (!dragState) return;
    var p = state.placements[dragState.idx];
    if (!p) return;
    var nx = dragState.xr + (e.clientX - dragState.startX) / dragState.pxw;
    var ny = dragState.yr + (e.clientY - dragState.startY) / dragState.pxh;
    p.xr = Math.min(1.02, Math.max(-0.02, nx));
    p.yr = Math.min(1.02, Math.max(-0.02, ny));
    if (dragState.el) {
      dragState.el.style.left = (p.xr * 100) + '%';
      dragState.el.style.top = (p.yr * 100) + '%';
    }
  });

  ['pointerup', 'pointercancel'].forEach(function (ev) {
    document.addEventListener(ev, function () {
      if (!dragState) return;
      if (dragState.el) dragState.el.classList.remove('is-dragging');
      dragState = null;
      renderPlacements();
      renderOverlays();
    });
  });

  // 点击页面：把当前签名移到这里；还没有签名就按输入的文字新建
  function handlePageClick(pageIndex, xr, yr) {
    if (!state.libDoc) return;
    var sig = signState.png ? { png: signState.png, ratio: signState.ratio } : buildTextSig();
    if (!sig) {
      showError('先在上方输入签名文字，左侧会自动出现签名。');
      switchTab('sign');
      return;
    }
    if (!signState.png) applySigImage(sig.png, sig.ratio);

    if (!state.placements.length) {
      state.placements.push({ page: pageIndex, xr: xr, yr: yr, width: sigWidthPt(), png: sig.png, ratio: sig.ratio });
      signState.sel = 0;
    } else {
      var idx = (signState.sel >= 0 && signState.sel < state.placements.length) ? signState.sel : 0;
      var p = state.placements[idx];
      p.page = pageIndex;
      p.xr = xr;
      p.yr = yr;
      signState.sel = idx;
    }
    clearError();
    renderPlacements();
    renderOverlays();
    setStatus('签名已放到第 ' + (pageIndex + 1) + ' 页，可继续拖动微调。');
  }

  /* ================= PDF 加载与渲染 ================= */
  function setTabsEnabled(on) {
    Array.prototype.forEach.call(tabBtns, function (b) { b.classList.toggle('is-disabled', !on); });
  }

  function switchTab(name) {
    state.activeTab = name;
    Array.prototype.forEach.call(tabBtns, function (b) {
      b.classList.toggle('active', b.getAttribute('data-tab') === name);
    });
    Object.keys(panes).forEach(function (k) {
      if (panes[k]) panes[k].classList.toggle('hidden', k !== name);
    });
  }

  Array.prototype.forEach.call(tabBtns, function (b) {
    b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
  });

  function renderPages() {
    pagesView.innerHTML = '';
    var shown = Math.min(state.pageCount, MAX_RENDER_PAGES);

    var chain = Promise.resolve();
    var _loop = function (i) {
      chain = chain.then(function () {
        return state.pdfjsDoc.getPage(i + 1).then(function (page) {
          var baseViewport = page.getViewport({ scale: 1 });
          state.pageSizes[i] = { w: baseViewport.width, h: baseViewport.height };

          var maxW = pagesView.clientWidth || 620;
          var scale = Math.min((maxW - 24) / baseViewport.width, 1.6);
          var viewport = page.getViewport({ scale: scale });

          var holder = document.createElement('div');
          holder.className = 'ps-page';
          holder.setAttribute('data-page', String(i));

          var canvas = document.createElement('canvas');
          var ratio = window.devicePixelRatio || 1;
          canvas.width = Math.round(viewport.width * ratio);
          canvas.height = Math.round(viewport.height * ratio);
          canvas.style.width = Math.round(viewport.width) + 'px';
          canvas.style.height = Math.round(viewport.height) + 'px';

          var label = document.createElement('span');
          label.className = 'ps-page-no';
          label.textContent = '第 ' + (i + 1) + ' 页';

          var pin = document.createElement('span');
          pin.className = 'ps-pin hidden';
          pin.setAttribute('data-page', String(i));

          holder.setAttribute('data-pw', String(baseViewport.width));
          holder.setAttribute('data-ph', String(baseViewport.height));
          holder.setAttribute('data-pxw', String(Math.round(viewport.width)));
          holder.setAttribute('data-pxh', String(Math.round(viewport.height)));

          holder.appendChild(canvas);
          holder.appendChild(label);
          holder.appendChild(pin);
          pagesView.appendChild(holder);

          var ctx = canvas.getContext('2d');
          ctx.scale(ratio, ratio);
          return page.render({ canvasContext: ctx, viewport: viewport }).promise.then(function () {
            canvas.addEventListener('click', function (e) {
              var rect = canvas.getBoundingClientRect();
              var xr = (e.clientX - rect.left) / rect.width;
              var yr = (e.clientY - rect.top) / rect.height;
              handlePageClick(i, xr, yr);
            });
          });
        });
      });
    };

    for (var i = 0; i < shown; i++) _loop(i);

    chain.then(function () {
      if (state.pageCount > shown) {
        var note = document.createElement('p');
        note.className = 'hint center';
        note.textContent = '文档共 ' + state.pageCount + ' 页，为节省内存只预览前 ' + shown + ' 页；导出仍包含全部页面，签名可指定页码。';
        pagesView.appendChild(note);
      }
      if (signState.png && !state.placements.length) {
        state.placements.push({ page: 0, xr: 0.72, yr: 0.86, width: sigWidthPt(), png: signState.png, ratio: signState.ratio });
        signState.sel = 0;
        renderPlacements();
      }
      renderOverlays();
      setStatus('共 ' + state.pageCount + ' 页 · 拖动左侧签名调整位置，点击页面可移过去');
    }).catch(function (err) {
      showError('页面渲染失败：' + (err && err.message ? err.message : err));
    });
  }

  function loadIntoView() {
    workArea.classList.remove('hidden');
    dropZone.classList.add('hidden');
    fileNameEl.textContent = state.file.name;
    fileMetaEl.textContent = fmtSize(state.file.size) + ' · ' + state.pageCount + ' 页'
      + (state.password ? ' · 已解锁加密文档' : '');
    setTabsEnabled(true);
    renderPages();
  }

  function loadPdf(buffer, file, password) {
    clearError();
    setStatus('正在解析 PDF…');
    var copyForPdfjs = new Uint8Array(buffer).slice();

    return PDFLib.PDFDocument.load(buffer, password
      ? { ignoreEncryption: true, password: password }
      : { ignoreEncryption: true }
    ).then(function (libDoc) {
      state.libDoc = libDoc;
      state.buffer = buffer;
      state.password = password || '';
      state.pageCount = libDoc.getPageCount();

      // 表单字段
      buildFormFields(libDoc);

      pdfjsLib.GlobalWorkerOptions.workerSrc = 'assets/vendor/pdfjs/pdf.worker.min.js';
      var params = { data: copyForPdfjs };
      if (password) params.password = password;
      return pdfjsLib.getDocument(params).promise;
    }).then(function (doc) {
      state.pdfjsDoc = doc;
      loadIntoView();
    }).catch(function (err) {
      var msg = err && err.message ? err.message : String(err);
      if (/encrypt|password/i.test(msg)) {
        pwdPanel.classList.remove('hidden');
        showError('这个 PDF 已加密，请输入打开密码后再试。');
      } else {
        showError('PDF 解析失败：' + msg);
      }
      setStatus('');
    });
  }

  /* ================= 表单字段 ================= */
  var fieldRefs = [];

  function buildFormFields(libDoc) {
    fieldRefs = [];
    formList.innerHTML = '';
    var form;
    try {
      form = libDoc.getForm();
    } catch (e) {
      formEmpty.classList.remove('hidden');
      return;
    }
    var fields = form.getFields();
    if (!fields.length) {
      formEmpty.classList.remove('hidden');
      return;
    }
    formEmpty.classList.add('hidden');

    // pdf-lib 是压缩构建，类名被混淆（constructor.name 会得到 Tf / Ff 之类短名），
    // 因此用 instanceof + 能力探测判定字段类型。
    function detectFieldType(f) {
      var L = window.PDFLib;
      if (L) {
        if (L.PDFTextField && f instanceof L.PDFTextField) return 'PDFTextField';
        if (L.PDFCheckBox && f instanceof L.PDFCheckBox) return 'PDFCheckBox';
        if (L.PDFDropdown && f instanceof L.PDFDropdown) return 'PDFDropdown';
        if (L.PDFOptionList && f instanceof L.PDFOptionList) return 'PDFOptionList';
        if (L.PDFRadioGroup && f instanceof L.PDFRadioGroup) return 'PDFRadioGroup';
      }
      if (typeof f.getText === 'function' && typeof f.setText === 'function') return 'PDFTextField';
      if (typeof f.isChecked === 'function') return 'PDFCheckBox';
      if (typeof f.getOptions === 'function') return 'PDFOptionList';
      return 'unknown';
    }

    fields.forEach(function (f) {
      var type = detectFieldType(f);
      var name = f.getName();
      var row = document.createElement('div');
      row.className = 'ps-field';

      var label = document.createElement('span');
      label.className = 'ps-field-label';
      label.textContent = name;
      row.appendChild(label);

      if (type === 'PDFTextField') {
        var inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'text-input';
        try { inp.value = f.getText() || ''; } catch (e) { inp.value = ''; }
        inp.addEventListener('input', function () { f.setText(inp.value); });
        row.appendChild(inp);
        fieldRefs.push({ field: f, type: 'text' });
      } else if (type === 'PDFCheckBox') {
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        try { cb.checked = f.isChecked(); } catch (e) { cb.checked = false; }
        cb.addEventListener('change', function () {
          if (cb.checked) f.check(); else f.uncheck();
        });
        row.appendChild(cb);
        fieldRefs.push({ field: f, type: 'check' });
      } else if (type === 'PDFDropdown' || type === 'PDFOptionList' || type === 'PDFRadioGroup') {
        var sel = document.createElement('select');
        sel.className = 'opt-select';
        var opts = [];
        try { opts = f.getOptions(); } catch (e) { opts = []; }
        var blank = document.createElement('option');
        blank.value = '';
        blank.textContent = '— 未选择 —';
        sel.appendChild(blank);
        opts.forEach(function (o) {
          var op = document.createElement('option');
          op.value = o;
          op.textContent = o;
          sel.appendChild(op);
        });
        try {
          var cur = f.getSelected ? f.getSelected() : [];
          if (cur && cur.length) sel.value = cur[0];
        } catch (e) { /* 忽略 */ }
        sel.addEventListener('change', function () {
          if (!sel.value) return;
          try { f.select(sel.value); } catch (e) { showError('该选项无法写入：' + e.message); }
        });
        row.appendChild(sel);
        fieldRefs.push({ field: f, type: 'select' });
      } else {
        var ro = document.createElement('span');
        ro.className = 'ps-field-ro';
        ro.textContent = '只读字段，暂不支持在页面内编辑';
        row.appendChild(ro);
      }

      formList.appendChild(row);
    });
  }

  /* ================= 签名宽度与列表 ================= */
  if (sigWidth) {
    sigWidth.addEventListener('input', function () {
      if (sigWidthValue) sigWidthValue.textContent = sigWidth.value;
      var w = sigWidthPt();
      state.placements.forEach(function (p) { p.width = w; });
      renderPlacements();
      renderOverlays();
    });
  }

  function renderPlacements() {
    if (!sigList) return;
    sigList.innerHTML = '';
    if (!state.placements.length) {
      sigList.innerHTML = '<p class="hint">还没有放置签名。输入文字后会自动出现在左侧页面。</p>';
      return;
    }
    state.placements.forEach(function (p, i) {
      var row = document.createElement('div');
      row.className = 'ps-pitem' + (i === signState.sel ? ' is-active' : '');

      var img = document.createElement('img');
      img.src = p.png;
      img.alt = '签名预览';

      var txt = document.createElement('span');
      txt.textContent = '第 ' + (p.page + 1) + ' 页 · 横向 ' + Math.round(p.xr * 100) + '% · 宽 ' + p.width + 'pt';

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn ghost small';
      del.textContent = '删除';
      del.addEventListener('click', function (e) {
        e.stopPropagation();
        state.placements.splice(i, 1);
        if (signState.sel >= state.placements.length) signState.sel = state.placements.length - 1;
        renderPlacements();
        renderOverlays();
      });

      row.addEventListener('click', function () {
        signState.sel = i;
        renderPlacements();
        renderOverlays();
      });

      row.appendChild(img);
      row.appendChild(txt);
      row.appendChild(del);
      sigList.appendChild(row);
    });
  }

  /* ================= 导出 ================= */
  if (exportBtn) {
    exportBtn.addEventListener('click', function () {
      if (!state.libDoc) return;
      exportBtn.disabled = true;
      setStatus('正在生成 PDF…');
      clearError();

      var doc = state.libDoc;

      var chain = Promise.resolve();
      state.placements.forEach(function (p) {
        chain = chain.then(function () {
          return doc.embedPng(p.png).then(function (img) {
            var page = doc.getPage(p.page);
            var pw = page.getWidth(), ph = page.getHeight();
            var w = p.width;
            var h = w * (img.height / img.width);
            var x = p.xr * pw - w / 2;
            var y = (1 - p.yr) * ph - h / 2;
            page.drawImage(img, { x: x, y: y, width: w, height: h });
          });
        });
      });

      chain.then(function () {
        var up = (userPwd && userPwd.value) ? userPwd.value : '';
        var op = (ownerPwd && ownerPwd.value) ? ownerPwd.value : '';
        if (up || op) {
          try {
            doc.encrypt({ userPassword: up || op, ownerPassword: op || up });
          } catch (e) {
            showError('加密设置失败：' + e.message);
          }
        }
        return doc.save({ updateFieldAppearances: true }).catch(function () {
          // 表单字体更新失败时退回不更新外观
          return doc.save({ updateFieldAppearances: false });
        });
      }).then(function (bytes) {
        var blob = new Blob([bytes], { type: 'application/pdf' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = (state.file.name.replace(/\.pdf$/i, '') || 'document') + '-signed.pdf';
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 5000);

        setStatus('已生成并下载：' + a.download + '（'
          + state.placements.length + ' 处签名，'
          + (userPwd && userPwd.value ? '已设打开密码' : '未加密') + '）');
        exportBtn.disabled = false;
      }).catch(function (err) {
        showError('生成失败：' + (err && err.message ? err.message : err));
        setStatus('');
        exportBtn.disabled = false;
      });
    });
  }

  /* ================= 入口交互 ================= */
  function handleFile(file) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name)) {
      showError('请选择 .pdf 文件。');
      return;
    }
    clearError();
    pwdPanel.classList.add('hidden');
    openPwd.value = '';
    state.file = file;
    state.placements = [];
    signState.sel = -1;
    renderPlacements();

    var reader = new FileReader();
    reader.onload = function () { loadPdf(reader.result, file, ''); };
    reader.onerror = function () { showError('读取文件失败'); };
    reader.readAsArrayBuffer(file);
  }

  if (unlockBtn) {
    unlockBtn.addEventListener('click', function () {
      var pwd = openPwd.value;
      if (!pwd) { showError('请输入 PDF 打开密码。'); return; }
      var reader = new FileReader();
      reader.onload = function () {
        loadPdf(reader.result, state.file, pwd).then(function () {
          pwdPanel.classList.add('hidden');
          clearError();
        });
      };
      reader.readAsArrayBuffer(state.file);
    });
  }

  pickBtn && pickBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    fileInput.click();
  });
  dropZone.addEventListener('click', function () { fileInput.click(); });
  dropZone.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
  });
  fileInput.addEventListener('change', function () {
    if (fileInput.files && fileInput.files[0]) handleFile(fileInput.files[0]);
    fileInput.value = '';
  });
  ['dragenter', 'dragover'].forEach(function (ev) {
    dropZone.addEventListener(ev, function (e) { e.preventDefault(); dropZone.classList.add('dragover'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    dropZone.addEventListener(ev, function (e) { e.preventDefault(); dropZone.classList.remove('dragover'); });
  });
  dropZone.addEventListener('drop', function (e) {
    var dt = e.dataTransfer;
    if (dt && dt.files && dt.files[0]) handleFile(dt.files[0]);
  });

  if (resetBtn) {
    resetBtn.addEventListener('click', function () {
      state.libDoc = null;
      state.pdfjsDoc = null;
      state.placements = [];
      signState.sel = -1;
      pagesView.innerHTML = '';
      sigList.innerHTML = '';
      formList.innerHTML = '';
      workArea.classList.add('hidden');
      dropZone.classList.remove('hidden');
      pwdPanel.classList.add('hidden');
      clearError();
      setStatus('');
    });
  }

  /* ================= 启动 ================= */
  window.addEventListener('resize', function () { renderOverlays(); });

  renderSigPreview();
  renderPlacements();
  switchTab('sign');
  setTabsEnabled(false);

  if (!window.PDFLib || !window.pdfjsLib) {
    showError('PDF 引擎加载失败，请刷新页面重试。');
  }
})();
