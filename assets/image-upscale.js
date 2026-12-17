/**
 * 图片放大（image-upscale.html）
 * ------------------------------------------------------------
 * 双引擎：
 *   1) AI 超分（默认）：Real-ESRGAN + onnxruntime-web，见 assets/ai-upscale.js
 *      - WebGPU 优先，不可用时回退 WASM；分块（tile）+ 镜像 padding 推理
 *      - 会重建纹理细节，但可能引入轻微纹理变化／幻觉，人脸文字需自行核对
 *   2) 插值放大：pica（MIT）Lanczos3 重采样 + 可选 unsharp 锐化
 *      - 只重算像素，不生成新细节
 * 所有处理都在浏览器本地完成，不上传任何文件。
 */
(function () {
  'use strict';

  var MAX_FILES = 30;
  var MAX_BYTES = 30 * 1024 * 1024;
  var MAX_OUT_PIXELS = 80 * 1000 * 1000; // 单张输出像素上限，防止内存爆掉

  var MIME = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
  var EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

  var els = {};
  var items = [];
  var seq = 0;
  var busy = false;
  var cancelled = false;
  var picaInst = null;
  var currentId = null;

  /* ---------------------------------------------------------------- 工具 */

  function $(id) { return document.getElementById(id); }

  function formatBytes(n) {
    if (!isFinite(n) || n <= 0) return '0 B';
    var units = ['B', 'KB', 'MB', 'GB'];
    var i = 0;
    var v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)) + ' ' + units[i];
  }

  function formatPixels(px) {
    if (px >= 1000000) return (px / 1000000).toFixed(2) + ' MP';
    if (px >= 1000) return (px / 1000).toFixed(1) + ' K';
    return String(px);
  }

  function showError(msg) {
    if (!els.errorBox) return;
    els.errorBox.textContent = msg || '';
    els.errorBox.classList.toggle('hidden', !msg);
  }

  function baseName(name) {
    return String(name || 'image').replace(/\.[^.]+$/, '');
  }

  function sanitize(name) {
    return String(name || 'image').replace(/[\\/:*?"<>|]+/g, '_');
  }

  function outputName(it) {
    var ext = EXT[it.outType] || EXT[MIME[state.format]] || 'png';
    var tag = state.mode === 'custom'
      ? it.outW + 'x' + it.outH
      : parseFloat(state.mode) + 'x';
    return sanitize(baseName(it.name)) + '-up' + tag + (it.engine === 'ai' ? '-ai' : '') + '.' + ext;
  }

  /* ------------------------------------------------------------ 页面初始化 */

  var FILE_MODE = (typeof location !== 'undefined' && location.protocol === 'file:');
  var PROTOCOL_HINT = '文件直开模式的内联资源未能加载（assets/vendor/ort/inline/ 或 assets/models/inline/ 缺失）。请确认站点目录完整后刷新重试，或改用「插值放大（pica）」。';
  var FILE_MODE_TIP = '当前为文件直开模式（双击 HTML 打开）：AI 超分已内置，无需本地 http 服务。首次点「开始处理」时会从本地脚本加载约 18MB 内联资源（模型 3.1MB + ORT CPU 引擎 15MB），推理使用 CPU 单线程，速度慢于 http 入口的 GPU 模式。';
  var state = {
    engine: 'ai',
    tier: 'light',
    mode: '3',
    format: 'png',
    quality: 0.92,
    unsharp: 60,
    unsharpThreshold: 10,
    keepAlpha: true
  };

  function now() {
    return (window.performance && performance.now) ? performance.now() : Date.now();
  }

  function guardAiEngine() {
    return false;
  }

  function aiErrorText(e) {
    var msg = (e && e.message) || String(e);
    if (e && e.code === 'PROTOCOL') return PROTOCOL_HINT;
    if (e && e.code === 'INLINE_UNSUPPORTED') return msg;
    return 'AI 超分失败：' + msg;
  }

  function initProtocolTip() {
    if (!FILE_MODE) return;
    if (els.protocolTip) {
      var body = els.protocolTip.querySelector('.protocol-tip-text');
      if (body) body.textContent = FILE_MODE_TIP;
      var extra = els.protocolTip.querySelector('#protocolTipExtra');
      if (extra) extra.textContent = '';
      els.protocolTip.classList.remove('hidden');
    }
    var tBtns = els.tierGroup ? els.tierGroup.querySelectorAll('.seg-btn') : [];
    Array.prototype.forEach.call(tBtns, function (b) {
      var allowed = b.getAttribute('data-tier') === 'light';
      b.classList.toggle('is-disabled', !allowed);
      b.setAttribute('aria-disabled', allowed ? 'false' : 'true');
      b.title = allowed ? '文件直开模式：内置轻量档，CPU 单线程推理' : '文件直开模式仅内置轻量档；其余档位请用 http 入口打开';
    });
    if (els.protocolTipClose) {
      els.protocolTipClose.addEventListener('click', function () {
        els.protocolTip.classList.add('hidden');
      });
    }
  }

  function initSegments() {
    var engineBtns = els.engineGroup ? els.engineGroup.querySelectorAll('.seg-btn') : [];
    Array.prototype.forEach.call(engineBtns, function (btn) {
      btn.addEventListener('click', function () {
        var wantAi = btn.getAttribute('data-engine') !== 'pica';
        if (wantAi && guardAiEngine()) return;
        Array.prototype.forEach.call(engineBtns, function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state.engine = btn.getAttribute('data-engine') === 'pica' ? 'pica' : 'ai';
        applyEngineUI();
        renderPreview();
      });
    });

    var tierBtns = els.tierGroup ? els.tierGroup.querySelectorAll('.seg-btn') : [];
    Array.prototype.forEach.call(tierBtns, function (btn) {
      btn.addEventListener('click', function () {
        Array.prototype.forEach.call(tierBtns, function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state.tier = btn.getAttribute('data-tier') || 'light';
        updateAiModelInfo();
      });
    });

    var scaleBtns = els.scaleGroup ? els.scaleGroup.querySelectorAll('.seg-btn') : [];
    Array.prototype.forEach.call(scaleBtns, function (btn) {
      btn.addEventListener('click', function () {
        Array.prototype.forEach.call(scaleBtns, function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state.mode = btn.getAttribute('data-scale');
        els.customSizeWrap.classList.toggle('hidden', state.mode !== 'custom');
        if (state.mode === 'custom') syncCustomFromFirst();
      });
    });

    var fmtBtns = els.formatGroup ? els.formatGroup.querySelectorAll('.seg-btn') : [];
    Array.prototype.forEach.call(fmtBtns, function (btn) {
      btn.addEventListener('click', function () {
        Array.prototype.forEach.call(fmtBtns, function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        state.format = btn.getAttribute('data-format');
        updateQualityState();
      });
    });
  }

  /** 模型选择器：按适用场景分组渲染，file:// 入口禁用非内置档 */
  function initModelPicker() {
    var wrap = $('modelPicker');
    var ai = window.AIUpscaler;
    if (!wrap || !ai) return;
    var tiers = ai.tiers();
    var groups = ai.groups ? ai.groups() : [];
    var canUse = ai.available || function () { return true; };
    wrap.innerHTML = '';

    groups.forEach(function (g) {
      var items = Object.keys(tiers).filter(function (k) { return tiers[k].group === g.id; })
        .map(function (k) { return tiers[k]; });
      if (!items.length) return;
      var sec = document.createElement('div');
      sec.className = 'model-group';
      var head = document.createElement('p');
      head.className = 'model-group-head';
      head.innerHTML = '<b>' + g.label + '</b><span>' + g.hint + '</span>';
      sec.appendChild(head);
      var row = document.createElement('div');
      row.className = 'model-cards';
      items.forEach(function (t) {
        var ok = canUse(t.id);
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'model-card' + (t.id === state.tier ? ' active' : '') + (ok ? '' : ' is-disabled');
        b.setAttribute('data-tier', t.id);
        b.setAttribute('aria-disabled', ok ? 'false' : 'true');
        var src = t.repo === 'remote' ? '首次需联网下载' : '本地内置';
        b.innerHTML = '<span class="mc-name">' + t.label + '</span>'
          + '<span class="mc-model">' + t.model + '</span>'
          + '<span class="mc-meta">' + formatBytes(t.bytes) + ' · ' + src + (ok ? '' : ' · 当前入口不可用') + '</span>'
          + '<span class="mc-scene">' + t.scene + '</span>';
        b.title = ok ? t.scene : '文件直开模式只内置「轻量通用」档，请改用 http 入口';
        b.addEventListener('click', function () {
          if (!ok) {
            showError('当前为文件直开模式，只有「轻量通用」档内置可用；「' + t.label + '」需要 http 入口才加载模型文件。');
            return;
          }
          if (state.engine !== 'ai') {
            var eb = els.engineGroup ? els.engineGroup.querySelector('[data-engine="ai"]') : null;
            if (eb) eb.click(); else { state.engine = 'ai'; applyEngineUI(); }
          }
          state.tier = t.id;
          Array.prototype.forEach.call(wrap.querySelectorAll('.model-card'), function (x) { x.classList.remove('active'); });
          b.classList.add('active');
          updateAiModelInfo();
          renderPreview();
        });
        row.appendChild(b);
      });
      sec.appendChild(row);
      wrap.appendChild(sec);
    });
    updateAiModelInfo();
  }

  /** 「原图 / 结果」对比滑杆 */
  function setComparePos(pct) {
    var top = $('cmpTop');
    var line = $('cmpLine');
    var p = Math.max(0, Math.min(100, pct));
    if (top) top.style.clipPath = 'inset(0 0 0 ' + p + '%)';
    if (line) line.style.left = p + '%';
  }

  function syncCompare(it) {
    var base = $('cmpBase');
    var top = $('cmpTop');
    var range = $('cmpRange');
    if (!base || !top) return;
    base.src = (it && it.srcUrl) || '';
    top.src = (it && it.outUrl) || '';
    if (range) range.value = 50;
    setComparePos(50);
  }

  function initCompareSlider() {
    var range = $('cmpRange');
    if (!range) return;
    range.addEventListener('input', function () { setComparePos(Number(range.value)); });
  }


  function tierInfo() {
    var ai = window.AIUpscaler;
    if (!ai || typeof ai.tiers !== 'function') return null;
    var list = ai.tiers();
    return list[state.tier] || list.light || null;
  }

  function applyEngineUI() {
    var isAi = state.engine === 'ai';
    if (els.aiPanel) els.aiPanel.classList.toggle('hidden', !isAi);
    if (els.unsharpField) els.unsharpField.classList.toggle('hidden', isAi);
    if (els.unsharpThresholdField) els.unsharpThresholdField.classList.toggle('hidden', isAi);
    if (els.engineHint) {
      els.engineHint.textContent = isAi
        ? 'AI 超分：Real-ESRGAN 模型在本机浏览器推理，重建纹理与边缘，清晰度明显高于插值；图片不上传。'
        : '插值放大：pica Lanczos3 重采样 + 可选锐化，速度最快，但只是重算像素，放大后仍会偏软。';
    }
    if (els.engineFootHint) {
      els.engineFootHint.textContent = isAi
        ? 'AI 超分由本地 assets/models 下的 ONNX 模型推理（onnxruntime-web，脚本在 assets/vendor/ort），图片不上传；插值档由 pica 完成。'
        : '插值档由 pica（本地 assets/vendor/pica.min.js）完成，不需要模型文件；切换「AI 超分」可重建细节。';
    }
    if (els.startBtn) els.startBtn.textContent = isAi ? '开始 AI 超分' : '开始放大';
    updateAiModelInfo();
  }

  function updateAiModelInfo() {
    if (!els.aiModelInfo) return;
    var ai = window.AIUpscaler;
    if (!ai) {
      els.aiModelInfo.textContent = 'AI 引擎脚本未加载（assets/ai-upscale.js），请刷新页面或使用插值档。';
      return;
    }
    var tier = tierInfo();
    var e = ai.env();
    var backend = (e && e.ep) ? e.epLabel : '未加载';
    var exec;
    if (!e || !e.ep) exec = '待运行后显示';
    else if (e.ep === 'webgpu') exec = 'GPU · ' + (e.adapter || '适配器未知');
    else exec = 'CPU · ' + (e.threads > 1 ? (e.threads + ' 线程') : '单线程（页面非 cross-origin isolated）');
    var sizeText = tier ? formatBytes(tier.bytes) : '—';
    var srcText = tier ? (tier.local ? '本地内置' : '首次联网下载') : '—';
    els.aiModelInfo.textContent = '模型：' + (tier ? tier.fileName : '—') + '（' + sizeText + '，' + srcText + '） · 后端：' + backend + ' · 执行：' + exec + (FILE_MODE ? ' · 直开模式（已内联，无需本地服务）' : '');
  }

  function updateQualityState() {
    var lossless = state.format === 'png';
    if (els.quality) els.quality.disabled = lossless;
    if (els.qualityLabel) els.qualityLabel.textContent = lossless ? '不适用' : Math.round(state.quality * 100) + '%';
    if (els.qualityWrap) els.qualityWrap.style.opacity = lossless ? '0.65' : '1';
  }

  function syncCustomFromFirst() {
    var it = items[0];
    if (!it || !it.srcW) return;
    if (!els.customWidth.value) els.customWidth.value = Math.round(it.srcW * 2);
    if (!els.customHeight.value) els.customHeight.value = Math.round(it.srcH * 2);
  }

  function initControls() {
    els.unsharp.addEventListener('input', function () {
      state.unsharp = parseInt(els.unsharp.value, 10) || 0;
      els.unsharpLabel.textContent = String(state.unsharp);
    });
    els.unsharpThreshold.addEventListener('input', function () {
      state.unsharpThreshold = parseInt(els.unsharpThreshold.value, 10) || 0;
      els.unsharpThresholdLabel.textContent = String(state.unsharpThreshold);
    });
    els.quality.addEventListener('input', function () {
      state.quality = parseFloat(els.quality.value) || 0.92;
      els.qualityLabel.textContent = Math.round(state.quality * 100) + '%';
    });
    els.keepAlpha.addEventListener('change', function () {
      state.keepAlpha = !!els.keepAlpha.checked;
    });
  }

  function initDropZone() {
    var dz = els.dropZone;
    var input = els.fileInput;

    els.pickBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      input.click();
    });
    dz.addEventListener('click', function () { input.click(); });
    dz.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); input.click(); }
    });
    input.addEventListener('change', function () {
      addFiles(input.files);
      input.value = '';
    });

    ['dragenter', 'dragover'].forEach(function (name) {
      dz.addEventListener(name, function (ev) {
        ev.preventDefault();
        dz.classList.add('dragover');
      });
    });
    ['dragleave', 'dragend'].forEach(function (name) {
      dz.addEventListener(name, function () { dz.classList.remove('dragover'); });
    });
    dz.addEventListener('drop', function (ev) {
      ev.preventDefault();
      dz.classList.remove('dragover');
      if (ev.dataTransfer && ev.dataTransfer.files) addFiles(ev.dataTransfer.files);
    });
  }

  /* -------------------------------------------------------------- 文件管理 */

  function decodeMeta(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        resolve({ img: img, url: url, w: img.naturalWidth || img.width, h: img.naturalHeight || img.height });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('图片解码失败（可能不是受支持的图片格式）'));
      };
      img.src = url;
    });
  }

  function addFiles(fileList) {
    showError('');
    var list = Array.prototype.slice.call(fileList || []);
    if (!list.length) return;

    var accepted = 0;
    var rejected = [];

    list.forEach(function (file) {
      if (!/^image\//.test(file.type)) { rejected.push(file.name + '（不是图片）'); return; }
      if (items.length >= MAX_FILES) { rejected.push(file.name + '（超出 ' + MAX_FILES + ' 张上限）'); return; }
      if (file.size > MAX_BYTES) { rejected.push(file.name + '（超过 30MB）'); return; }
      var dup = items.some(function (it) { return it.name === file.name && it.size === file.size; });
      if (dup) { return; }

      var it = {
        id: ++seq,
        file: file,
        name: file.name,
        size: file.size,
        srcW: 0,
        srcH: 0,
        img: null,
        srcUrl: '',
        outW: 0,
        outH: 0,
        outUrl: '',
        outType: '',
        bytes: 0,
        status: 'pending',
        err: ''
      };
      items.push(it);
      accepted++;

      decodeMeta(file).then(function (meta) {
        it.img = meta.img;
        it.srcUrl = meta.url;
        it.srcW = meta.w;
        it.srcH = meta.h;
        renderPreview();
      }).catch(function (err) {
        it.status = 'fail';
        it.err = err.message;
        renderPreview();
      });
    });

    if (rejected.length) {
      showError('已跳过 ' + rejected.length + ' 个文件：' + rejected.join('；'));
    }
    if (accepted) {
      els.filePanel.classList.remove('hidden');
      els.dropZone.classList.add('hidden');
      renderPreview();
    }
  }

  function renderPreview() {
    if (!els.previewGrid) return;
    els.previewGrid.innerHTML = '';
    items.forEach(function (it) {
      var card = document.createElement('div');
      card.className = 'imgc-card';

      if (it.srcUrl) {
        var img = document.createElement('img');
        img.className = 'imgc-thumb';
        img.src = it.srcUrl;
        img.alt = it.name;
        img.loading = 'lazy';
        card.appendChild(img);
      } else {
        var ph = document.createElement('div');
        ph.className = 'imgc-thumb';
        card.appendChild(ph);
      }

      var name = document.createElement('span');
      name.className = 'imgc-meta';
      name.textContent = it.name;
      name.title = it.name;

      var dims = document.createElement('span');
      dims.className = 'imgc-meta';
      if (it.srcW) {
        var t = targetFor(it.srcW, it.srcH);
        dims.textContent = it.srcW + '×' + it.srcH + ' → ' + t.w + '×' + t.h;
      } else if (it.err) {
        dims.textContent = it.err;
      } else {
        dims.textContent = '读取中…';
      }

      card.appendChild(name);
      card.appendChild(dims);
      els.previewGrid.appendChild(card);
    });

    var total = items.reduce(function (s, it) { return s + (it.size || 0); }, 0);
    els.fileSummary.textContent = '已选择 ' + items.length + ' 张图片，合计 ' + formatBytes(total) + '（最多 ' + MAX_FILES + ' 张）';
  }

  /* -------------------------------------------------------------- 目标尺寸 */

  function targetFor(w, h) {
    if (state.mode === 'custom') {
      var cw = parseInt(els.customWidth && els.customWidth.value, 10) || 0;
      var ch = parseInt(els.customHeight && els.customHeight.value, 10) || 0;
      var keep = els.keepRatio ? !!els.keepRatio.checked : true;
      if (keep) {
        if (cw > 0) return { w: cw, h: Math.max(1, Math.round(h * cw / w)) };
        if (ch > 0) return { w: Math.max(1, Math.round(w * ch / h)), h: ch };
        return { w: w, h: h };
      }
      return { w: cw > 0 ? cw : w, h: ch > 0 ? ch : h };
    }
    var k = parseFloat(state.mode) || 1;
    return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
  }

  /* ------------------------------------------------------------------ pica */

  function getPica() {
    if (picaInst) return picaInst;
    var p = window.pica;
    if (!p) throw new Error('pica 未加载，请确认 assets/vendor/pica.min.js 存在');

    // 情况 1：直接是带 resize 方法的对象
    if (typeof p === 'object' && typeof p.resize === 'function') {
      picaInst = p;
      return picaInst;
    }
    // 情况 2：工厂函数本身挂了 resize 静态方法
    if (typeof p === 'function' && typeof p.resize === 'function') {
      picaInst = p;
      return picaInst;
    }
    // 情况 3：工厂函数，需要调用后才能拿到实例
    if (typeof p === 'function') {
      var variants = [
        { features: ['js', 'wasm', 'ww'] },
        { features: ['js', 'wasm'] },
        { features: ['js'] },
        null
      ];
      for (var i = 0; i < variants.length; i++) {
        try {
          var inst = variants[i] ? p(variants[i]) : p();
          if (inst && typeof inst.resize === 'function') {
            picaInst = inst;
            return picaInst;
          }
        } catch (e) { /* 尝试下一种初始化方式 */ }
      }
    }
    throw new Error('pica 初始化失败，当前浏览器可能不支持 Canvas 2D');
  }

  function resizeInto(canvas, src, outW, outH) {
    var opts = {
      quality: 3,
      alpha: state.keepAlpha,
      unsharpAmount: state.unsharp,
      unsharpThreshold: state.unsharpThreshold,
      transferable: false
    };
    var pic = getPica();
    if (typeof pic.resize !== 'function') {
      return Promise.reject(new Error('pica 接口不可用'));
    }
    return Promise.resolve(pic.resize(src, canvas, opts));
  }

  function encodeCanvas(canvas, mime, quality) {
    return new Promise(function (resolve, reject) {
      if (canvas.toBlob) {
        canvas.toBlob(function (blob) {
          if (blob) resolve(blob);
          else reject(new Error('图片编码失败'));
        }, mime, quality);
      } else {
        try {
          var dataUrl = canvas.toDataURL(mime, quality);
          var bin = atob(dataUrl.split(',')[1]);
          var arr = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
          resolve(new Blob([arr], { type: mime }));
        } catch (e) { reject(e); }
      }
    });
  }

  /* ---------------------------------------------------------------- 处理流程 */

  function setProgress(doneCount, total, label, percent) {
    if (els.stageText) els.stageText.textContent = '正在放大（' + Math.min(doneCount + 1, total) + '/' + total + '）';
    var pct = typeof percent === 'number' ? percent : 0;
    if (els.percentText) els.percentText.textContent = Math.round(pct) + '%';
    if (els.progressFill) els.progressFill.style.width = Math.max(0, Math.min(100, pct)) + '%';
    if (els.progressDetail) els.progressDetail.textContent = label || '';
  }

  function run() {
    if (busy) return;
    if (!items.length) { showError('请先选择要放大的图片'); return; }
    if (state.engine === 'ai') runAi();
    else runPica();
  }

  function runPica() {
    if (!items.length) { showError('请先选择要放大的图片'); return; }
    var ready = items.filter(function (it) { return it.img && it.srcW > 0; });
    if (!ready.length) { showError('没有可处理的图片，请重新选择'); return; }

    busy = true;
    cancelled = false;
    showError('');
    els.resultPanel.classList.add('hidden');
    els.progressPanel.classList.remove('hidden');
    els.startBtn.disabled = true;
    setProgress(0, items.length, '准备中…', 0);

    var startedAt = (window.performance && performance.now) ? performance.now() : Date.now();
    var index = 0;

    function next() {
      if (cancelled || index >= items.length) { finish(startedAt); return; }
      var it = items[index];
      var label = (index + 1) + '/' + items.length + ' · ' + it.name;
      if (els.logLine) els.logLine.textContent = '处理：' + it.name;
      setProgress(index, items.length, label, index / items.length * 100);

      if (!it.img || !it.srcW) {
        it.status = 'fail';
        it.err = it.err || '图片解码失败';
        index++;
        next();
        return;
      }

      var t = targetFor(it.srcW || 1, it.srcH || 1);
      if (t.w * t.h > MAX_OUT_PIXELS) {
        it.status = 'fail';
        it.err = '输出尺寸过大（' + t.w + '×' + t.h + '），请降低倍率或自定义尺寸';
        index++;
        next();
        return;
      }

      var canvas = document.createElement('canvas');
      canvas.width = t.w;
      canvas.height = t.h;
      var t0 = now();

      resizeInto(canvas, it.img, t.w, t.h)
        .then(function () {
          return encodeCanvas(canvas, MIME[state.format] || 'image/png', state.quality);
        })
        .then(function (blob) {
          it.outW = t.w;
          it.outH = t.h;
          it.outType = blob.type || MIME[state.format];
          it.bytes = blob.size;
          it.engine = 'pica';
          it.ms = Math.round(now() - t0);
          if (it.outUrl) URL.revokeObjectURL(it.outUrl);
          it.outUrl = URL.createObjectURL(blob);
          it.blob = blob;
          it.status = 'ok';
          it.err = '';
        })
        .catch(function (err) {
          it.status = 'fail';
          it.err = (err && err.message) ? err.message : String(err);
        })
        .then(function () {
          canvas.width = 1;
          canvas.height = 1;
          index++;
          setProgress(index, items.length, '已完成 ' + index + '/' + items.length, index / items.length * 100);
          next();
        });
    }

    next();
  }

  /* ------------------------------------------------------------ AI 超分流程 */

  function setPct(pct) {
    var v = Math.max(0, Math.min(100, pct));
    if (els.percentText) els.percentText.textContent = Math.round(v) + '%';
    if (els.progressFill) els.progressFill.style.width = v + '%';
  }

  async function runAi() {
    if (guardAiEngine()) return;
    var ai = window.AIUpscaler;
    if (!ai) { showError('AI 超分引擎未加载：请确认 assets/ai-upscale.js 存在'); return; }
    var tier = tierInfo();
    if (!tier) { showError('AI 档位信息缺失，请刷新页面重试'); return; }

    busy = true;
    cancelled = false;
    showError('');
    els.resultPanel.classList.add('hidden');
    els.progressPanel.classList.remove('hidden');
    els.startBtn.disabled = true;

    var mime = MIME[state.format] || 'image/png';
    var startedAt = now();

    if (els.stageText) els.stageText.textContent = '准备 AI 模型';
    setProgress(0, items.length, '加载模型 ' + tier.fileName + '（' + formatBytes(tier.bytes) + '）…', 0);
    setPct(0);

    var prep;
    try {
      prep = await ai.prepare(tier.id, function (st) {
        var text = (st && st.text) ? st.text : '加载模型…';
        if (els.progressDetail) els.progressDetail.textContent = text;
        if (els.logLine) els.logLine.textContent = text;
        if (st && typeof st.percent === 'number') setPct(st.percent * 0.1);
        updateAiModelInfo();
      });
    } catch (e) {
      busy = false;
      els.startBtn.disabled = false;
      els.progressPanel.classList.add('hidden');
      showError(aiErrorText(e));
      return;
    }
    updateAiModelInfo();
    if (els.stageText) els.stageText.textContent = '正在 AI 超分';

    for (var i = 0; i < items.length; i++) {
      if (cancelled) break;
      var it = items[i];
      if (els.logLine) els.logLine.textContent = '处理：' + it.name;
      setProgress(i, items.length, (i + 1) + '/' + items.length + ' · ' + it.name, i / items.length * 100);

      if (!it.img || !it.srcW) {
        it.status = 'fail';
        it.err = it.err || '图片解码失败';
        continue;
      }

      var t = targetFor(it.srcW, it.srcH);
      if (t.w * t.h > MAX_OUT_PIXELS) {
        it.status = 'fail';
        it.err = '输出尺寸过大（' + t.w + '×' + t.h + '），请降低倍率或自定义尺寸';
        continue;
      }

      var t0 = now();
      try {
        var res = await ai.upscale(it.img, {
          tier: tier,
          prepared: prep,
          outW: t.w,
          outH: t.h,
          keepAlpha: state.keepAlpha,
          mime: mime,
          quality: state.quality
        }, {
          shouldCancel: function () { return cancelled; },
          onProgress: function (done, total, text) {
            var pct = (i + Math.min(1, done / Math.max(1, total))) / items.length * 100;
            setProgress(i, items.length, text || ('分块推理 ' + done + '/' + total), pct);
          }
        });

        it.outW = res.outW;
        it.outH = res.outH;
        it.outType = (res.blob && res.blob.type) || mime;
        it.bytes = res.blob.size;
        it.blob = res.blob;
        it.engine = 'ai';
        it.backend = res.backend || '';
        it.tiles = res.tiles || 1;
        it.ms = Math.round(now() - t0);
        if (it.outUrl) URL.revokeObjectURL(it.outUrl);
        it.outUrl = URL.createObjectURL(res.blob);
        it.status = 'ok';
        it.err = '';
        if (res.canvas) { res.canvas.width = 1; res.canvas.height = 1; }
      } catch (e) {
        it.status = 'fail';
        it.err = (e && e.message) ? e.message : String(e);
        if (cancelled) break;
      }

      setProgress(i + 1, items.length, '已完成 ' + (i + 1) + '/' + items.length, (i + 1) / items.length * 100);
      await new Promise(function (r) { setTimeout(r, 0); });
    }

    finish(startedAt);
  }

  function finish(startedAt) {
    busy = false;
    els.startBtn.disabled = false;
    var endedAt = (window.performance && performance.now) ? performance.now() : Date.now();
    var ms = Math.max(1, Math.round(endedAt - startedAt));

    els.progressPanel.classList.add('hidden');
    els.resultPanel.classList.remove('hidden');

    var ok = items.filter(function (it) { return it.status === 'ok'; });
    var fail = items.filter(function (it) { return it.status === 'fail'; });

    els.resultTitle.textContent = cancelled ? '已取消（保留已完成部分）' : '放大完成';
    els.resultCount.textContent = ok.length + ' 张成功' + (fail.length ? ' · ' + fail.length + ' 张失败' : '');
    els.statCount.textContent = ok.length + ' / ' + items.length;
    var px = ok.reduce(function (s, it) { return s + it.outW * it.outH; }, 0);
    els.statPixels.textContent = ok.length ? formatPixels(px) : '—';
    els.statTime.textContent = (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + ' s';
    if (els.logLine) els.logLine.textContent = cancelled ? '已取消' : '全部处理结束';

    renderResults();

    var firstOk = ok[0];
    if (firstOk) selectResult(firstOk.id);
    if (fail.length) {
      showError(fail.length + ' 张处理失败：' + fail.map(function (it) { return it.name + '（' + it.err + '）'; }).join('；'));
    }
  }

  function renderResults() {
    if (!els.resultList) return;
    els.resultList.innerHTML = '';
    items.forEach(function (it) {
      var row = document.createElement('div');
      row.className = 'result-item';
      row.setAttribute('data-id', String(it.id));
      if (it.id === currentId) row.style.boxShadow = 'inset 0 0 0 1px #5b5bd6';

      var name = document.createElement('span');
      name.className = 'ri-name';
      name.textContent = it.name;
      name.title = it.name;

      var meta = document.createElement('span');
      meta.className = 'ri-size';
      if (it.status === 'ok') {
        meta.textContent = it.srcW + '×' + it.srcH + ' → ' + it.outW + '×' + it.outH + ' · ' + formatBytes(it.bytes)
          + (it.engine === 'ai' ? ' · AI/' + (it.backend || '—') + ' · ' + (it.tiles || 1) + ' 块' : ' · 插值')
          + (it.ms ? ' · ' + (it.ms / 1000).toFixed(2) + ' s' : '');
      } else if (it.status === 'fail') {
        meta.textContent = '失败：' + it.err;
      } else {
        meta.textContent = '未处理';
      }

      row.appendChild(name);
      row.appendChild(meta);

      if (it.status === 'ok') {
        var dl = document.createElement('a');
        dl.href = it.outUrl;
        dl.download = outputName(it);
        dl.textContent = '下载';
        row.appendChild(dl);

        row.addEventListener('click', function (ev) {
          if (ev.target === dl) return;
          selectResult(it.id);
        });
        row.style.cursor = 'pointer';
      }

      els.resultList.appendChild(row);
    });
  }

  function selectResult(id) {
    var it = null;
    for (var i = 0; i < items.length; i++) { if (items[i].id === id) { it = items[i]; break; } }
    if (!it || it.status !== 'ok') return;
    currentId = id;

    els.cmpOrig.src = it.srcUrl || '';
    els.cmpOut.src = it.outUrl || '';
  syncCompare(it);
    els.cmpOrigMeta.textContent = it.srcW + '×' + it.srcH + ' · ' + formatBytes(it.size);
    els.cmpOutMeta.textContent = it.outW + '×' + it.outH + ' · ' + formatBytes(it.bytes)
      + (it.engine === 'ai'
        ? ' · AI 超分（' + (it.backend || '—') + '，' + (it.tiles || 1) + ' 块）'
        : ' · 插值 pica')
      + (it.ms ? ' · 用时 ' + (it.ms / 1000).toFixed(2) + ' s' : '');
    els.downloadBtn.href = it.outUrl;
    els.downloadBtn.download = outputName(it);
    els.downloadBtn.textContent = '下载当前图片（' + outputName(it) + '）';

    renderResults();
  }

  /* ------------------------------------------------------------------ ZIP */

  var crcTable = null;

  function crc32(u8) {
    if (!crcTable) {
      crcTable = new Int32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        crcTable[n] = c;
      }
    }
    var crc = -1;
    for (var i = 0; i < u8.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ u8[i]) & 0xFF];
    return (crc ^ -1) >>> 0;
  }

  function dosStamp(d) {
    var time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((Math.floor(d.getSeconds() / 2)) & 31);
    var date = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
    return { time: time, date: date };
  }

  /** 仅存储（不压缩）方式打包 ZIP：图片本身已压缩，存储方式最省时且无外部依赖。 */
  function zipStore(entries) {
    var enc = new TextEncoder();
    var stamp = dosStamp(new Date());
    var chunks = [];
    var central = [];
    var offset = 0;

    entries.forEach(function (entry) {
      var nameBytes = enc.encode(entry.name);
      var data = entry.data;
      var crc = crc32(data);

      var head = new DataView(new ArrayBuffer(30));
      head.setUint32(0, 0x04034b50, true);
      head.setUint16(4, 20, true);
      head.setUint16(6, 0x0800, true); // UTF-8 文件名
      head.setUint16(8, 0, true);      // 存储，无压缩
      head.setUint16(10, stamp.time, true);
      head.setUint16(12, stamp.date, true);
      head.setUint32(14, crc, true);
      head.setUint32(18, data.length, true);
      head.setUint32(22, data.length, true);
      head.setUint16(26, nameBytes.length, true);
      head.setUint16(28, 0, true);

      chunks.push(new Uint8Array(head.buffer), nameBytes, data);

      var cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true);
      cen.setUint16(12, stamp.time, true);
      cen.setUint16(14, stamp.date, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, data.length, true);
      cen.setUint32(24, data.length, true);
      cen.setUint16(28, nameBytes.length, true);
      cen.setUint16(30, 0, true);
      cen.setUint16(32, 0, true);
      cen.setUint16(34, 0, true);
      cen.setUint16(36, 0, true);
      cen.setUint32(38, 0, true);
      cen.setUint32(42, offset, true);

      central.push(new Uint8Array(cen.buffer), nameBytes);
      offset += 30 + nameBytes.length + data.length;
    });

    var centralSize = central.reduce(function (s, c) { return s + c.length; }, 0);
    var eocd = new DataView(new ArrayBuffer(22));
    eocd.setUint32(0, 0x06054b50, true);
    eocd.setUint16(4, 0, true);
    eocd.setUint16(6, 0, true);
    eocd.setUint16(8, entries.length, true);
    eocd.setUint16(10, entries.length, true);
    eocd.setUint32(12, centralSize, true);
    eocd.setUint32(16, offset, true);
    eocd.setUint16(20, 0, true);

    return new Blob(chunks.concat(central, [new Uint8Array(eocd.buffer)]), { type: 'application/zip' });
  }

  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function downloadZip() {
    var ok = items.filter(function (it) { return it.status === 'ok' && it.blob; });
    if (!ok.length) { showError('没有可打包的图片'); return; }
    if (ok.length === 1) {
      downloadBlob(ok[0].blob, outputName(ok[0]));
      return;
    }
    els.downloadZipBtn.disabled = true;
    els.downloadZipBtn.textContent = '打包中…';

    var entries = [];
    var chain = Promise.resolve();

    ok.forEach(function (it) {
      chain = chain.then(function () {
        return it.blob.arrayBuffer().then(function (buf) {
          entries.push({ name: outputName(it), data: new Uint8Array(buf) });
        });
      });
    });

    chain.then(function () {
      var zipBlob = zipStore(entries);
      var stamp = new Date();
      var pad = function (n) { return (n < 10 ? '0' : '') + n; };
      var name = 'upscaled-' + stamp.getFullYear() + pad(stamp.getMonth() + 1) + pad(stamp.getDate())
        + '-' + pad(stamp.getHours()) + pad(stamp.getMinutes()) + '.zip';
      downloadBlob(zipBlob, name);
    }).catch(function (err) {
      showError('打包失败：' + ((err && err.message) || err));
    }).then(function () {
      els.downloadZipBtn.disabled = false;
      els.downloadZipBtn.textContent = '打包下载 ZIP';
    });
  }

  /* ---------------------------------------------------------------- 重置 */

  function resetAll() {
    items.forEach(function (it) {
      if (it.srcUrl) URL.revokeObjectURL(it.srcUrl);
      if (it.outUrl) URL.revokeObjectURL(it.outUrl);
    });
    items = [];
    currentId = null;
    els.previewGrid.innerHTML = '';
    els.resultList.innerHTML = '';
    els.filePanel.classList.add('hidden');
    els.resultPanel.classList.add('hidden');
    els.progressPanel.classList.add('hidden');
    els.dropZone.classList.remove('hidden');
    els.cmpOrig.removeAttribute('src');
    els.cmpOut.removeAttribute('src');
    els.customWidth.value = '';
    els.customHeight.value = '';
    showError('');
  }

  /* ---------------------------------------------------------------- 启动 */

  function init() {
    els = {
      protocolTip: $('protocolTip'),
      protocolTipClose: $('protocolTipClose'),
      dropZone: $('dropZone'),
      fileInput: $('fileInput'),
      pickBtn: $('pickBtn'),
      pickHint: $('pickHint'),
      filePanel: $('filePanel'),
      fileSummary: $('fileSummary'),
      previewGrid: $('previewGrid'),
      engineGroup: $('engineGroup'),
      engineHint: $('engineHint'),
      engineFootHint: $('engineFootHint'),
      aiPanel: $('aiPanel'),
      tierGroup: $('tierGroup'),
      aiModelInfo: $('aiModelInfo'),
      unsharpField: $('unsharpField'),
      unsharpThresholdField: $('unsharpThresholdField'),
      scaleGroup: $('scaleGroup'),
      customSizeWrap: $('customSizeWrap'),
      customWidth: $('customWidth'),
      customHeight: $('customHeight'),
      keepRatio: $('keepRatio'),
      unsharp: $('unsharp'),
      unsharpLabel: $('unsharpLabel'),
      unsharpThreshold: $('unsharpThreshold'),
      unsharpThresholdLabel: $('unsharpThresholdLabel'),
      formatGroup: $('formatGroup'),
      keepAlpha: $('keepAlpha'),
      qualityWrap: $('qualityWrap'),
      quality: $('quality'),
      qualityLabel: $('qualityLabel'),
      startBtn: $('startBtn'),
      clearBtn: $('clearBtn'),
      progressPanel: $('progressPanel'),
      stageText: $('stageText'),
      percentText: $('percentText'),
      progressFill: $('progressFill'),
      progressDetail: $('progressDetail'),
      logLine: $('logLine'),
      cancelBtn: $('cancelBtn'),
      resultPanel: $('resultPanel'),
      resultTitle: $('resultTitle'),
      resultCount: $('resultCount'),
      statCount: $('statCount'),
      statPixels: $('statPixels'),
      statTime: $('statTime'),
      cmpOrig: $('cmpOrig'),
      cmpOut: $('cmpOut'),
      cmpOrigMeta: $('cmpOrigMeta'),
      cmpOutMeta: $('cmpOutMeta'),
      resultList: $('resultList'),
      downloadBtn: $('downloadBtn'),
      downloadZipBtn: $('downloadZipBtn'),
      againBtn: $('againBtn'),
      errorBox: $('errorBox')
    };

    initProtocolTip();
    initSegments();
  initModelPicker();
  initCompareSlider();
    initControls();
    initDropZone();
    updateQualityState();
    applyEngineUI();

    els.startBtn.addEventListener('click', run);
    els.clearBtn.addEventListener('click', resetAll);
    els.againBtn.addEventListener('click', resetAll);
    els.downloadZipBtn.addEventListener('click', downloadZip);
    els.cancelBtn.addEventListener('click', function () {
      cancelled = true;
      if (els.logLine) els.logLine.textContent = '取消请求已接收，等待当前图片结束…';
    });

    els.customWidth.addEventListener('input', function () {
      if (els.keepRatio.checked && items[0] && items[0].srcW && this.value) {
        els.customHeight.value = Math.round(items[0].srcH * (parseInt(this.value, 10) / items[0].srcW)) || '';
      }
      renderPreview();
    });
    els.customHeight.addEventListener('input', function () {
      if (els.keepRatio.checked && items[0] && items[0].srcH && this.value) {
        els.customWidth.value = Math.round(items[0].srcW * (parseInt(this.value, 10) / items[0].srcH)) || '';
      }
      renderPreview();
    });
    els.keepRatio.addEventListener('change', function () {
      if (this.checked) syncCustomFromFirst();
    });
  }

  var ids = null;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
