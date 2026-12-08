/* =========================================================
 * 图片转 SVG · 纯浏览器本地矢量化（svg-trace.js）
 * ---------------------------------------------------------
 * 引擎：imagetracerjs 1.2.6（UMD，浏览器全局 ImageTracer）
 *   主源   https://cdn.jsdelivr.net/npm/imagetracerjs@1.2.6/imagetracer_v1.2.6.min.js
 *   备源   https://unpkg.com/imagetracerjs@1.2.6/imagetracer_v1.2.6.js（npm 包内只有非压缩版，无 .min）
 *   兜底   assets/vendor/imagetracer_v1.2.6.min.js（本地同版本副本）
 * 隐私：图片只在本地 canvas 中解码，不上传、不请求任何服务器；
 *       引擎脚本本身是从 CDN 下载的静态 JS，与图片内容无关。
 * 埋点：与 assets/convert.js 一致 —— body[data-pair] 作为工具标识，
 *       page='convert'，起手 jobStart，成功/取消/失败三处 jobEnd。
 * ========================================================= */
(function () {
  'use strict';

  var TRACER_VERSION = '1.2.6';
  var LIB_URLS = [
    'https://cdn.jsdelivr.net/npm/imagetracerjs@' + TRACER_VERSION + '/imagetracer_v1.2.6.min.js',
    'https://unpkg.com/imagetracerjs@' + TRACER_VERSION + '/imagetracer_v1.2.6.js',
    'assets/vendor/imagetracer_v1.2.6.min.js',
  ];
  var LOAD_TIMEOUT_MS = 15000;
  var MAX_FILE_BYTES = 60 * 1024 * 1024;   // 单文件上限 60MB
  // 描摹分辨率上限：默认按原图尺寸描摹，只有超过上限才等比缩小。
  // 早期版本固定缩到 1200px，导致小字、细线、尖角被抹平后出现明显变形，此处上调上限。
  var TRACE_MAX_SIDE = 3000;               // 参与矢量化的最长边（像素）
  var BIG_PIXELS = 12 * 1024 * 1024;       // 超过约 1200 万像素给出提示
  var ACCEPT_EXT = ['png', 'jpg', 'jpeg'];

  var TOOL = document.body.getAttribute('data-pair') || 'image-to-svg';

  var el = {};
  var state = {
    file: null,
    srcUrl: '',
    width: 0,
    height: 0,
    hasAlpha: false,
    svg: '',
    svgUrl: '',
    svgName: 'output.svg',
    busy: false,
    cancel: false,
    tracer: null,
    tracerTried: false,
  };

  /* ------------------ 小工具 ------------------ */

  function $(id) {
    return document.getElementById(id);
  }

  function formatBytes(bytes, digits) {
    var n = Number(bytes) || 0;
    if (n <= 0) return '0 B';
    var units = ['B', 'KB', 'MB', 'GB'];
    var i = 0;
    while (n >= 1024 && i < units.length - 1) {
      n = n / 1024;
      i++;
    }
    var d = typeof digits === 'number' ? digits : i === 0 ? 0 : 1;
    return n.toFixed(d) + ' ' + units[i];
  }

  function splitName(name) {
    var s = String(name || '');
    var dot = s.lastIndexOf('.');
    if (dot <= 0) return { base: s || 'image', ext: '' };
    return { base: s.slice(0, dot), ext: s.slice(dot + 1).toLowerCase() };
  }

  function showError(msg) {
    if (!el.errorBox) return;
    el.errorBox.textContent = msg;
    el.errorBox.classList.remove('hidden');
  }

  function hideError() {
    if (!el.errorBox) return;
    el.errorBox.classList.add('hidden');
    el.errorBox.textContent = '';
  }

  function cancelError() {
    var err = new Error('已取消');
    err.cancelled = true;
    return err;
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms || 16);
    });
  }

  function nextFrame() {
    return new Promise(function (resolve) {
      if (window.requestAnimationFrame) {
        window.requestAnimationFrame(function () {
          setTimeout(resolve, 0);
        });
      } else {
        setTimeout(resolve, 16);
      }
    });
  }

  /* ------------------ 元素收集与初始化 ------------------ */

  function collectEl() {
    [
      'protocolTip', 'protocolTipClose',
      'dropzone', 'fileInput', 'filePanel', 'thumb', 'previewImg', 'thumbFallback',
      'fileName', 'metaSize', 'metaResolution', 'metaFormat', 'metaAlpha', 'clearBtn',
      'convertOptions', 'startBtn', 'startHint',
      'progressPanel', 'stageText', 'percentText', 'progressFill', 'progressDetail', 'logLine', 'cancelBtn',
      'comparePanel', 'origImg', 'svgImg', 'origNote', 'svgNote',
      'resultPanel', 'beforeSize', 'afterSize', 'savedRatio', 'pathCountText',
      'resultList', 'downloadBtn', 'againBtn', 'errorBox',
    ].forEach(function (id) {
      el[id] = $(id);
    });
  }

  function setBusy(busy) {
    state.busy = !!busy;
    if (el.startBtn) {
      el.startBtn.disabled = !!busy;
      el.startBtn.textContent = busy ? '处理中…' : '开始矢量化';
    }
    if (el.clearBtn) el.clearBtn.disabled = !!busy;
    if (el.fileInput) el.fileInput.disabled = !!busy;
    if (el.dropzone) {
      el.dropzone.style.pointerEvents = busy ? 'none' : '';
      el.dropzone.style.opacity = busy ? '0.6' : '';
    }
  }

  function showPanel(node) {
    if (node) node.classList.remove('hidden');
  }

  function hidePanel(node) {
    if (node) node.classList.add('hidden');
  }

  function setProgress(stage, percent, detail) {
    if (el.stageText) el.stageText.textContent = stage || '';
    if (el.percentText) el.percentText.textContent = (percent || 0) + '%';
    if (el.progressFill) el.progressFill.style.width = (percent || 0) + '%';
    if (el.progressDetail) el.progressDetail.textContent = detail || '';
  }

  /* ------------------ 参数区（沿用 .opt-grid / .opt-item 体系） ------------------ */

  function renderOptions() {
    var box = el.convertOptions;
    if (!box) return;
    box.innerHTML = '';

    var grid = document.createElement('div');
    grid.className = 'opt-grid';

    /* 颜色数 */
    var itemColors = document.createElement('div');
    itemColors.className = 'opt-item';
    var labColors = document.createElement('label');
    labColors.setAttribute('for', 'opt-colors');
    labColors.textContent = '颜色数';
    var inlineColors = document.createElement('div');
    inlineColors.className = 'opt-inline';
    var colors = document.createElement('input');
    colors.type = 'range';
    colors.id = 'opt-colors';
    colors.className = 'range-input opt-range';
    colors.min = '2';
    colors.max = '64';
    colors.step = '1';
    colors.value = '16';
    var colorsOut = document.createElement('span');
    colorsOut.className = 'opt-value';
    colorsOut.textContent = '16 色';
    colors.addEventListener('input', function () {
      colorsOut.textContent = colors.value + ' 色';
      syncRangeFill(colors);
    });
    inlineColors.appendChild(colors);
    inlineColors.appendChild(colorsOut);
    var colorsScale = document.createElement('div');
    colorsScale.className = 'range-scale';
    colorsScale.innerHTML = '<span>2 色（更像剪影）</span><span>64 色（更接近原图）</span>';
    itemColors.appendChild(labColors);
    itemColors.appendChild(inlineColors);
    itemColors.appendChild(colorsScale);

    /* 细节 / 路径简化 */
    var itemDetail = document.createElement('div');
    itemDetail.className = 'opt-item';
    var labDetail = document.createElement('label');
    labDetail.setAttribute('for', 'opt-detail');
    labDetail.textContent = '细节（路径简化）';
    var inlineDetail = document.createElement('div');
    inlineDetail.className = 'opt-inline';
    var detail = document.createElement('input');
    detail.type = 'range';
    detail.id = 'opt-detail';
    detail.className = 'range-input opt-range';
    detail.min = '1';
    detail.max = '10';
    detail.step = '1';
    detail.value = '10';
    var detailOut = document.createElement('span');
    detailOut.className = 'opt-value';
    detailOut.textContent = '10 级';
    detail.addEventListener('input', function () {
      detailOut.textContent = detail.value + ' 级';
      syncRangeFill(detail);
    });
    inlineDetail.appendChild(detail);
    inlineDetail.appendChild(detailOut);
    var detailScale = document.createElement('div');
    detailScale.className = 'range-scale';
    detailScale.innerHTML = '<span>1 级（更平滑、路径更少）</span><span>10 级（最贴近原图、字迹最保真）</span>';
    itemDetail.appendChild(labDetail);
    itemDetail.appendChild(inlineDetail);
    itemDetail.appendChild(detailScale);

    /* 透明背景 + 底色 */
    var itemAlpha = document.createElement('div');
    itemAlpha.className = 'opt-item';
    var labAlpha = document.createElement('span');
    labAlpha.className = 'opt-label';
    labAlpha.textContent = '背景';
    var check = document.createElement('label');
    check.className = 'opt-check';
    var keep = document.createElement('input');
    keep.type = 'checkbox';
    keep.id = 'opt-keep-alpha';
    keep.checked = true;
    var keepText = document.createElement('span');
    keepText.textContent = '保留透明背景（PNG 有效）';
    check.appendChild(keep);
    check.appendChild(keepText);

    var inlineBg = document.createElement('div');
    inlineBg.className = 'opt-inline';
    var bg = document.createElement('input');
    bg.type = 'color';
    bg.id = 'opt-bg';
    bg.className = 'opt-color';
    bg.value = '#ffffff';
    var bgNote = document.createElement('span');
    bgNote.className = 'hint';
    bgNote.style.margin = '0';
    bgNote.textContent = '不保留透明时，把透明区域铺成这个底色';
    inlineBg.appendChild(bg);
    inlineBg.appendChild(bgNote);

    keep.addEventListener('change', function () {
      bg.disabled = keep.checked;
      bg.style.opacity = keep.checked ? '0.45' : '';
      bgNote.textContent = keep.checked
        ? '已保留透明通道；勾掉后透明区域会铺成所选底色'
        : '不保留透明时，把透明区域铺成这个底色';
    });

    itemAlpha.appendChild(labAlpha);
    itemAlpha.appendChild(check);
    itemAlpha.appendChild(inlineBg);

    grid.appendChild(itemColors);
    grid.appendChild(itemDetail);
    grid.appendChild(itemAlpha);
    box.appendChild(grid);

    syncRangeFill(colors);
    syncRangeFill(detail);
  }

  // 与 style.css 中 .range-input 的 --range-pct 渐变进度保持一致
  function syncRangeFill(input) {
    if (!input) return;
    var min = Number(input.min);
    var max = Number(input.max);
    var val = Number(input.value);
    var pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    input.style.setProperty('--range-pct', pct.toFixed(2) + '%');
  }

  function readOptions() {
    var colors = $('opt-colors');
    var detail = $('opt-detail');
    var keep = $('opt-keep-alpha');
    var bg = $('opt-bg');
    return {
      colors: colors ? Number(colors.value) : 16,
      detail: detail ? Number(detail.value) : 10,
      keepAlpha: keep ? keep.checked : true,
      bg: bg && bg.value ? bg.value : '#ffffff',
    };
  }

  function buildTraceOptions(o) {
    var d = Math.min(10, Math.max(1, o.detail));
    // 保真优先：容差按指数收窄（细节 10 → 0.30，细节 6 → 0.84，细节 1 → 3.0）。
    // 早期版本容差最严为 0.5、且细节 6 时为 2.5，抗锯齿灰边被整片并入相邻色块，
    // 是文字笔画糊死、尖角削平的主要成因。
    var tolerance = 0.3 * Math.pow(1.2915, 10 - d);
    // 超大图（> 600 万像素）适当抬一点容差下限，避免路径数量爆炸导致页面卡死
    var px = o.pixels || 0;
    var floor = px > 6000000 ? 0.45 : 0.3;
    if (tolerance < floor) tolerance = floor;
    // 跳过碎块会直接丢掉细笔画与小数点，只有在细节很低时才允许少量跳过
    var pathomit = Math.round((10 - d) * 0.5);
    return {
      colorsampling: 1,                     // 确定性采样，避免每次转换结果漂移
      numberofcolors: Math.min(64, Math.max(2, o.colors)),
      colorquantcycles: o.colors <= 8 ? 4 : 3,
      mincolorratio: 0,
      ltres: tolerance,
      qtres: tolerance,
      pathomit: pathomit,
      rightangleenhance: d <= 3,            // 仅最低细节时做直角强化，高保真下关闭以免削角
      strokewidth: 0,
      roundcoords: 2,                       // 坐标保留 2 位小数，减少高分辨率下的轮廓抖动
      viewbox: false,
      desc: false,
      scale: 1,
      blurradius: 0,
      blurdelta: 20,
      linefilter: false,
      layering: 0,
    };
  }

  /* ------------------ 引擎加载（CDN 主源 → 备源 → 本地兜底） ------------------ */

  function loadScript(url) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var node = document.createElement('script');
      node.src = url;
      node.async = true;
      node.crossOrigin = 'anonymous';
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('脚本加载超时：' + url));
      }, LOAD_TIMEOUT_MS);
      node.onload = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (window.ImageTracer && typeof window.ImageTracer.imagedataToSVG === 'function') {
          resolve(window.ImageTracer);
        } else {
          reject(new Error('脚本已加载但未暴露 ImageTracer：' + url));
        }
      };
      node.onerror = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(new Error('脚本加载失败：' + url));
      };
      document.head.appendChild(node);
    });
  }

  function loadTracer() {
    if (state.tracer) return Promise.resolve(state.tracer);
    if (window.ImageTracer && typeof window.ImageTracer.imagedataToSVG === 'function') {
      state.tracer = window.ImageTracer;
      return Promise.resolve(state.tracer);
    }

    var index = 0;
    function attempt() {
      if (index >= LIB_URLS.length) {
        return Promise.reject(
          new Error('CDN 加载失败：无法从 jsDelivr / unpkg 取得 ImageTracer.js ' + TRACER_VERSION + '，本地备用文件也不可用')
        );
      }
      var url = LIB_URLS[index++];
      return loadScript(url).then(
        function (tr) {
          state.tracer = tr;
          return tr;
        },
        function () {
          return attempt();
        }
      );
    }
    return attempt();
  }

  /* ------------------ 文件选择与元信息 ------------------ */

  function handleFiles(list) {
    var arr = Array.prototype.slice.call(list || []);
    if (!arr.length) return;
    var file = arr[0];
    var ext = splitName(file.name).ext;

    if (ACCEPT_EXT.indexOf(ext) < 0) {
      showError(
        '文件类型不支持：本页只处理 PNG / JPG / JPEG 图片，你选择的是 .' + (ext || '未知') +
          '。请换成位图后再试（SVG 已经是矢量图，无需再矢量化）。'
      );
      return;
    }
    if (file.size === 0) {
      showError('这个文件是空的（0 字节），请换一个图片。');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      showError('文件大小 ' + formatBytes(file.size) + ' 超过单个任务上限 ' + formatBytes(MAX_FILE_BYTES) + '，请先压缩或缩小尺寸。');
      return;
    }

    hideError();
    resetOutputs();

    if (state.srcUrl) URL.revokeObjectURL(state.srcUrl);
    state.file = file;
    state.srcUrl = URL.createObjectURL(file);
    state.width = 0;
    state.height = 0;
    state.hasAlpha = false;

    if (el.fileName) el.fileName.textContent = file.name;
    if (el.metaSize) el.metaSize.textContent = formatBytes(file.size);
    if (el.metaFormat) el.metaFormat.textContent = ext.toUpperCase();
    if (el.metaResolution) el.metaResolution.textContent = '读取中…';
    if (el.metaAlpha) el.metaAlpha.textContent = '检测中…';

    if (el.previewImg) {
      el.previewImg.src = state.srcUrl;
      el.previewImg.alt = file.name;
    }
    if (el.thumb) el.thumb.classList.add('has-img');

    showPanel(el.filePanel);
    hidePanel(el.progressPanel);
    hidePanel(el.resultPanel);
    hidePanel(el.comparePanel);

    readImageInfo(file, ext);
  }

  function readImageInfo(file, ext) {
    var probe = new Image();
    probe.onload = function () {
      state.width = probe.naturalWidth || 0;
      state.height = probe.naturalHeight || 0;
      if (el.metaResolution) {
        el.metaResolution.textContent = state.width + ' × ' + state.height;
      }
      state.hasAlpha = detectAlpha(probe);
      if (el.metaAlpha) {
        el.metaAlpha.textContent = state.hasAlpha ? '有（可保留）' : '无（' + ext.toUpperCase() + ' 不含透明通道）';
      }
      if (state.width * state.height > BIG_PIXELS && el.startHint) {
        el.startHint.textContent =
          '这张图约 ' + Math.round((state.width * state.height) / 10000) / 100 +
          ' 百万像素，将按 ' + Math.min(TRACE_MAX_SIDE, Math.max(state.width, state.height)) +
          'px 最长边逐像素描摹（超过 ' + TRACE_MAX_SIDE + 'px 才等比缩小），耗时会明显变长，请耐心等待。';
      }
    };
    probe.onerror = function () {
      if (el.metaResolution) el.metaResolution.textContent = '无法读取';
      if (el.metaAlpha) el.metaAlpha.textContent = '—';
      showError('无法解码这张图片（可能已损坏或扩展名与实际格式不符），请换一张 PNG / JPG。');
    };
    probe.src = state.srcUrl;
  }

  // 用缩略画布检测是否存在透明像素
  function detectAlpha(img) {
    try {
      var w = Math.min(96, img.naturalWidth || 0);
      var h = Math.min(96, img.naturalHeight || 0);
      if (!w || !h) return false;
      var canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      var data = ctx.getImageData(0, 0, w, h).data;
      for (var i = 3; i < data.length; i += 4) {
        if (data[i] < 255) return true;
      }
      return false;
    } catch (e) {
      return false;
    }
  }

  /* ------------------ 主流程 ------------------ */

  function startTrace() {
    if (state.busy) return;
    if (!state.file) {
      showError('请先选择一张 PNG / JPG 图片。');
      return;
    }

    hideError();
    hidePanel(el.resultPanel);
    hidePanel(el.comparePanel);
    resetResultUrl();
    setBusy(true);
    state.cancel = false;

    var opt = readOptions();
    var trackCtx = window.MarvisAnalytics
      ? window.MarvisAnalytics.jobStart({ tool: TOOL, page: 'convert', files: [state.file], outExt: 'svg' })
      : null;

    showPanel(el.progressPanel);
    setProgress('准备中', 6, '正在加载矢量化引擎 ImageTracer.js ' + TRACER_VERSION + '…');
    if (el.logLine) el.logLine.textContent = '';

    var frame = null;

    loadTracer()
      .then(function (tracer) {
        if (state.cancel) throw cancelError();
        setProgress('加载引擎', 22, '正在把图片绘制到本地画布（不上传）…');
        return nextFrame().then(function () {
          return prepareImageData(opt);
        }).then(function (prepared) {
          frame = prepared;
          if (state.cancel) throw cancelError();
          return tracer;
        });
      })
      .then(function (tracer) {
        if (state.cancel) throw cancelError();
        setProgress(
          '量化颜色',
          48,
          '正在把像素归并为 ' + opt.colors + ' 种颜色（' + frame.w + '×' + frame.h + ' 参与矢量化）…'
        );
        if (el.logLine) {
          el.logLine.textContent =
            '参与矢量化区域：' + frame.w + ' × ' + frame.h +
            (frame.scaled
              ? '（原图 ' + state.width + ' × ' + state.height + ' 超过 ' + TRACE_MAX_SIDE + 'px 上限，已等比缩小）'
              : '（按原图 1:1 描摹）') +
            ' · 细节 ' + opt.detail + ' 级 · ' + (opt.keepAlpha && state.hasAlpha ? '保留透明背景' : '背景铺底 ' + opt.bg);
        }
        return sleep(60).then(function () {
          if (state.cancel) throw cancelError();
          setProgress('描摹轮廓', 70, '正在把色块描摹成 SVG 路径，图片越复杂越慢…');
          return nextFrame().then(function () {
            opt.pixels = frame.w * frame.h;
            var svg = tracer.imagedataToSVG(frame.data, buildTraceOptions(opt));
            return { svg: svg, frame: frame };
          });
        });
      })
      .then(function (res) {
        if (state.cancel) throw cancelError();
        if (!res.svg || res.svg.indexOf('<svg') < 0) {
          throw new Error('矢量化失败：输出为空，请降低颜色数或细节后重试。');
        }
        setProgress('生成文件', 92, '正在整理 SVG 尺寸与文件…');
        return sleep(30).then(function () {
          finish(res.svg, res.frame, opt, trackCtx);
        });
      })
      .catch(function (err) {
        var cancelled = !!(err && err.cancelled);
        hidePanel(el.progressPanel);
        setBusy(false);
        if (cancelled) {
          if (trackCtx) window.MarvisAnalytics.jobEnd(trackCtx, 'cancel');
          if (el.startHint) el.startHint.textContent = '已取消，图片没有离开本机。';
          return;
        }
        if (trackCtx) window.MarvisAnalytics.jobEnd(trackCtx, 'fail', err);
        showError(
          '矢量化失败：' + ((err && err.message) || '未知错误') +
            '。若提示 CDN 加载失败，多半是网络或浏览器拦截了脚本请求，可刷新重试或改用本地服务器打开本页。'
        );
      });
  }

  function prepareImageData(opt) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        try {
          var natW = img.naturalWidth || state.width;
          var natH = img.naturalHeight || state.height;
          if (!natW || !natH) {
            reject(new Error('图片尺寸无效'));
            return;
          }
          var scale = Math.min(1, TRACE_MAX_SIDE / Math.max(natW, natH));
          var w = Math.max(1, Math.round(natW * scale));
          var h = Math.max(1, Math.round(natH * scale));
          var canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          var ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.clearRect(0, 0, w, h);
          if (!opt.keepAlpha) {
            ctx.fillStyle = opt.bg || '#ffffff';
            ctx.fillRect(0, 0, w, h);
          }
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, w, h);
          var data = ctx.getImageData(0, 0, w, h);
          resolve({ data: data, w: w, h: h, scaled: scale < 1, natW: natW, natH: natH });
        } catch (e) {
          reject(new Error('图片解码失败或画布不可用（可能是跨域限制或内存不足）'));
        }
      };
      img.onerror = function () {
        reject(new Error('图片解码失败，请确认文件未损坏'));
      };
      img.src = state.srcUrl;
    });
  }

  // 修正 SVG 头部：把坐标体积（viewBox）与原图尺寸分开，保证浏览器按原图像素显示
  function normalizeSvg(svg, frame) {
    var start = svg.indexOf('<svg');
    if (start < 0) return svg;
    var end = svg.indexOf('>', start);
    if (end < 0) return svg;
    var openTag = svg.slice(start, end + 1);
    var body = openTag
      .replace(/^<svg/i, '')
      .replace(/>$/, '')
      .replace(/\s(width|height|viewBox|viewbox)="[^"]*"/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    var outW = frame.natW || frame.w;
    var outH = frame.natH || frame.h;
    var attrs = 'width="' + outW + '" height="' + outH + '" viewBox="0 0 ' + frame.w + ' ' + frame.h + '"';
    if (!/xmlns=/.test(body)) attrs = 'xmlns="http://www.w3.org/2000/svg" ' + attrs;
    var newTag = '<svg ' + (body ? body + ' ' : '') + attrs + '>';

    return svg.slice(0, start) + newTag + svg.slice(end + 1);
  }

  function countPaths(svg) {
    var m = svg.match(/<path/g);
    return m ? m.length : 0;
  }

  function finish(rawSvg, frame, opt, trackCtx) {
    var svg = normalizeSvg(rawSvg, frame);
    var blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    var base = splitName(state.file.name).base || 'image';

    state.svg = svg;
    state.svgName = base + '.svg';
    if (state.svgUrl) URL.revokeObjectURL(state.svgUrl);
    state.svgUrl = URL.createObjectURL(blob);

    var paths = countPaths(svg);

    if (el.beforeSize) el.beforeSize.textContent = formatBytes(state.file.size);
    if (el.afterSize) el.afterSize.textContent = formatBytes(blob.size);
    if (el.savedRatio) {
      var ratio = state.file.size > 0 ? blob.size / state.file.size : 0;
      el.savedRatio.textContent = ratio >= 1
        ? '+' + Math.round((ratio - 1) * 100) + '%'
        : '-' + Math.round((1 - ratio) * 100) + '%';
      el.savedRatio.classList.toggle('negative', ratio > 1);
    }
    if (el.pathCountText) el.pathCountText.textContent = paths + ' 条';

    if (el.resultList) {
      el.resultList.innerHTML = '';
      var row = document.createElement('div');
      row.className = 'result-item';
      var nameSpan = document.createElement('span');
      nameSpan.className = 'ri-name';
      nameSpan.textContent = state.svgName;
      var sizeSpan = document.createElement('span');
      sizeSpan.className = 'ri-size';
      sizeSpan.textContent = formatBytes(blob.size) + ' · ' + paths + ' 条路径 · ' +
        frame.w + '×' + frame.h + ' 矢量坐标';
      row.appendChild(nameSpan);
      row.appendChild(sizeSpan);
      el.resultList.appendChild(row);
    }

    if (el.downloadBtn) {
      el.downloadBtn.href = state.svgUrl;
      el.downloadBtn.setAttribute('download', state.svgName);
    }

    // 对比预览
    if (el.origImg) el.origImg.src = state.srcUrl;
    if (el.svgImg) el.svgImg.src = state.svgUrl;
    if (el.origNote) el.origNote.textContent = formatBytes(state.file.size) + ' · ' + state.width + '×' + state.height;
    if (el.svgNote) {
      el.svgNote.textContent = formatBytes(blob.size) + ' · ' + paths + ' 条路径';
    }

    setProgress('完成', 100, 'SVG 已生成在浏览器内存中。');
    hidePanel(el.progressPanel);
    showPanel(el.comparePanel);
    showPanel(el.resultPanel);
    setBusy(false);

    if (el.startHint) {
      el.startHint.textContent = opt.keepAlpha && state.hasAlpha
        ? '已保留透明通道；SVG 里的透明区域在对比预览中用棋盘格表示。'
        : '透明区域已铺成 ' + (opt.bg || '#ffffff') + '；想保留透明可勾选“保留透明背景”。';
    }

    if (trackCtx) window.MarvisAnalytics.jobEnd(trackCtx, 'success', null, { outBytes: blob.size });
  }

  function resetResultUrl() {
    if (state.svgUrl) {
      URL.revokeObjectURL(state.svgUrl);
      state.svgUrl = '';
    }
    state.svg = '';
  }

  function resetOutputs() {
    resetResultUrl();
    if (el.resultList) el.resultList.innerHTML = '';
    if (el.downloadBtn) el.downloadBtn.removeAttribute('href');
    if (el.origImg) el.origImg.removeAttribute('src');
    if (el.svgImg) el.svgImg.removeAttribute('src');
    if (el.beforeSize) el.beforeSize.textContent = '—';
    if (el.afterSize) el.afterSize.textContent = '—';
    if (el.savedRatio) {
      el.savedRatio.textContent = '—';
      el.savedRatio.classList.remove('negative');
    }
    if (el.pathCountText) el.pathCountText.textContent = '—';
    if (el.startHint) el.startHint.textContent = '矢量化全程在本机浏览器内完成，图片不会上传。';
    if (el.logLine) el.logLine.textContent = '';
  }

  function clearFile() {
    if (state.busy) return;
    if (state.srcUrl) {
      URL.revokeObjectURL(state.srcUrl);
      state.srcUrl = '';
    }
    resetOutputs();
    state.file = null;
    state.width = 0;
    state.height = 0;
    state.hasAlpha = false;
    if (el.fileInput) el.fileInput.value = '';
    if (el.previewImg) el.previewImg.removeAttribute('src');
    if (el.thumb) el.thumb.classList.remove('has-img');
    hidePanel(el.filePanel);
    hidePanel(el.progressPanel);
    hidePanel(el.resultPanel);
    hidePanel(el.comparePanel);
    hideError();
  }

  /* ------------------ 事件绑定 ------------------ */

  function bindEvents() {
    if (el.protocolTip && location.protocol === 'file:') {
      el.protocolTip.classList.remove('hidden');
    }
    if (el.protocolTipClose) {
      el.protocolTipClose.addEventListener('click', function () {
        el.protocolTip.classList.add('hidden');
      });
    }

    if (el.dropzone && el.fileInput) {
      el.dropzone.addEventListener('click', function () {
        if (state.busy) return;
        el.fileInput.click();
      });
      el.dropzone.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (state.busy) return;
          el.fileInput.click();
        }
      });
      ['dragenter', 'dragover'].forEach(function (type) {
        el.dropzone.addEventListener(type, function (e) {
          e.preventDefault();
          e.stopPropagation();
          if (state.busy) return;
          el.dropzone.classList.add('dragover');
        });
      });
      ['dragleave', 'drop'].forEach(function (type) {
        el.dropzone.addEventListener(type, function (e) {
          e.preventDefault();
          e.stopPropagation();
          el.dropzone.classList.remove('dragover');
        });
      });
      el.dropzone.addEventListener('drop', function (e) {
        if (state.busy) return;
        var dt = e.dataTransfer;
        if (dt && dt.files && dt.files.length) handleFiles(dt.files);
      });

      el.fileInput.addEventListener('change', function (e) {
        handleFiles(e.target.files);
      });
    }

    if (el.clearBtn) {
      el.clearBtn.addEventListener('click', clearFile);
    }
    if (el.startBtn) {
      el.startBtn.addEventListener('click', startTrace);
    }
    if (el.cancelBtn) {
      el.cancelBtn.addEventListener('click', function () {
        if (!state.busy) return;
        state.cancel = true;
        if (el.stageText) el.stageText.textContent = '正在取消';
        if (el.progressDetail) el.progressDetail.textContent = '已请求取消，等待当前步骤结束…';
      });
    }
    if (el.againBtn) {
      el.againBtn.addEventListener('click', function () {
        clearFile();
        if (el.dropzone) el.dropzone.focus();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    window.addEventListener('beforeunload', function (e) {
      if (!state.busy) return;
      e.preventDefault();
      e.returnValue = '';
      return '';
    });
  }

  function init() {
    collectEl();
    renderOptions();
    bindEvents();
    resetOutputs();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
