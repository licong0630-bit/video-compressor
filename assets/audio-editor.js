(function () {
  'use strict';

  /* ================= 基础工具 ================= */
  function $(id) { return document.getElementById(id); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) return '00:00.0';
    var m = Math.floor(sec / 60);
    var s = sec - m * 60;
    return pad2(m) + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  }
  function fmtSize(bytes) {
    if (!bytes && bytes !== 0) return '—';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1048576).toFixed(2) + ' MB';
  }
  function parseTime(str) {
    if (str === null || str === undefined) return null;
    var s = String(str).trim();
    if (!s) return null;
    if (s.indexOf(':') >= 0) {
      var seg = s.split(':');
      if (seg.length === 2) {
        var mm = parseFloat(seg[0]);
        var ss = parseFloat(seg[1]);
        if (!isFinite(mm) || !isFinite(ss)) return null;
        return mm * 60 + ss;
      }
      return null;
    }
    var v = parseFloat(s);
    return isFinite(v) ? v : null;
  }
  function show(el) { if (el) el.classList.remove('hidden'); }
  function hide(el) { if (el) el.classList.add('hidden'); }

  /* ================= 状态 ================= */
  var clips = [];
  var totalDuration = 0;
  var mergedBuffer = null;
  var mergedKey = '';
  var selection = { start: null, end: null };
  var audioCtx = null;
  var playSource = null;
  var isFileProtocol = location.protocol === 'file:';
  var busy = false;
  var syncingInputs = false;

  var opts = {
    silence: false,
    thresh: -40,
    silenceDur: 0.5,
    denoise: false,
    level: 'medium',
    tempo: 1,
    fadeIn: 0,
    fadeOut: 0,
    fmt: 'mp3',
    br: '192'
  };

  var DENOISE = {
    light: { nr: 6, nf: -25, hint: '轻度：噪声衰减 6 dB，噪声底 -25 dB，尽量保留高频细节。' },
    medium: { nr: 12, nf: -30, hint: '中度：噪声衰减 12 dB，噪声底 -30 dB，适合风扇、空调等稳定底噪。' },
    strong: { nr: 24, nf: -40, hint: '强力：噪声衰减 24 dB，噪声底 -40 dB，底噪明显时用，人声可能偏干。' }
  };

  var AUDIO_EXT = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'flac', 'opus', 'aif', 'aiff', 'mp4', 'webm'];

  var result = { url: '', name: '', duration: 0, size: 0 };

  /* ================= 元素 ================= */
  var el = {};
  function grabEls() {
    ['protocolTip', 'protocolTipClose', 'dropZone', 'fileInput', 'pickBtn', 'pickHint',
      'filePanel', 'fileSummary', 'clipList', 'waveCanvas', 'infoDuration', 'infoSelection',
      'selAllBtn', 'selClearBtn', 'playSelBtn', 'stopPlayBtn',
      'playBtn', 'playBtnText', 'curTime', 'seekTrack', 'seekFill', 'seekKnob',
      'selStartInput', 'selEndInput',
      'silenceToggle', 'silenceParams', 'silenceThresh', 'threshLabel', 'silenceDur', 'silenceDurLabel',
      'denoiseToggle', 'denoiseParams', 'denoiseGroup', 'denoiseHint',
      'tempoInput', 'tempoLabel', 'tempoPresets', 'tempoHint', 'fadeInInput', 'fadeOutInput', 'fadeInLabel', 'fadeOutLabel',
      'fmtGroup', 'brWrap', 'brGroup', 'namingSample',
      'startBtn', 'coreStatus',
      'progressPanel', 'stageText', 'percentText', 'progressFill', 'progressDetail',
      'resultPanel', 'resultTitle', 'resultCount', 'srcDur', 'outDur', 'outSize', 'costTime',
      'resultAudio', 'downloadBtn', 'againBtn', 'errorBox'
    ].forEach(function (id) { el[id] = $(id); });
  }

  /* ================= 错误与进度 ================= */
  function showError(msg) {
    if (!el.errorBox) return;
    el.errorBox.textContent = msg;
    show(el.errorBox);
  }
  function clearError() {
    if (!el.errorBox) return;
    el.errorBox.textContent = '';
    hide(el.errorBox);
  }
  function setStage(stage, percent, detail) {
    show(el.progressPanel);
    if (el.stageText && stage) el.stageText.textContent = stage;
    var p = Math.round(clamp(percent, 0, 100));
    if (el.percentText) el.percentText.textContent = p + '%';
    if (el.progressFill) el.progressFill.style.width = p + '%';
    if (el.progressDetail && detail) el.progressDetail.textContent = detail;
  }
  function setCoreStatus(text) { if (el.coreStatus) el.coreStatus.textContent = text; }

  /* ================= 音频解码与波形 ================= */
  function getCtx() {
    if (!audioCtx) {
      var Ctor = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctor();
    }
    return audioCtx;
  }
  function decodeAudio(arrayBuffer) {
    return new Promise(function (resolve, reject) {
      var ctx = getCtx();
      var ret = ctx.decodeAudioData(arrayBuffer, resolve, function (err) { reject(err || new Error('解码失败')); });
      if (ret && typeof ret.then === 'function') ret.then(resolve, reject);
    });
  }
  function fileExt(name) {
    var m = /\.([a-z0-9]+)$/i.exec(name || '');
    return m ? m[1].toLowerCase() : '';
  }
  function isAudioFile(file) {
    if (!file) return false;
    if (file.type && file.type.indexOf('audio/') === 0) return true;
    var ext = fileExt(file.name);
    return AUDIO_EXT.indexOf(ext) >= 0;
  }

  var PEAK_BUCKETS = 4096;
  function computePeaks(buffer) {
    var buckets = PEAK_BUCKETS;
    var mins = new Float32Array(buckets);
    var maxs = new Float32Array(buckets);
    var chs = Math.min(buffer.numberOfChannels, 2);
    var len = buffer.length;
    var step = Math.max(1, Math.floor(len / buckets));
    for (var c = 0; c < chs; c++) {
      var data = buffer.getChannelData(c);
      for (var i = 0; i < buckets; i++) {
        var s = i * step;
        var e = Math.min(len, s + step);
        var mx = 0, mn = 0;
        for (var j = s; j < e; j++) {
          var v = data[j];
          if (v > mx) mx = v;
          if (v < mn) mn = v;
        }
        if (c === 0) { maxs[i] = mx; mins[i] = mn; }
        else { if (mx > maxs[i]) maxs[i] = mx; if (mn < mins[i]) mins[i] = mn; }
      }
    }
    return { mins: mins, maxs: maxs };
  }

  function relayoutClips() {
    var start = 0;
    totalDuration = 0;
    clips.forEach(function (c) {
      c.start = start;
      start += c.duration;
      totalDuration += c.duration;
    });
    mergedBuffer = null;
    mergedKey = '';
    if (document.body) document.body.classList.toggle('au-focus', clips.length > 0);
    loopStop();
    playPos = 0;
    playMode = 'all';
    setPlaying(false);
    updateTransport();
    drawWave();
  }

  function peakAt(t) {
    if (!totalDuration || !clips.length) return 0;
    if (t < 0) t = 0;
    for (var i = 0; i < clips.length; i++) {
      var c = clips[i];
      if (t >= c.start && t < c.start + c.duration) {
        var local = (t - c.start) / c.duration;
        var idx = clamp(Math.floor(local * c.peaks.maxs.length), 0, c.peaks.maxs.length - 1);
        return Math.max(Math.abs(c.peaks.maxs[idx]), Math.abs(c.peaks.mins[idx]));
      }
    }
    return 0;
  }

  var canvasCtx = null;
  var cssW = 0, cssH = 0, dpr = 1;

  function prepareCanvas() {
    var c = el.waveCanvas;
    if (!c) return false;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cssW = Math.max(160, Math.round(c.clientWidth));
    cssH = Math.max(80, Math.round(c.clientHeight));
    if (c.width !== Math.round(cssW * dpr) || c.height !== Math.round(cssH * dpr)) {
      c.width = Math.round(cssW * dpr);
      c.height = Math.round(cssH * dpr);
    }
    canvasCtx = c.getContext('2d');
    return !!canvasCtx;
  }

  function hasSelection() {
    return selection.start !== null && selection.end !== null && (selection.end - selection.start) >= 0.05;
  }

  function drawWave() {
    if (!el.waveCanvas) return;
    if (!canvasCtx || !cssW) { if (!prepareCanvas()) return; }
    var g = canvasCtx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cssW, cssH);

    var mid = cssH / 2;
    g.strokeStyle = 'rgba(255,255,255,0.16)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, mid);
    g.lineTo(cssW, mid);
    g.stroke();

    if (!clips.length || !totalDuration) return;

    var selS = hasSelection() ? selection.start : null;
    var selE = hasSelection() ? selection.end : null;

    clips.forEach(function (c) {
      var x0 = Math.floor((c.start / totalDuration) * cssW);
      var x1 = Math.ceil(((c.start + c.duration) / totalDuration) * cssW);
      var buckets = c.peaks.maxs.length;
      for (var x = x0; x < x1; x++) {
        var localT = ((x + 0.5) / cssW) * totalDuration;
        var frac = (localT - c.start) / c.duration;
        if (frac < 0) frac = 0;
        if (frac > 1) frac = 1;
        var idx = clamp(Math.floor(frac * buckets), 0, buckets - 1);
        var mx = c.peaks.maxs[idx];
        var mn = c.peaks.mins[idx];
        var amp = Math.max(Math.abs(mx), Math.abs(mn));
        var h = Math.max(1, amp * (cssH * 0.44));
        var tMid = (x + 0.5) / cssW * totalDuration;
        var inSel = (selS === null) || (tMid >= selS && tMid <= selE);
        g.strokeStyle = inSel ? 'rgba(126,126,255,0.95)' : 'rgba(255,255,255,0.22)';
        g.beginPath();
        g.moveTo(x + 0.5, mid - h);
        g.lineTo(x + 0.5, mid + h);
        g.stroke();
      }
      if (c.start > 0) {
        g.strokeStyle = 'rgba(255,255,255,0.28)';
        g.setLineDash([4, 4]);
        g.beginPath();
        g.moveTo(x0 + 0.5, 0);
        g.lineTo(x0 + 0.5, cssH);
        g.stroke();
        g.setLineDash([]);
      }
    });

    if (selS !== null) {
      var sx = (selS / totalDuration) * cssW;
      var ex = (selE / totalDuration) * cssW;
      g.fillStyle = 'rgba(91,91,214,0.16)';
      g.fillRect(sx, 0, Math.max(1, ex - sx), cssH);
      g.strokeStyle = 'rgba(150,150,255,0.95)';
      g.lineWidth = 2;
      [sx, ex].forEach(function (px) {
        g.beginPath();
        g.moveTo(px, 0);
        g.lineTo(px, cssH);
        g.stroke();
        g.fillStyle = '#8f8fff';
        g.fillRect(px - 2, 0, 4, 10);
        g.fillRect(px - 2, cssH - 10, 4, 10);
      });
    }

    drawFxOverlay(g);
    drawPlayhead(g);
  }

  /* ====== 滑块 → 波形实时联动（rAF 节流，拖动过程连续更新） ====== */
  var waveRafId = 0;
  function requestWave() {
    if (waveRafId) return;
    var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
    waveRafId = raf(function () {
      waveRafId = 0;
      drawWave();
      updateSelectionInfo();
    });
  }

  function fxLabelBox(g, text, x, y) {
    var tw = g.measureText(text).width;
    g.fillStyle = 'rgba(10, 10, 32, 0.74)';
    g.fillRect(x - 5, y - 11, tw + 10, 16);
    g.fillStyle = '#ded8ff';
    g.fillText(text, x, y);
    return tw;
  }

  /* 在波形上叠加淡入/淡出斜坡、变速输出时长，随滑块即时变化 */
  function drawFxOverlay(g) {
    if (!totalDuration || !cssW || !cssH) return;
    var rs = hasSelection() ? selection.start : 0;
    var re = hasSelection() ? selection.end : totalDuration;
    var span = re - rs;
    if (span <= 0.001) return;
    var xOf = function (t) { return clamp((t / totalDuration) * cssW, 0, cssW); };
    var pxPerSec = cssW / totalDuration;
    g.save();
    g.font = '600 11px ui-sans-serif, -apple-system, "PingFang SC", sans-serif';
    g.textBaseline = 'alphabetic';

    var fadeIn = Math.min(Math.max(opts.fadeIn || 0, 0), span);
    var fadeOut = Math.min(Math.max(opts.fadeOut || 0, 0), span);

    if (fadeIn > 0.001) {
      var wIn = Math.max(3, fadeIn * pxPerSec);
      var xa = xOf(rs);
      g.fillStyle = 'rgba(148, 128, 255, 0.26)';
      g.fillRect(xa, 0, Math.min(wIn, cssW - xa), cssH);
      g.strokeStyle = 'rgba(210, 200, 255, 0.95)';
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(xa, cssH - 4);
      g.lineTo(xa + wIn, 4);
      g.stroke();
      var txIn = xa + 5;
      if (txIn + 62 > cssW) txIn = Math.max(4, cssW - 66);
      fxLabelBox(g, '淡入 ' + fadeIn.toFixed(1) + 's', txIn + 5, 16);
    }
    if (fadeOut > 0.001) {
      var wOut = Math.max(3, fadeOut * pxPerSec);
      var xb = xOf(re);
      g.fillStyle = 'rgba(148, 128, 255, 0.26)';
      g.fillRect(Math.max(0, xb - wOut), 0, Math.min(wOut, xb), cssH);
      g.strokeStyle = 'rgba(210, 200, 255, 0.95)';
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(xb - wOut, 4);
      g.lineTo(xb, cssH - 4);
      g.stroke();
      var text = '淡出 ' + fadeOut.toFixed(1) + 's';
      var tw = g.measureText(text).width;
      var txOut = xb - wOut - tw - 10;
      if (txOut < 4) txOut = 4;
      fxLabelBox(g, text, txOut + 5, 16);
    }

    var tempo = tempoNow();
    if (Math.abs(tempo - 1) > 0.0005) {
      var bx0 = xOf(rs);
      var bx1 = xOf(re);
      g.strokeStyle = 'rgba(150, 150, 255, 0.55)';
      g.lineWidth = 1;
      g.beginPath();
      var step = 0.25;
      var maxTicks = 400;
      var tc = 0;
      for (var t = rs; t <= re + 1e-6 && tc < maxTicks; t += step, tc++) {
        var x = xOf(t);
        g.moveTo(x, cssH - 7);
        g.lineTo(x, cssH - 2);
      }
      g.stroke();
      var badge = '变速 ' + tempo.toFixed(2) + '× · 输出 ' + (span / tempo).toFixed(2) + 's';
      var bw = g.measureText(badge).width;
      var bx = bx1 - bw - 14;
      if (bx < 4) bx = 4;
      if (bx + bw + 10 > cssW) bx = Math.max(4, cssW - bw - 10);
      g.fillStyle = 'rgba(91, 91, 214, 0.92)';
      g.fillRect(bx, cssH - 30, bw + 12, 17);
      g.fillStyle = '#fff';
      g.fillText(badge, bx + 6, cssH - 18);
      void bx0;
    }
    g.restore();
  }
  /* ================= 变速 ================= */
  /* atempo 单条只接受 0.5–2.0，超出范围必须拆成多级串联 */
  var TEMPO_MIN = 0.25;
  var TEMPO_MAX = 4;
  var TEMPO_SAFE_LO = 0.5;
  var TEMPO_SAFE_HI = 2;

  function tempoNow() {
    var t = parseFloat(opts.tempo);
    if (!isFinite(t) || t <= 0) t = 1;
    if (t < TEMPO_MIN) t = TEMPO_MIN;
    if (t > TEMPO_MAX) t = TEMPO_MAX;
    return t;
  }

  function atempoNum(v) {
    var s = v.toFixed(4);
    s = s.replace(/0+$/, '');
    s = s.replace(/\.$/, '');
    return s;
  }

  /* 返回 atempo 滤镜片段数组，例如 3× → ['atempo=2','atempo=1.5']，0.25× → ['atempo=0.5','atempo=0.5'] */
  function buildAtempoChain(tempo) {
    var t = parseFloat(tempo);
    if (!isFinite(t) || t <= 0) t = 1;
    if (t < TEMPO_MIN) t = TEMPO_MIN;
    if (t > TEMPO_MAX) t = TEMPO_MAX;
    if (Math.abs(t - 1) < 0.0005) return [];
    var out = [];
    var remain = t;
    var guard = 0;
    while (remain > TEMPO_SAFE_HI + 1e-9 && guard < 8) {
      out.push(TEMPO_SAFE_HI);
      remain = remain / TEMPO_SAFE_HI;
      guard += 1;
    }
    while (remain < TEMPO_SAFE_LO - 1e-9 && guard < 8) {
      out.push(TEMPO_SAFE_LO);
      remain = remain / TEMPO_SAFE_LO;
      guard += 1;
    }
    if (Math.abs(remain - 1) > 0.0005) out.push(remain);
    return out.map(function (v) { return 'atempo=' + atempoNum(v); });
  }

  /* 滑块 / 档位按钮 / 数值标签 / 音质提示统一由这里刷新 */
  function syncTempoUI() {
    var t = tempoNow();
    opts.tempo = t;
    if (el.tempoInput) {
      if (Math.abs((parseFloat(el.tempoInput.value) || 1) - t) > 1e-9) {
        el.tempoInput.value = String(t);
      }
      paintRange(el.tempoInput);
    }
    if (el.tempoLabel) el.tempoLabel.textContent = t.toFixed(2) + '×';
    if (el.tempoPresets) {
      var btns = el.tempoPresets.querySelectorAll('.seg-btn');
      for (var i = 0; i < btns.length; i += 1) {
        var v = parseFloat(btns[i].getAttribute('data-tempo'));
        var on = isFinite(v) && Math.abs(v - t) < 1e-9;
        btns[i].classList.toggle('active', on);
        btns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    }
    if (el.tempoHint) {
      var extreme = t < TEMPO_SAFE_LO - 1e-9 || t > TEMPO_SAFE_HI + 1e-9;
      if (extreme) {
        el.tempoHint.textContent = '音高保持不变，' + t.toFixed(2) + '× 由多级 atempo 拆分实现；' +
          (t > TEMPO_SAFE_HI ? '高速档' : '低速档') + '可能出现中高频相位感与齿音变化，建议先小段试听。';
        show(el.tempoHint);
      } else {
        hide(el.tempoHint);
      }
    }
  }

  /* ================= 选区 ================= */
  function fxSummary() {
    var parts = [];
    var fi = parseFloat(opts.fadeIn) || 0;
    var fo = parseFloat(opts.fadeOut) || 0;
    var tp = tempoNow();
    var span = hasSelection() ? (selection.end - selection.start) : totalDuration;
    if (fi > 0) parts.push('淡入 ' + fi.toFixed(1) + 's');
    if (fo > 0) parts.push('淡出 ' + fo.toFixed(1) + 's');
    if (Math.abs(tp - 1) > 0.0005 && span > 0) parts.push('变速 ' + tp.toFixed(2) + '× → 输出 ' + (span / tp).toFixed(2) + 's');
    return parts.length ? ' · ' + parts.join(' / ') : '';
  }

  function updateSelectionInfo() {
    if (!el.infoSelection) return;
    if (hasSelection()) {
      el.infoSelection.textContent = fmtTime(selection.start) + ' → ' + fmtTime(selection.end) +
        '（' + (selection.end - selection.start).toFixed(1) + ' s）' + fxSummary();
    } else {
      el.infoSelection.textContent = '未选择（整段保留）' + fxSummary();
    }
    syncSelectionInputs();
  }
  function syncSelectionInputs() {
    syncingInputs = true;
    if (el.selStartInput) el.selStartInput.value = hasSelection() ? selection.start.toFixed(1) : '';
    if (el.selEndInput) el.selEndInput.value = hasSelection() ? selection.end.toFixed(1) : '';
    syncingInputs = false;
  }
  function setSelection(s, e) {
    if (s === null || e === null) {
      selection.start = null;
      selection.end = null;
    } else {
      var a = clamp(s, 0, totalDuration);
      var b = clamp(e, 0, totalDuration);
      if (b < a) { var t = a; a = b; b = t; }
      if (b - a < 0.05) {
        selection.start = null;
        selection.end = null;
      } else {
        selection.start = a;
        selection.end = b;
      }
    }
    updateSelectionInfo();
    drawWave();
    updateNaming();
    clearResultIfStale();
  }

  var drag = null;
  function canvasTimeFromEvent(ev) {
    var r = el.waveCanvas.getBoundingClientRect();
    var x = (ev.clientX - r.left) / Math.max(1, r.width);
    return clamp(x, 0, 1) * totalDuration;
  }
  function bindCanvas() {
    var c = el.waveCanvas;
    if (!c) return;
    c.addEventListener('pointerdown', function (ev) {
      if (!totalDuration) return;
      if (c.setPointerCapture) { try { c.setPointerCapture(ev.pointerId); } catch (e) {} }
      var t = canvasTimeFromEvent(ev);
      var pxPerSec = cssW / Math.max(0.001, totalDuration);
      if (hasSelection()) {
        var ds = Math.abs(t - selection.start) * pxPerSec;
        var de = Math.abs(t - selection.end) * pxPerSec;
        if (ds <= 10 && ds <= de) { drag = { mode: 'start', anchor: selection.end }; return; }
        if (de <= 10) { drag = { mode: 'end', anchor: selection.start }; return; }
      }
      drag = { mode: 'new', anchor: t, moved: false, downX: ev.clientX };
      ev.preventDefault();
    });
    c.addEventListener('pointermove', function (ev) {
      if (!drag) return;
      var t = canvasTimeFromEvent(ev);
      if (drag.mode === 'new') {
        if (!drag.moved && Math.abs(ev.clientX - drag.downX) < 3) return;
        drag.moved = true;
        setSelection(Math.min(drag.anchor, t), Math.max(drag.anchor, t));
      } else if (drag.mode === 'start') {
        setSelection(t, drag.anchor);
      } else {
        setSelection(drag.anchor, t);
      }
      ev.preventDefault();
    });
    function endDrag(ev) {
      if (!drag) return;
      var pending = drag;
      drag = null;
      if (pending.mode === 'new' && !pending.moved && ev && ev.type === 'pointerup') {
        seekTo(canvasTimeFromEvent(ev));
      }
      if (ev && ev.pointerId !== undefined && c.releasePointerCapture) {
        try { c.releasePointerCapture(ev.pointerId); } catch (e) {}
      }
    }
    c.addEventListener('pointerup', endDrag);
    c.addEventListener('pointercancel', endDrag);
    c.addEventListener('pointerleave', function (ev) { if (drag && ev.buttons === 0) endDrag(ev); });
    c.addEventListener('dblclick', function (ev) { setSelection(null, null); ev.preventDefault(); });
    window.addEventListener('resize', function () {
      if (prepareCanvas()) drawWave();
    });
  }

  /* ================= 试听 ================= */
  function setPlaying(on) {
    var selMode = !!on && playMode === 'sel';
    if (el.playSelBtn) el.playSelBtn.textContent = selMode ? '试听中…' : '试听选区';
    if (el.stopPlayBtn) el.stopPlayBtn.disabled = !on;
    if (el.playBtn) el.playBtn.classList.toggle('is-playing', !!on);
    if (el.playBtnText) el.playBtnText.textContent = on ? '暂停' : '播放';
    if (el.playBtn) el.playBtn.setAttribute('aria-label', on ? '暂停' : '整段播放');
  }
  function stopPlayback() {
    if (playSource) {
      try { playSource.stop(); } catch (e) {}
      try { playSource.disconnect(); } catch (e) {}
      playSource = null;
    }
    loopStop();
    playPos = 0;
    setPlaying(false);
    updateTransport();
    if (el.waveCanvas) drawWave();
  }
  function buildMergedBuffer() {
    if (mergedBuffer && mergedKey === clips.map(function (c) { return c.id; }).join(',')) return mergedBuffer;
    if (!clips.length) return null;
    if (totalDuration > 900) return null;
    var ctx = getCtx();
    var rate = clips[0].buffer.sampleRate;
    var channels = Math.min(2, Math.max.apply(null, clips.map(function (c) { return c.buffer.numberOfChannels; })));
    var frames = 0;
    clips.forEach(function (c) { frames += Math.round(c.duration * rate); });
    var out = ctx.createBuffer(channels, Math.max(1, frames), rate);
    var offset = 0;
    clips.forEach(function (c) {
      var len = Math.round(c.duration * rate);
      for (var ch = 0; ch < channels; ch++) {
        var srcCh = c.buffer.numberOfChannels > ch ? c.buffer.getChannelData(ch) : c.buffer.getChannelData(0);
        out.getChannelData(ch).set(srcCh.subarray(0, Math.min(srcCh.length, len)), offset);
      }
      offset += len;
    });
    mergedBuffer = out;
    mergedKey = clips.map(function (c) { return c.id; }).join(',');
    return out;
  }
  function playSelection() {
    if (!clips.length || !totalDuration) return;
    if (playMode === 'sel' && isPlaying()) { togglePlay(); return; }
    var s = hasSelection() ? selection.start : 0;
    var e = hasSelection() ? selection.end : totalDuration;
    playRange(s, e, 'sel');
  }

  /* ================= 播放器（整段播放 / 进度 / 波形定位） ================= */
  var playPos = 0;
  var playMode = 'all';
  var playLoop = 0;
  var playNode = null;
  var playStartedAt = 0;
  var playStartedWall = 0;
  var playFrom = 0;
  var playEnd = 0;
  var playLastDraw = 0;

  function isPlaying() {
    return !!playNode;
  }
  function nowMs() {
    return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  }
  function currentPlayPos() {
    if (!playNode) return playPos;
    var ctx = getCtx();
    var delta;
    if (ctx.state === 'running') {
      delta = ctx.currentTime - playStartedAt;
    } else {
      delta = playStartedWall ? (nowMs() - playStartedWall) / 1000 : 0;
    }
    return clamp(playFrom + Math.max(0, delta), 0, totalDuration || 0);
  }
  function loopStop() {
    if (playNode) {
      try { playNode.onended = null; } catch (e) {}
      try { playNode.stop(); } catch (e) {}
      try { playNode.disconnect(); } catch (e) {}
      playNode = null;
    }
    if (playLoop) { cancelAnimationFrame(playLoop); playLoop = 0; }
  }
  function updateTransport() {
    var total = totalDuration || 0;
    var pos = clamp(playPos, 0, total);
    if (el.curTime) el.curTime.textContent = fmtTime(pos);
    if (el.infoDuration) el.infoDuration.textContent = total ? fmtTime(total) : '—';
    var pct = total > 0 ? (pos / total) * 100 : 0;
    if (el.seekFill) el.seekFill.style.width = pct.toFixed(3) + '%';
    if (el.seekKnob) el.seekKnob.style.left = pct.toFixed(3) + '%';
    if (el.seekTrack) el.seekTrack.setAttribute('aria-valuenow', String(Math.round(pct)));
  }
  function drawPlayhead(g) {
    if (!totalDuration) return;
    var px = (clamp(playPos, 0, totalDuration) / totalDuration) * cssW;
    g.save();
    g.strokeStyle = 'rgba(255, 209, 102, 0.95)';
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(px, 0);
    g.lineTo(px, cssH);
    g.stroke();
    g.fillStyle = '#ffd166';
    g.beginPath();
    g.moveTo(px - 5, 0);
    g.lineTo(px + 5, 0);
    g.lineTo(px, 8);
    g.closePath();
    g.fill();
    g.restore();
  }
  function tickPlay() {
    if (!playNode) return;
    playPos = currentPlayPos();
    updateTransport();
    var now = nowMs();
    if (now - playLastDraw > 60) { playLastDraw = now; drawWave(); }
    playLoop = requestAnimationFrame(tickPlay);
  }
  function playRange(s, e, mode) {
    if (!clips.length || !totalDuration) return false;
    var buf = buildMergedBuffer();
    if (!buf) {
      showError('音频总时长较长（超过 15 分钟），波形试听已关闭以节省内存；请直接处理后在结果区试听。');
      return false;
    }
    clearError();
    loopStop();
    var ctx = getCtx();
    if (ctx.state === 'suspended') { try { ctx.resume(); } catch (err) {} }
    var limit = Math.min(totalDuration, buf.duration);
    if (limit <= 0.06) return false;
    var a = clamp(s, 0, Math.max(0, limit - 0.05));
    var b = clamp(e, a + 0.05, limit);
    var node = ctx.createBufferSource();
    node.buffer = buf;
    node.connect(ctx.destination);
    try {
      node.start(0, clamp(a, 0, buf.duration - 0.01), Math.max(0.05, b - a));
    } catch (err) {
      showError('播放失败：' + (err && err.message ? err.message : '浏览器拒绝了播放请求'));
      return false;
    }
    playNode = node;
    playFrom = a;
    playEnd = b;
    playMode = mode || 'all';
    playStartedAt = ctx.currentTime;
    playStartedWall = nowMs();
    playPos = a;
    playLastDraw = 0;
    setPlaying(true);
    node.onended = function () {
      if (playNode !== node) return;
      playNode = null;
      if (playLoop) { cancelAnimationFrame(playLoop); playLoop = 0; }
      playPos = playEnd;
      setPlaying(false);
      updateTransport();
      drawWave();
    };
    updateTransport();
    tickPlay();
    return true;
  }
  function togglePlay() {
    if (!totalDuration) return;
    if (playNode) {
      playPos = currentPlayPos();
      loopStop();
      setPlaying(false);
      updateTransport();
      drawWave();
      return;
    }
    var startAt = playPos;
    if (playMode === 'sel' && hasSelection()) {
      if (startAt < selection.start - 0.02 || startAt >= selection.end - 0.02) startAt = selection.start;
      playRange(startAt, selection.end, 'sel');
      return;
    }
    if (startAt >= totalDuration - 0.05) startAt = 0;
    playRange(startAt, totalDuration, 'all');
  }
  function seekTo(t) {
    if (!totalDuration) return;
    playPos = clamp(t, 0, totalDuration);
    if (playNode) {
      var end = (playMode === 'sel' && hasSelection()) ? selection.end : totalDuration;
      if (end - playPos < 0.05) end = Math.min(totalDuration, playPos + 0.05);
      playRange(playPos, end, playMode);
      return;
    }
    updateTransport();
    drawWave();
  }
  function resetPlayhead() {
    loopStop();
    playPos = 0;
    playMode = 'all';
    setPlaying(false);
    updateTransport();
  }
  function bindSeekTrack() {
    var tr = el.seekTrack;
    if (!tr) return;
    var dragging = false;
    function ratioOf(ev) {
      var r = tr.getBoundingClientRect();
      var w = Math.max(1, r.width);
      return clamp((ev.clientX - r.left) / w, 0, 1);
    }
    function onDown(ev) {
      if (!totalDuration) return;
      dragging = true;
      if (tr.setPointerCapture) { try { tr.setPointerCapture(ev.pointerId); } catch (e) {} }
      seekTo(ratioOf(ev) * totalDuration);
      ev.preventDefault();
    }
    function onMove(ev) {
      if (!dragging) return;
      seekTo(ratioOf(ev) * totalDuration);
      ev.preventDefault();
    }
    function onUp(ev) {
      if (!dragging) return;
      dragging = false;
      if (tr.releasePointerCapture) { try { tr.releasePointerCapture(ev.pointerId); } catch (e) {} }
    }
    tr.addEventListener('pointerdown', onDown);
    tr.addEventListener('pointermove', onMove);
    tr.addEventListener('pointerup', onUp);
    tr.addEventListener('pointercancel', onUp);
    tr.addEventListener('keydown', function (ev) {
      if (!totalDuration) return;
      if (ev.key === 'ArrowRight') { seekTo(playPos + (ev.shiftKey ? 5 : 1)); ev.preventDefault(); }
      else if (ev.key === 'ArrowLeft') { seekTo(playPos - (ev.shiftKey ? 5 : 1)); ev.preventDefault(); }
      else if (ev.key === ' ') { togglePlay(); ev.preventDefault(); }
    });
  }

  /* ================= 文件列表 UI ================= */
  function renderClipList() {
    if (!el.clipList) return;
    el.clipList.innerHTML = '';
    clips.forEach(function (c, i) {
      var row = document.createElement('div');
      row.className = 'au-row';

      var idx = document.createElement('span');
      idx.className = 'au-row-idx';
      idx.textContent = String(i + 1);

      var main = document.createElement('div');
      main.className = 'au-row-main';
      var name = document.createElement('span');
      name.className = 'au-row-name';
      name.textContent = c.name;
      name.title = c.name;
      var meta = document.createElement('span');
      meta.className = 'au-row-meta';
      meta.textContent = fmtTime(c.duration) + ' · ' + fmtSize(c.file.size);
      main.appendChild(name);
      main.appendChild(meta);

      var actions = document.createElement('div');
      actions.className = 'au-row-actions';

      var up = document.createElement('button');
      up.type = 'button';
      up.className = 'au-mini';
      up.textContent = '上移';
      up.disabled = (i === 0);
      up.addEventListener('click', function () { moveClip(i, -1); });

      var down = document.createElement('button');
      down.type = 'button';
      down.className = 'au-mini';
      down.textContent = '下移';
      down.disabled = (i === clips.length - 1);
      down.addEventListener('click', function () { moveClip(i, 1); });

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'au-mini';
      del.textContent = '移除';
      del.addEventListener('click', function () { removeClip(i); });

      actions.appendChild(up);
      actions.appendChild(down);
      actions.appendChild(del);

      row.appendChild(idx);
      row.appendChild(main);
      row.appendChild(actions);
      el.clipList.appendChild(row);
    });

    if (el.fileSummary) {
      var total = clips.reduce(function (s, c) { return s + c.file.size; }, 0);
      el.fileSummary.textContent = clips.length + ' 段音频 · 总时长 ' + fmtTime(totalDuration) +
        ' · 合计 ' + fmtSize(total) + (clips.length > 1 ? ' · 将按列表顺序拼接合并' : '');
    }
  }
  function moveClip(i, dir) {
    var j = i + dir;
    if (j < 0 || j >= clips.length) return;
    var t = clips[i];
    clips[i] = clips[j];
    clips[j] = t;
    relayoutClips();
    renderClipList();
    clearResultIfStale();
  }
  function removeClip(i) {
    clips.splice(i, 1);
    if (!clips.length) {
      resetAll();
      return;
    }
    setSelection(null, null);
    relayoutClips();
    renderClipList();
    clearResultIfStale();
  }

  function resetAll() {
    stopPlayback();
    resetPlayhead();
    if (document.body) document.body.classList.remove('au-focus');
    clips = [];
    totalDuration = 0;
    mergedBuffer = null;
    mergedKey = '';
    selection.start = null;
    selection.end = null;
    if (el.clipList) el.clipList.innerHTML = '';
    if (el.fileSummary) el.fileSummary.textContent = '';
    if (el.infoDuration) el.infoDuration.textContent = '—';
    if (el.infoSelection) el.infoSelection.textContent = '未选择（整段保留）';
    hide(el.filePanel);
    hide(el.progressPanel);
    hide(el.resultPanel);
    clearError();
    if (el.fileInput) el.fileInput.value = '';
    if (el.waveCanvas) {
      canvasCtx = null;
      cssW = 0;
    }
  }

  /* ================= 载入文件 ================= */
  async function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var rejected = [];
    var accepted = files.filter(function (f) {
      if (isAudioFile(f)) return true;
      rejected.push(f.name);
      return false;
    });
    if (!accepted.length) {
      showError('没有可用的音频文件：' + rejected.join('、') + '。请选择 MP3 / WAV / M4A / AAC / OGG / FLAC 等格式。');
      return;
    }
    clearError();
    setStage('解析音频', 2, '正在读取音频并生成波形…');
    var failed = [];
    for (var i = 0; i < accepted.length; i++) {
      var file = accepted[i];
      setStage('解析音频', 2 + Math.round((i / accepted.length) * 6), '正在解析：' + file.name);
      try {
        var ab = await file.arrayBuffer();
        var buf = await decodeAudio(ab);
        clips.push({
          id: 'c' + Date.now() + '_' + i + '_' + Math.random().toString(36).slice(2, 7),
          file: file,
          name: file.name,
          ext: fileExt(file.name) || 'bin',
          buffer: buf,
          duration: buf.duration,
          peaks: computePeaks(buf),
          start: 0
        });
      } catch (e) {
        failed.push(file.name);
      }
    }
    hide(el.progressPanel);
    if (!clips.length) {
      showError('音频解码失败：' + (failed.join('、') || '未知文件') + '。可能是浏览器不支持的编码（例如部分 APE/DSD 或损坏文件）。');
      return;
    }
    if (failed.length) {
      showError('以下文件解码失败已跳过：' + failed.join('、'));
    }
    show(el.filePanel);
    relayoutClips();
    prepareCanvas();
    drawWave();
    renderClipList();
    updateSelectionInfo();
    updateNaming();
    clearResultIfStale();
    if (isFileProtocol) {
      setCoreStatus('当前以 file:// 打开：波形与试听可用，但处理内核需要 Web Worker 会被浏览器拦截，请按顶部提示用本地服务器打开后再处理。');
    }
  }

  /* ================= 选项绑定 ================= */
  function updateNaming() {
    if (!el.namingSample) return;
    el.namingSample.textContent = buildOutputName();
  }
  function sanitizeBase(name) {
    var base = String(name || 'audio').replace(/\.[^.]+$/, '');
    base = base.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
    if (!base) base = 'audio';
    if (base.length > 48) base = base.slice(0, 48);
    return base;
  }
  function buildOutputName() {
    if (!clips.length) return 'audio-clip.mp3';
    var base = sanitizeBase(clips[0].name);
    var suffix = clips.length > 1 ? '-merged' : '-clip';
    if (hasSelection()) suffix += '-trim';
    return base + suffix + '.' + opts.fmt;
  }
  function updateDenoiseHint() {
    if (el.denoiseHint) el.denoiseHint.textContent = DENOISE[opts.level].hint;
  }
  /* ------------------ 滑块轨道紫色填充（逐帧跟随圆点） ------------------ */

  /* 圆点（thumb）直径与半径：与 style.css 中 .range-input 的 thumb 尺寸保持一致 */
  var THUMB_D = 20;
  var THUMB_R = THUMB_D / 2;

  /* 归一化取值：0 → 起点，1 → 终点；与 step 无关，直接用当前 value */
  function rangeRatio(node) {
    var min = parseFloat(node.min);
    var max = parseFloat(node.max);
    if (!isFinite(min)) min = 0;
    if (!isFinite(max)) max = 100;
    var v = parseFloat(node.value);
    if (!isFinite(v)) v = min;
    var t = max > min ? (v - min) / (max - min) : 0;
    return Math.min(1, Math.max(0, t));
  }

  /* 把填充边界画在圆点圆心上：圆点中心行程区间是 [R, W-R]，故填充宽度 = R + (W - 2R) * t。
     用 calc 表达，避免依赖元素当时是否可见（隐藏面板宽度为 0 时依然正确）。 */
  function paintRange(node) {
    if (!node || !node.style) return;
    var t = rangeRatio(node);
    var str = t.toFixed(5);
    node.style.setProperty('--range-t', str);
    node.style.setProperty(
      '--range-pct',
      'calc(' + THUMB_R + 'px + (100% - ' + THUMB_D + 'px) * ' + str + ')'
    );
  }

  function pageRanges() {
    var list = [el.silenceThresh, el.silenceDur, el.tempoInput, el.fadeInInput, el.fadeOutInput];
    var found = document.querySelectorAll('.range-input');
    for (var i = 0; i < found.length; i += 1) {
      if (list.indexOf(found[i]) === -1) list.push(found[i]);
    }
    return list.filter(Boolean);
  }

  function paintAllRanges() {
    pageRanges().forEach(paintRange);
  }

  /* 拖动期间用 rAF 逐帧重画，保证任何浏览器/输入设备下都不等到松手才跳变 */
  var rangeTicker = 0;
  var rangeTickerNode = null;

  function rangeTick() {
    rangeTicker = 0;
    if (!rangeTickerNode) return;
    paintRange(rangeTickerNode);
    rangeTicker = requestAnimationFrame(rangeTick);
  }

  function startRangeTicker(node) {
    rangeTickerNode = node;
    if (rangeTicker) cancelAnimationFrame(rangeTicker);
    rangeTicker = requestAnimationFrame(rangeTick);
  }

  function stopRangeTicker() {
    if (rangeTicker) cancelAnimationFrame(rangeTicker);
    rangeTicker = 0;
    rangeTickerNode = null;
  }

  function bindRangePaint() {
    pageRanges().forEach(function (node) {
      /* 拖动（input 连续触发）、键盘方向键微调、点击轨道跳转、程序化 change 统一走这里 */
      node.addEventListener('input', function () { paintRange(node); });
      node.addEventListener('change', function () { paintRange(node); });
      node.addEventListener('pointerdown', function () { paintRange(node); startRangeTicker(node); });
      node.addEventListener('keydown', function () {
        paintRange(node);
        requestAnimationFrame(function () { paintRange(node); });
      });
      node.addEventListener('blur', stopRangeTicker);
    });
    window.addEventListener('pointerup', stopRangeTicker);
    window.addEventListener('pointercancel', stopRangeTicker);
    window.addEventListener('resize', paintAllRanges);
    paintAllRanges();
  }

  function bindOptions() {
    [el.silenceThresh, el.silenceDur, el.tempoInput, el.fadeInInput, el.fadeOutInput].forEach(function (node) {
      if (!node) return;
      node.addEventListener('change', function () { node.dispatchEvent(new Event('input')); });
    });
    if (el.silenceToggle) {
      el.silenceToggle.addEventListener('change', function () {
        opts.silence = el.silenceToggle.checked;
        if (opts.silence) show(el.silenceParams); else hide(el.silenceParams);
        clearResultIfStale();
      });
    }
    if (el.silenceThresh) {
      el.silenceThresh.addEventListener('input', function () {
        opts.thresh = parseInt(el.silenceThresh.value, 10) || -40;
        if (el.threshLabel) el.threshLabel.textContent = opts.thresh + ' dB';
        clearResultIfStale();
      });
    }
    if (el.silenceDur) {
      el.silenceDur.addEventListener('input', function () {
        opts.silenceDur = parseFloat(el.silenceDur.value) || 0.5;
        if (el.silenceDurLabel) el.silenceDurLabel.textContent = opts.silenceDur.toFixed(1) + ' s';
        clearResultIfStale();
      });
    }
    if (el.denoiseToggle) {
      el.denoiseToggle.addEventListener('change', function () {
        opts.denoise = el.denoiseToggle.checked;
        if (opts.denoise) show(el.denoiseParams); else hide(el.denoiseParams);
        clearResultIfStale();
      });
    }
    if (el.denoiseGroup) {
      el.denoiseGroup.querySelectorAll('.seg-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          el.denoiseGroup.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.remove('active'); });
          btn.classList.add('active');
          opts.level = btn.getAttribute('data-level') || 'medium';
          updateDenoiseHint();
          clearResultIfStale();
        });
      });
    }
    if (el.tempoInput) {
      el.tempoInput.addEventListener('input', function () {
        opts.tempo = parseFloat(el.tempoInput.value) || 1;
        syncTempoUI();
        requestWave();
        clearResultIfStale();
      });
    }
    if (el.tempoPresets) {
      var tempoBtns = el.tempoPresets.querySelectorAll('.seg-btn');
      for (var ti = 0; ti < tempoBtns.length; ti += 1) {
        tempoBtns[ti].addEventListener('click', function () {
          var v = parseFloat(this.getAttribute('data-tempo'));
          if (!isFinite(v) || v <= 0) return;
          opts.tempo = v;
          if (el.tempoInput) {
            el.tempoInput.value = String(v);
            /* 复用 input 事件链路：刷新填充、波形标注与结果失效判断 */
            el.tempoInput.dispatchEvent(new Event('input', { bubbles: true }));
          } else {
            syncTempoUI();
            requestWave();
            clearResultIfStale();
          }
        });
      }
    }
    if (el.fadeInInput) {
      el.fadeInInput.addEventListener('input', function () {
        opts.fadeIn = parseFloat(el.fadeInInput.value) || 0;
        if (el.fadeInLabel) el.fadeInLabel.textContent = opts.fadeIn.toFixed(1) + ' s';
        requestWave();
        clearResultIfStale();
      });
    }
    if (el.fadeOutInput) {
      el.fadeOutInput.addEventListener('input', function () {
        opts.fadeOut = parseFloat(el.fadeOutInput.value) || 0;
        if (el.fadeOutLabel) el.fadeOutLabel.textContent = opts.fadeOut.toFixed(1) + ' s';
        requestWave();
        clearResultIfStale();
      });
    }
    if (el.fmtGroup) {
      el.fmtGroup.querySelectorAll('.seg-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          el.fmtGroup.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.remove('active'); });
          btn.classList.add('active');
          opts.fmt = btn.getAttribute('data-fmt') || 'mp3';
          if (opts.fmt === 'wav') hide(el.brWrap); else show(el.brWrap);
          updateNaming();
          clearResultIfStale();
        });
      });
    }
    if (el.brGroup) {
      el.brGroup.querySelectorAll('.seg-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          el.brGroup.querySelectorAll('.seg-btn').forEach(function (b) { b.classList.remove('active'); });
          btn.classList.add('active');
          opts.br = btn.getAttribute('data-br') || '192';
          clearResultIfStale();
        });
      });
    }
    if (el.selAllBtn) {
      el.selAllBtn.addEventListener('click', function () {
        if (!totalDuration) return;
        setSelection(0, totalDuration);
      });
    }
    if (el.selClearBtn) {
      el.selClearBtn.addEventListener('click', function () { setSelection(null, null); });
    }
    if (el.playBtn) el.playBtn.addEventListener('click', togglePlay);
    bindSeekTrack();
    if (el.playSelBtn) el.playSelBtn.addEventListener('click', playSelection);
    if (el.stopPlayBtn) el.stopPlayBtn.addEventListener('click', stopPlayback);

    [['selStartInput', 'start'], ['selEndInput', 'end']].forEach(function (pair) {
      var input = el[pair[0]];
      if (!input) return;
      var handler = function () {
        if (syncingInputs) return;
        var a = parseTime(el.selStartInput ? el.selStartInput.value : '');
        var b = parseTime(el.selEndInput ? el.selEndInput.value : '');
        if (a === null && b === null) {
          setSelection(null, null);
          return;
        }
        var s = a === null ? 0 : a;
        var e = b === null ? totalDuration : b;
        if (s < 0 || e < 0 || s >= totalDuration || e > totalDuration + 0.05) {
          showError('裁剪区间需在 0 ~ ' + fmtTime(totalDuration) + ' 之间。');
          syncSelectionInputs();
          return;
        }
        clearError();
        setSelection(s, e);
      };
      input.addEventListener('change', handler);
      input.addEventListener('blur', handler);
    });
  }

  /* ================= 拖拽 / 点击选文件 ================= */
  function bindDropZone() {
    var dz = el.dropZone;
    if (!dz) return;
    dz.addEventListener('click', function (ev) {
      if (ev.target === el.pickBtn || (el.pickBtn && el.pickBtn.contains(ev.target))) return;
      if (el.fileInput) el.fileInput.click();
    });
    if (el.pickBtn) {
      el.pickBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (el.fileInput) el.fileInput.click();
      });
    }
    dz.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        if (el.fileInput) el.fileInput.click();
      }
    });
    if (el.fileInput) {
      el.fileInput.addEventListener('change', function () {
        if (el.fileInput.files && el.fileInput.files.length) addFiles(el.fileInput.files);
      });
    }
    ['dragenter', 'dragover'].forEach(function (evt) {
      dz.addEventListener(evt, function (ev) {
        ev.preventDefault();
        dz.classList.add('dragover');
      });
    });
    ['dragleave', 'dragend'].forEach(function (evt) {
      dz.addEventListener(evt, function (ev) {
        ev.preventDefault();
        dz.classList.remove('dragover');
      });
    });
    dz.addEventListener('drop', function (ev) {
      ev.preventDefault();
      dz.classList.remove('dragover');
      var dt = ev.dataTransfer;
      if (dt && dt.files && dt.files.length) addFiles(dt.files);
    });
    document.addEventListener('dragover', function (ev) { ev.preventDefault(); });
    document.addEventListener('drop', function (ev) { ev.preventDefault(); });
  }

  /* ================= ffmpeg 内核（与站点其他页共用同一份） ================= */
  var FFMPEG_VERSION = '0.12.10';
  var CORE_VERSION = '0.12.6';
  var FFMPEG_MODULE_URLS = [
    'https://registry.npmmirror.com/@ffmpeg/ffmpeg/' + FFMPEG_VERSION + '/files/dist/esm/index.js',
    'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@' + FFMPEG_VERSION + '/dist/esm/index.js',
    'https://fastly.jsdelivr.net/npm/@ffmpeg/ffmpeg@' + FFMPEG_VERSION + '/dist/esm/index.js',
    'https://unpkg.com/@ffmpeg/ffmpeg@' + FFMPEG_VERSION + '/dist/esm/index.js'
  ];
  var CORE_BASE_URLS = [
    'https://registry.npmmirror.com/@ffmpeg/core/' + CORE_VERSION + '/files/dist/esm',
    'https://cdn.jsdelivr.net/npm/@ffmpeg/core@' + CORE_VERSION + '/dist/esm',
    'https://fastly.jsdelivr.net/npm/@ffmpeg/core@' + CORE_VERSION + '/dist/esm',
    'https://unpkg.com/@ffmpeg/core@' + CORE_VERSION + '/dist/esm'
  ];
  var CACHE_NAME = 'ammang-ffmpeg-core-v1';
  var LOAD_TIMEOUT_MS = 90000;

  var ffmpegInstance = null;
  var ffmpegLoading = null;
  var ffmpegLogs = [];
  var currentPhase = null;

  function timeoutPromise(ms, msg) {
    return new Promise(function (_, reject) {
      setTimeout(function () { reject(new Error(msg)); }, ms);
    });
  }
  async function cacheLookup(url) {
    if (!('caches' in window)) return null;
    try {
      var cache = await caches.open(CACHE_NAME);
      var res = await cache.match(url);
      if (!res) return null;
      return await res.arrayBuffer();
    } catch (e) {
      return null;
    }
  }
  async function cacheStore(url, buffer) {
    if (!('caches' in window)) return;
    try {
      var cache = await caches.open(CACHE_NAME);
      await cache.put(url, new Response(buffer.slice(0), { headers: { 'Content-Type': 'application/octet-stream' } }));
    } catch (e) {}
  }
  async function blobURLFor(url, mime) {
    var buf = await cacheLookup(url);
    if (!buf) {
      var res = await fetch(url);
      if (!res.ok) throw new Error('内核文件下载失败（HTTP ' + res.status + '）：' + url);
      buf = await res.arrayBuffer();
      await cacheStore(url, buf);
    }
    return URL.createObjectURL(new Blob([buf], { type: mime || 'application/octet-stream' }));
  }
  async function makeClassWorkerURL(moduleURL) {
    var workerURL = moduleURL.slice(0, moduleURL.lastIndexOf('/') + 1) + 'worker.js';
    var blobURL = await blobURLFor(workerURL, 'text/javascript');
    var source = await (await fetch(blobURL)).text();
    var rewritten = source.replace(
      /(\bfrom\s*|\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"]+)\2/g,
      function (m, prefix, quote, spec) {
        return prefix + quote + new URL(spec, workerURL).href + quote;
      }
    );
    return URL.createObjectURL(new Blob([rewritten], { type: 'text/javascript' }));
  }
  function tailLogs(n) {
    var arr = ffmpegLogs.filter(function (l) { return l && l.trim(); });
    return arr.slice(-(n || 6)).join(' / ');
  }
  function onFFmpegProgress(ev) {
    if (!currentPhase || !ev || typeof ev.progress !== 'number') return;
    var p = clamp(ev.progress, 0, 1);
    if (p > 0 && p < 1) {
      setStage(currentPhase.label, currentPhase.base + currentPhase.span * p, currentPhase.detail);
    }
  }
  function ensureFFmpeg() {
    if (ffmpegInstance) return Promise.resolve(ffmpegInstance);
    if (ffmpegLoading) return ffmpegLoading;
    var task = (async function () {
      setStage('加载内核模块', 4, '正在载入 ffmpeg 模块…');
      var mod = null, moduleURL = null, errs = [];
      for (var i = 0; i < FFMPEG_MODULE_URLS.length; i++) {
        try {
          mod = await import(FFMPEG_MODULE_URLS[i]);
          moduleURL = FFMPEG_MODULE_URLS[i];
          break;
        } catch (e) {
          errs.push(FFMPEG_MODULE_URLS[i] + ' :: ' + (e && e.message));
        }
      }
      if (!mod) throw new Error('无法加载 ffmpeg 模块：' + errs.join(' | '));
      var workerBlobURL = await makeClassWorkerURL(moduleURL);
      var coreErrs = [];
      for (var k = 0; k < CORE_BASE_URLS.length; k++) {
        var base = CORE_BASE_URLS[k];
        try {
          setStage('下载内核', 6, '正在下载转换内核（首次约 30 MB，下载后走浏览器缓存）…');
          var coreURL = await blobURLFor(base + '/ffmpeg-core.js', 'text/javascript');
          var wasmURL = await blobURLFor(base + '/ffmpeg-core.wasm', 'application/wasm');
          setStage('启动内核', 12, '正在启动转换内核…');
          var inst = new mod.FFmpeg();
          inst.on('log', function (ev) {
            var msg = ev && ev.message ? ev.message : '';
            if (msg) {
              ffmpegLogs.push(msg);
              if (ffmpegLogs.length > 400) ffmpegLogs.shift();
            }
          });
          inst.on('progress', onFFmpegProgress);
          await Promise.race([
            inst.load({ coreURL: coreURL, wasmURL: wasmURL, classWorkerURL: workerBlobURL }),
            timeoutPromise(LOAD_TIMEOUT_MS, '转换内核启动超时（90 秒），可能是网络或浏览器限制')
          ]);
          ffmpegInstance = inst;
          return inst;
        } catch (e) {
          coreErrs.push(base + ' :: ' + (e && e.message));
        }
      }
      throw new Error('内核加载失败：' + coreErrs.join(' | '));
    })();
    ffmpegLoading = task;
    task.catch(function () { if (ffmpegLoading === task) ffmpegLoading = null; });
    return task;
  }
  async function ffExec(args, label, base, span, detail) {
    var ff = await ensureFFmpeg();
    ffmpegLogs.length = 0;
    currentPhase = { label: label, base: base, span: span, detail: detail || '' };
    setStage(label, base, detail || '');
    var code = 0;
    try {
      code = await ff.exec(args);
    } finally {
      currentPhase = null;
    }
    if (code !== 0) {
      throw new Error('ffmpeg 处理失败（退出码 ' + code + '）：' + tailLogs(4));
    }
    return code;
  }

  /* ================= WAV 时长解析 ================= */
  function wavDuration(bytes) {
    try {
      var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (dv.getUint32(0, false) !== 0x52494646) return 0;
      var off = 12, byteRate = 0, dataSize = 0;
      while (off + 8 <= dv.byteLength) {
        var id = dv.getUint32(off, false);
        var size = dv.getUint32(off + 4, true);
        if (id === 0x666d7420) byteRate = dv.getUint32(off + 16, true);
        else if (id === 0x64617461) { dataSize = size; break; }
        off += 8 + size + (size % 2);
      }
      if (!byteRate) return 0;
      return dataSize / byteRate;
    } catch (e) {
      return 0;
    }
  }

  /* ================= 处理主流程 ================= */
  function buildFilterComplex() {
    var parts = [];
    for (var i = 0; i < clips.length; i++) {
      parts.push('[' + i + ':a]aformat=sample_rates=44100:channel_layouts=stereo,asetpts=PTS-STARTPTS[p' + i + ']');
    }
    var cur = 'p0';
    if (clips.length > 1) {
      var labels = '';
      for (var j = 0; j < clips.length; j++) labels += '[p' + j + ']';
      parts.push(labels + 'concat=n=' + clips.length + ':v=0:a=1[cat]');
      cur = 'cat';
    }
    var chain = [];
    if (hasSelection()) {
      chain.push('atrim=start=' + selection.start.toFixed(3) + ':end=' + selection.end.toFixed(3));
      chain.push('asetpts=PTS-STARTPTS');
    }
    if (opts.silence) {
      var t = opts.thresh.toFixed(0);
      chain.push('silenceremove=start_periods=1:start_threshold=' + t + 'dB:stop_periods=-1:stop_duration=' +
        opts.silenceDur.toFixed(2) + ':stop_threshold=' + t + 'dB');
    }
    if (opts.denoise) {
      var d = DENOISE[opts.level] || DENOISE.medium;
      chain.push('afftdn=nr=' + d.nr + ':nf=' + d.nf);
    }
    var atempoChain = buildAtempoChain(opts.tempo);
    for (var ai = 0; ai < atempoChain.length; ai += 1) chain.push(atempoChain[ai]);
    if (!chain.length) chain.push('anull');
    parts.push('[' + cur + ']' + chain.join(',') + '[out]');
    return parts.join(';');
  }

  function clearResultIfStale() {
    if (el.resultPanel && !el.resultPanel.classList.contains('hidden') && busy) return;
    // 参数变了之后旧结果不再可信，收起结果面板
    if (el.resultPanel && !el.resultPanel.classList.contains('hidden')) {
      hide(el.resultPanel);
      if (result.url) URL.revokeObjectURL(result.url);
      result = { url: '', name: '', duration: 0, size: 0 };
      if (el.resultAudio) el.resultAudio.removeAttribute('src');
    }
  }

  async function startProcess() {
    if (busy) return;
    clearError();
    if (!clips.length) {
      showError('请先选择至少一段音频。');
      return;
    }
    if (isFileProtocol) {
      showError('当前以 file:// 打开，处理内核依赖 Web Worker 会被浏览器拦截。请在项目目录执行 python3 -m http.server 8000，再用 http://127.0.0.1:8000/audio-editor.html 打开本页。');
      return;
    }
    busy = true;
    el.startBtn.disabled = true;
    var t0 = Date.now();
    var ff = null;
    try {
      setStage('准备中', 1, '正在初始化…');
      ff = await ensureFFmpeg();
      setCoreStatus('内核已就绪（本页复用同一份内核，多次处理无需重复下载）。');

      setStage('写入音频', 16, '正在把音频载入处理内核…');
      for (var i = 0; i < clips.length; i++) {
        var c = clips[i];
        var fsName = 'in' + i + '.' + c.ext;
        c.fsName = fsName;
        var ab = await c.file.arrayBuffer();
        await ff.writeFile(fsName, new Uint8Array(ab));
        setStage('写入音频', 16 + Math.round(((i + 1) / clips.length) * 4), '正在载入：' + c.name);
      }

      var inputs = [];
      clips.forEach(function (item) { inputs.push('-i', item.fsName); });
      var graph = buildFilterComplex();
      var argsA = ['-hide_banner', '-y'].concat(inputs).concat([
        '-filter_complex', graph,
        '-map', '[out]',
        '-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2',
        'stage.wav'
      ]);
      await ffExec(argsA, '处理音频', 20, 45, '正在裁剪 / 合并 / 降噪 / 变速…');

      var stageBytes = await ff.readFile('stage.wav');
      var stageDur = wavDuration(stageBytes);
      if (!stageDur) stageDur = Math.max(0.1, (stageBytes.length - 44) / (44100 * 4));

      var needFade = opts.fadeIn > 0 || opts.fadeOut > 0;
      var outBytes = null;
      var outExt = opts.fmt;

      if (needFade || outExt === 'mp3') {
        var filters = [];
        if (opts.fadeIn > 0) {
          var fi = Math.min(opts.fadeIn, stageDur * 0.9);
          filters.push('afade=t=in:st=0:d=' + fi.toFixed(2));
        }
        if (opts.fadeOut > 0) {
          var fo = Math.min(opts.fadeOut, stageDur * 0.9);
          filters.push('afade=t=out:st=' + Math.max(0, stageDur - fo).toFixed(3) + ':d=' + fo.toFixed(2));
        }
        var argsB = ['-hide_banner', '-y', '-i', 'stage.wav'];
        if (filters.length) argsB = argsB.concat(['-af', filters.join(',')]);
        if (outExt === 'mp3') {
          argsB = argsB.concat(['-c:a', 'libmp3lame', '-b:a', opts.br + 'k']);
        } else {
          argsB = argsB.concat(['-c:a', 'pcm_s16le', '-ar', '44100']);
        }
        argsB.push('out.' + outExt);
        await ffExec(argsB, '编码输出', 68, 24, filters.length ? '正在应用淡入淡出并编码…' : '正在编码输出文件…');
        outBytes = await ff.readFile('out.' + outExt);
      } else {
        setStage('编码输出', 88, '正在整理输出文件…');
        outBytes = stageBytes;
      }

      setStage('生成结果', 95, '正在生成可试听文件…');
      var mime = outExt === 'mp3' ? 'audio/mpeg' : 'audio/wav';
      var u8 = outBytes instanceof Uint8Array ? outBytes : new Uint8Array(outBytes);
      var blob = new Blob([u8], { type: mime });
      if (result.url) URL.revokeObjectURL(result.url);
      result.url = URL.createObjectURL(blob);
      result.size = blob.size;
      result.duration = stageDur;
      result.name = buildOutputName();

      // 清理处理内核中的临时文件，输入文件保留以便重复处理
      ['stage.wav', 'out.mp3', 'out.wav'].forEach(function (n) {
        try { ff.deleteFile(n); } catch (e) {}
      });

      var cost = ((Date.now() - t0) / 1000).toFixed(1);
      if (el.srcDur) el.srcDur.textContent = fmtTime(totalDuration);
      if (el.outDur) el.outDur.textContent = fmtTime(result.duration);
      if (el.outSize) el.outSize.textContent = fmtSize(result.size);
      if (el.costTime) el.costTime.textContent = cost + ' s';
      if (el.resultTitle) el.resultTitle.textContent = '处理完成';
      if (el.resultCount) {
        var bits = [];
        if (clips.length > 1) bits.push('合并 ' + clips.length + ' 段');
        if (hasSelection()) bits.push('裁剪 ' + (selection.end - selection.start).toFixed(1) + ' s');
        if (opts.silence) {
          var preTrim = hasSelection() ? (selection.end - selection.start) : totalDuration;
          var cutSec = preTrim - stageDur * tempoNow();
          bits.push('静音剪除' + (cutSec > 0.05 ? ' −' + cutSec.toFixed(1) + ' s' : '（未检出可剪除静音，可调高阈值重试）'));
        }
        if (opts.denoise) {
          var LV = { light: '轻度', medium: '中度', strong: '强力' };
          bits.push('降噪 ' + (LV[opts.level] || '中度'));
        }
        var tpDone = tempoNow();
        if (Math.abs(tpDone - 1) > 0.0005) {
          bits.push('变速 ' + tpDone.toFixed(2) + '× → 输出 ' + result.duration.toFixed(2) + ' s');
        }
        if (opts.fadeIn > 0) bits.push('淡入 ' + opts.fadeIn.toFixed(1) + ' s');
        if (opts.fadeOut > 0) bits.push('淡出 ' + opts.fadeOut.toFixed(1) + ' s');
        el.resultCount.textContent = (bits.length ? bits.join(' · ') : '未做额外处理') + ' · ' + result.name;
      }
      if (el.resultAudio) {
        el.resultAudio.src = result.url;
        el.resultAudio.load();
      }
      if (el.downloadBtn) {
        el.downloadBtn.href = result.url;
        el.downloadBtn.setAttribute('download', result.name);
      }
      setStage('完成', 100, '已生成可试听文件');
      show(el.resultPanel);
      setTimeout(function () { hide(el.progressPanel); }, 600);
      el.resultPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (e) {
      hide(el.progressPanel);
      setStage('失败', 0, '处理失败');
      var msg = (e && e.message) ? e.message : String(e);
      if (/fetch|Failed to fetch|NetworkError/i.test(msg)) {
        msg += '（内核文件下载失败，请检查网络后重试）';
      }
      showError(msg);
    } finally {
      busy = false;
      if (el.startBtn) el.startBtn.disabled = false;
    }
  }

  /* ================= 协议提示 ================= */
  function bindProtocolTip() {
    if (!el.protocolTip) return;
    if (!isFileProtocol) {
      hide(el.protocolTip);
      return;
    }
    try {
      if (sessionStorage.getItem('audioEditorTipClosed') === '1') {
        hide(el.protocolTip);
        return;
      }
    } catch (e) {}
    show(el.protocolTip);
    if (el.protocolTipClose) {
      el.protocolTipClose.addEventListener('click', function () {
        hide(el.protocolTip);
        try { sessionStorage.setItem('audioEditorTipClosed', '1'); } catch (e) {}
      });
    }
  }

  /* ================= 初始化 ================= */
  function init() {
    grabEls();
    bindProtocolTip();
    bindDropZone();
    bindCanvas();
    bindOptions();
    bindRangePaint();
    syncTempoUI();
    updateDenoiseHint();
    updateSelectionInfo();
    updateNaming();

    if (el.startBtn) el.startBtn.addEventListener('click', startProcess);
    if (el.againBtn) {
      el.againBtn.addEventListener('click', function () {
        resetAll();
        if (el.fileInput) el.fileInput.click();
      });
    }

    if (isFileProtocol) {
      setCoreStatus('当前以 file:// 打开：波形与试听可用，处理内核需要 Web Worker 会被浏览器拦截，请用本地服务器打开（见页面顶部提示）。');
    }

    window.addEventListener('beforeunload', function () {
      if (result.url) URL.revokeObjectURL(result.url);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
