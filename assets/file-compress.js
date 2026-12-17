/* =========================================================
 * 文件压缩 · 纯前端本地处理（不依赖后端 / 不需要构建）
 * 引擎分工：
 *   - 图片（jpg / png / webp / bmp）：浏览器原生 Canvas 重绘 + 编码
 *   - 动图 GIF：gifuct-js 解码全部帧 + gifenc 重新编码（保留动画）
 *   - Office（docx / xlsx / pptx）：JSZip 解包 → 压缩 word|xl|ppt/media 下的图片 → 重新打包
 *   - PDF：pdf-lib（无损重存）/ pdfjs-dist + pdf-lib（图片化压缩）
 * 说明：本文件是普通脚本（非 module），顶层不得出现 import / export；
 *       ESM 依赖（pdfjs / gifenc / gifuct）通过动态 import() 加载。
 * ========================================================= */

(function () {
  'use strict';

  /* ------------------ 依赖地址（主用 jsDelivr，其余为镜像兜底） ------------------ */

  var JSZIP_URLS = [
    'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
    'https://fastly.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
    'https://unpkg.com/jszip@3.10.1/dist/jszip.min.js',
  ];

  var PDFLIB_URLS = [
    'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
    'https://fastly.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
    'https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js',
  ];

  var PDFJS_BASES = [
    'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.6.82',
    'https://fastly.jsdelivr.net/npm/pdfjs-dist@4.6.82',
    'https://unpkg.com/pdfjs-dist@4.6.82',
  ];

  var GIFENC_URLS = [
    'https://cdn.jsdelivr.net/npm/gifenc@1.0.3/dist/gifenc.esm.js',
    'https://fastly.jsdelivr.net/npm/gifenc@1.0.3/dist/gifenc.esm.js',
    'https://unpkg.com/gifenc@1.0.3/dist/gifenc.esm.js',
  ];

  var GIFUCT_URLS = [
    'https://cdn.jsdelivr.net/npm/gifuct-js@2.1.2/+esm',
    'https://fastly.jsdelivr.net/npm/gifuct-js@2.1.2/+esm',
    'https://esm.sh/gifuct-js@2.1.2',
  ];

  var MAX_FILE_BYTES = 512 * 1024 * 1024;
  var MAX_FILES = { image: 60, office: 20, pdf: 10 };
  var ACCEPT_EXT = {
    image: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'],
    office: ['docx', 'xlsx', 'pptx'],
    pdf: ['pdf'],
  };

  /* ------------------ 通用小工具 ------------------ */

  function $(id) {
    return document.getElementById(id);
  }

  function formatBytes(bytes) {
    if (!bytes && bytes !== 0) return '—';
    if (bytes === 0) return '0 B';
    var units = ['B', 'KB', 'MB', 'GB'];
    var i = 0;
    var value = bytes;
    while (value >= 1024 && i < units.length - 1) {
      value /= 1024;
      i++;
    }
    var digits = i === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
    return value.toFixed(digits) + ' ' + units[i];
  }

  function savedLabel(before, after) {
    if (!before) return { text: '—', cls: 'fc-keep' };
    if (after >= before) {
      var bigger = ((after - before) / before) * 100;
      return { text: '体积增加 ' + bigger.toFixed(1) + '%', cls: 'fc-bigger' };
    }
    var saved = ((before - after) / before) * 100;
    if (saved < 0.05) return { text: '基本持平', cls: 'fc-keep' };
    return { text: '节省 ' + saved.toFixed(1) + '%', cls: 'fc-saved' };
  }

  function splitName(name) {
    var dot = name.lastIndexOf('.');
    if (dot <= 0) return { base: name, ext: '' };
    return { base: name.slice(0, dot), ext: name.slice(dot) };
  }

  function fitSize(width, height, maxEdge) {
    var longest = Math.max(width, height);
    if (!maxEdge || longest <= maxEdge) {
      return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)), scale: 1 };
    }
    var scale = maxEdge / longest;
    return {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      scale: scale,
    };
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise(function (resolve, reject) {
      function done(blob) {
        if (blob) resolve(blob);
        else reject(new Error('浏览器不支持编码为 ' + mime));
      }
      try {
        canvas.toBlob(done, mime, quality);
      } catch (err) {
        reject(err);
      }
    });
  }

  function decodeImage(blob) {
    if (window.createImageBitmap) {
      return window.createImageBitmap(blob).catch(function () {
        return decodeViaImg(blob);
      });
    }
    return decodeViaImg(blob);
  }

  function decodeViaImg(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        resolve(img);
        setTimeout(function () {
          URL.revokeObjectURL(url);
        }, 2000);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('图片解码失败（格式可能不受浏览器支持）'));
      };
      img.src = url;
    });
  }

  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 60000);
  }

  function setText(node, text) {
    if (node) node.textContent = text;
  }

  /* ------------------ 依赖加载 ------------------ */

  function loadScriptWithMirrors(urls, globalName, label) {
    var index = 0;
    var reasons = [];

    function next() {
      if (index >= urls.length) {
        throw new Error('无法加载 ' + label + '（已尝试 ' + urls.length + ' 个地址）：' + reasons.join('；'));
      }
      var url = urls[index++];
      return new Promise(function (resolve, reject) {
        var script = document.createElement('script');
        script.src = url;
        script.async = true;
        script.onload = function () {
          if (window[globalName]) resolve(window[globalName]);
          else reject(new Error('未注册全局变量 ' + globalName));
        };
        script.onerror = function () {
          script.remove();
          reject(new Error('脚本加载失败'));
        };
        document.head.appendChild(script);
      }).catch(function (err) {
        reasons.push(url.split('/')[2] + ' → ' + ((err && err.message) || err));
        console.warn('[文件压缩] 依赖镜像失败：', url, err);
        return next();
      });
    }

    return Promise.resolve().then(next);
  }

  var jszipPromise = null;
  function loadJSZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    if (jszipPromise) return jszipPromise;
    jszipPromise = loadScriptWithMirrors(JSZIP_URLS, 'JSZip', 'JSZip').catch(function (err) {
      jszipPromise = null;
      throw err;
    });
    return jszipPromise;
  }

  var pdfLibPromise = null;
  function loadPdfLib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    if (pdfLibPromise) return pdfLibPromise;
    pdfLibPromise = loadScriptWithMirrors(PDFLIB_URLS, 'PDFLib', 'pdf-lib').catch(function (err) {
      pdfLibPromise = null;
      throw err;
    });
    return pdfLibPromise;
  }

  var pdfjsPromise = null;
  function loadPdfjs() {
    if (pdfjsPromise) return pdfjsPromise;
    pdfjsPromise = (function () {
      var index = 0;
      function tryNext() {
        if (index >= PDFJS_BASES.length) throw new Error('pdf.js 加载失败（所有镜像均不可用）');
        var base = PDFJS_BASES[index++];
        return import(/* webpackIgnore: true */ base + '/build/pdf.min.mjs')
          .then(function (mod) {
            var lib = mod && (mod.getDocument ? mod : mod.default);
            if (!lib || typeof lib.getDocument !== 'function') throw new Error('pdf.js 模块结构异常');
            lib.GlobalWorkerOptions.workerSrc = base + '/build/pdf.worker.min.mjs';
            return lib;
          })
          .catch(function (err) {
            console.warn('[文件压缩] pdf.js 镜像失败：', base, err);
            return tryNext();
          });
      }
      return Promise.resolve().then(tryNext);
    })();
    pdfjsPromise.catch(function () {
      pdfjsPromise = null;
    });
    return pdfjsPromise;
  }

  var gifencPromise = null;
  function loadGifenc() {
    if (gifencPromise) return gifencPromise;
    gifencPromise = (function () {
      var index = 0;
      function tryNext() {
        if (index >= GIFENC_URLS.length) throw new Error('gifenc 加载失败（所有镜像均不可用）');
        var url = GIFENC_URLS[index++];
        return import(/* webpackIgnore: true */ url)
          .then(function (mod) {
            var lib = mod && mod.GIFEncoder ? mod : mod.default;
            if (!lib || typeof lib.GIFEncoder !== 'function') throw new Error('gifenc 模块结构异常');
            return lib;
          })
          .catch(function (err) {
            console.warn('[文件压缩] gifenc 镜像失败：', url, err);
            return tryNext();
          });
      }
      return Promise.resolve().then(tryNext);
    })();
    gifencPromise.catch(function () {
      gifencPromise = null;
    });
    return gifencPromise;
  }

  var gifuctPromise = null;
  function loadGifuct() {
    if (gifuctPromise) return gifuctPromise;
    gifuctPromise = (function () {
      var index = 0;
      function tryNext() {
        if (index >= GIFUCT_URLS.length) throw new Error('gifuct-js 加载失败（所有镜像均不可用）');
        var url = GIFUCT_URLS[index++];
        return import(/* webpackIgnore: true */ url)
          .then(function (mod) {
            var lib = mod && mod.parseGIF ? mod : mod.default;
            if (!lib || typeof lib.decompressFrames !== 'function' || typeof lib.parseGIF !== 'function') {
              throw new Error('gifuct-js 模块结构异常');
            }
            return lib;
          })
          .catch(function (err) {
            console.warn('[文件压缩] gifuct-js 镜像失败：', url, err);
            return tryNext();
          });
      }
      return Promise.resolve().then(tryNext);
    })();
    gifuctPromise.catch(function () {
      gifuctPromise = null;
    });
    return gifuctPromise;
  }

  /* ------------------ 分区元信息 ------------------ */

  var IDS = {
    image: {
      input: 'imgInput',
      drop: 'imgDrop',
      list: 'imgList',
      start: 'imgStart',
      reset: 'imgReset',
      zip: 'imgZip',
      progress: 'imgProgress',
      fill: 'imgFill',
      pct: 'imgPct',
      stage: 'imgStage',
      results: 'imgResults',
      summary: 'imgSummary',
      error: 'imgError',
      empty: 'imgEmpty',
    },
    office: {
      input: 'offInput',
      drop: 'offDrop',
      list: 'offList',
      start: 'offStart',
      reset: 'offReset',
      zip: 'offZip',
      progress: 'offProgress',
      fill: 'offFill',
      pct: 'offPct',
      stage: 'offStage',
      results: 'offResults',
      summary: 'offSummary',
      error: 'offError',
      empty: 'offEmpty',
    },
    pdf: {
      input: 'pdfInput',
      drop: 'pdfDrop',
      list: 'pdfList',
      start: 'pdfStart',
      reset: 'pdfReset',
      zip: 'pdfZip',
      progress: 'pdfProgress',
      fill: 'pdfFill',
      pct: 'pdfPct',
      stage: 'pdfStage',
      results: 'pdfResults',
      summary: 'pdfSummary',
      error: 'pdfError',
      empty: 'pdfEmpty',
    },
  };

  var STATE = {
    image: { files: [], results: [], running: false },
    office: { files: [], results: [], running: false },
    pdf: { files: [], results: [], running: false },
  };

  /* ------------------ 文件列表 ------------------ */

  function showError(section, message) {
    var box = $(IDS[section].error);
    if (!box) return;
    if (!message) {
      box.textContent = '';
      box.classList.add('hidden');
      return;
    }
    box.textContent = message;
    box.classList.remove('hidden');
  }

  function renderFiles(section) {
    var ids = IDS[section];
    var box = $(ids.list);
    if (!box) return;
    var files = STATE[section].files;
    box.innerHTML = '';
    files.forEach(function (file, i) {
      var row = document.createElement('div');
      row.className = 'fc-file';

      var name = document.createElement('span');
      name.className = 'fc-file-name';
      name.textContent = file.name;
      name.title = file.name;

      var size = document.createElement('span');
      size.className = 'fc-file-size';
      size.textContent = formatBytes(file.size);

      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'fc-file-x';
      remove.setAttribute('aria-label', '移除 ' + file.name);
      remove.textContent = '×';
      remove.addEventListener('click', function () {
        STATE[section].files.splice(i, 1);
        STATE[section].results = [];
        renderFiles(section);
        renderResults(section);
        syncButtons(section);
        if (!STATE[section].files.length) showError(section, '');
      });

      row.appendChild(name);
      row.appendChild(size);
      row.appendChild(remove);
      box.appendChild(row);
    });
    var empty = $(ids.empty);
    if (empty) empty.classList.toggle('hidden', files.length > 0);
    syncButtons(section);
  }

  function addFiles(section, fileList) {
    var incoming = Array.prototype.slice.call(fileList || []);
    if (!incoming.length) return;
    var state = STATE[section];
    var limit = MAX_FILES[section];
    var rejected = [];
    var tooBig = [];
    var wrongType = [];
    var allowed = ACCEPT_EXT[section] || [];

    incoming.forEach(function (file) {
      if (file.size > MAX_FILE_BYTES) {
        tooBig.push(file.name);
        return;
      }
      var ext = (splitName(file.name).ext || '').replace('.', '').toLowerCase();
      if (allowed.length && allowed.indexOf(ext) < 0) {
        wrongType.push(file.name);
        return;
      }
      if (state.files.length >= limit) {
        rejected.push(file.name);
        return;
      }
      var dup = state.files.some(function (f) {
        return f.name === file.name && f.size === file.size && f.lastModified === file.lastModified;
      });
      if (!dup) state.files.push(file);
    });

    var warnings = [];
    if (wrongType.length) warnings.push('格式不支持，已跳过：' + wrongType.join('、') + '（本区支持 ' + allowed.map(function (e) { return '.' + e; }).join(' / ') + '）');
    if (tooBig.length) warnings.push('以下文件超过 ' + formatBytes(MAX_FILE_BYTES) + '，已跳过：' + tooBig.join('、'));
    if (rejected.length) warnings.push('最多 ' + limit + ' 个文件，以下文件未加入：' + rejected.join('、'));
    showError(section, warnings.join(' '));

    state.results = [];
    renderFiles(section);
    renderResults(section);
  }

  function syncButtons(section) {
    var ids = IDS[section];
    var state = STATE[section];
    if ($(ids.start)) $(ids.start).disabled = state.running || state.files.length === 0;
    var okCount = state.results.filter(function (r) {
      return r.ok && r.blob;
    }).length;
    if ($(ids.zip)) {
      $(ids.zip).disabled = state.running || okCount < 2;
      $(ids.zip).classList.toggle('hidden', state.results.length === 0);
    }
    if ($(ids.reset)) $(ids.reset).classList.toggle('hidden', state.results.length === 0 && state.files.length === 0);
  }

  /* ------------------ 结果渲染 ------------------ */

  function renderResults(section) {
    var ids = IDS[section];
    var box = $(ids.results);
    if (!box) return;
    var results = STATE[section].results;
    box.innerHTML = '';

    results.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'fc-row' + (item.ok ? '' : ' fc-row-fail');

      var main = document.createElement('div');
      main.className = 'fc-row-main';

      var name = document.createElement('span');
      name.className = 'fc-row-name';
      name.textContent = item.name;
      name.title = item.name;
      main.appendChild(name);

      if (item.ok) {
        var meta = document.createElement('div');
        meta.className = 'fc-row-meta';
        if (item.source && item.source !== item.name) {
          var src = document.createElement('span');
          src.className = 'fc-row-src';
          src.textContent = '源：' + item.source;
          src.title = item.source;
          meta.appendChild(src);
        }
        var before = document.createElement('span');
        before.textContent = formatBytes(item.before);
        var arrow = document.createElement('span');
        arrow.className = 'fc-arrow';
        arrow.textContent = '→';
        var after = document.createElement('span');
        after.textContent = formatBytes(item.after);
        var saved = document.createElement('span');
        var info = savedLabel(item.before, item.after);
        saved.className = info.cls;
        saved.textContent = info.text;
        meta.appendChild(before);
        meta.appendChild(arrow);
        meta.appendChild(after);
        meta.appendChild(saved);
        main.appendChild(meta);
      }

      if (item.note) {
        var note = document.createElement('span');
        note.className = 'fc-row-note' + (item.ok ? (item.warn ? ' fc-note-warn' : '') : ' fc-note-fail');
        note.textContent = item.note;
        main.appendChild(note);
      }

      var actions = document.createElement('div');
      actions.className = 'fc-row-actions';

      if (item.ok && item.blob) {
        var link = document.createElement('a');
        link.className = 'fc-dl';
        link.href = item.url || '#';
        link.download = item.name;
        link.textContent = '下载';
        actions.appendChild(link);
      } else {
        var disabled = document.createElement('a');
        disabled.className = 'fc-dl';
        disabled.setAttribute('aria-disabled', 'true');
        disabled.href = '#';
        disabled.textContent = '未产出';
        actions.appendChild(disabled);
      }

      row.appendChild(main);
      row.appendChild(actions);
      box.appendChild(row);
    });

    renderSummary(section);
    syncButtons(section);
  }

  function renderSummary(section) {
    var box = $(IDS[section].summary);
    if (!box) return;
    var results = STATE[section].results;
    if (!results.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    var okItems = results.filter(function (r) {
      return r.ok;
    });
    var before = okItems.reduce(function (sum, r) {
      return sum + r.before;
    }, 0);
    var after = okItems.reduce(function (sum, r) {
      return sum + r.after;
    }, 0);
    var failed = results.length - okItems.length;

    box.classList.remove('hidden');
    box.innerHTML = '';
    var parts = [
      '成功 <b>' + okItems.length + '</b> / 总数 <b>' + results.length + '</b>',
    ];
    if (okItems.length) {
      parts.push('合计 ' + formatBytes(before) + ' → ' + formatBytes(after));
      var info = savedLabel(before, after);
      parts.push('<span class="' + info.cls + '">' + info.text + '</span>');
    }
    if (failed) parts.push('失败 <b>' + failed + '</b>项，原因见上方红框');
    parts.forEach(function (html) {
      var span = document.createElement('span');
      span.innerHTML = html;
      box.appendChild(span);
    });
  }

  /* ------------------ 进度 ------------------ */

  function showProgress(section, ratio, stage, detail) {
    var ids = IDS[section];
    var panel = $(ids.progress);
    if (!panel) return;
    panel.classList.remove('hidden');
    var pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
    if ($(ids.fill)) $(ids.fill).style.width = pct + '%';
    if ($(ids.pct)) $(ids.pct).textContent = pct + '%';
    if ($(ids.stage)) $(ids.stage).textContent = stage || '处理中';
    var pt = $(ids.results);
    void pt;
    var textNode = panel.querySelector('.fc-progress-text');
    if (textNode && detail) textNode.textContent = detail;
  }

  function hideProgress(section) {
    var panel = $(IDS[section].progress);
    if (panel) panel.classList.add('hidden');
  }

  /* ------------------ 图片压缩 ------------------ */

  function readImageOptions() {
    var quality = Number(($('imgQuality') || {}).value || 80);
    var maxEdge = Number(($('imgMaxEdge') || {}).value || 2000);
    var format = ($('imgFormat') || {}).value || 'keep';
    var bg = ($('imgBg') || {}).value || '#ffffff';
    var gifFps = Number(($('imgGifFps') || {}).value || 0);
    var gifColors = Number(($('imgGifColors') || {}).value || 256);
    return {
      quality: Math.min(100, Math.max(30, quality)),
      maxEdge: Math.min(4000, Math.max(400, maxEdge)),
      format: format,
      bg: bg,
      gifFps: gifFps,
      gifColors: gifColors,
    };
  }

  function pickImageTarget(file, opt) {
    var ext = (splitName(file.name).ext || '').replace('.', '').toLowerCase();
    if (opt.format === 'jpeg') return { mime: 'image/jpeg', ext: 'jpg', note: '' };
    if (opt.format === 'webp') return { mime: 'image/webp', ext: 'webp', note: '' };
    if (ext === 'jpg' || ext === 'jpeg') return { mime: 'image/jpeg', ext: ext, note: '' };
    if (ext === 'png') return { mime: 'image/png', ext: 'png', note: '' };
    if (ext === 'webp') return { mime: 'image/webp', ext: 'webp', note: '' };
    if (ext === 'bmp') {
      return { mime: 'image/png', ext: 'png', note: '浏览器无法回写 BMP，已按「保持原格式」输出 PNG。' };
    }
    return { mime: 'image/png', ext: 'png', note: '' };
  }

  function isGifFile(file) {
    return /^image\/gif$/i.test(file.type || '') || /\.gif$/i.test(file.name);
  }

  async function compressRasterImage(file, opt) {
    var target = pickImageTarget(file, opt);
    var bitmap = await decodeImage(file);
    var width = bitmap.width || bitmap.naturalWidth;
    var height = bitmap.height || bitmap.naturalHeight;
    if (!width || !height) throw new Error('无法读取图片尺寸');

    var fit = fitSize(width, height, opt.maxEdge);
    var canvas = document.createElement('canvas');
    canvas.width = fit.width;
    canvas.height = fit.height;
    var ctx = canvas.getContext('2d');
    if (target.mime !== 'image/png') {
      ctx.fillStyle = opt.bg || '#ffffff';
      ctx.fillRect(0, 0, fit.width, fit.height);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, fit.width, fit.height);
    if (typeof bitmap.close === 'function') bitmap.close();

    var blob = await canvasToBlob(canvas, target.mime, opt.quality / 100);
    var parts = splitName(file.name);
    var outName = parts.base + '.' + target.ext;
    var notes = [];
    if (target.note) notes.push(target.note);

    var result = {
      ok: true,
      name: outName,
      before: file.size,
      after: blob.size,
      blob: blob,
      note: '',
      warn: false,
    };

    var resized = fit.scale < 1;
    if (target.mime === 'image/png' && !resized) {
      result.blob = file;
      result.name = file.name;
      result.after = file.size;
      result.note = (notes.join(' ') + ' PNG 未缩放，Canvas 重存 PNG 通常不会减小体积（反而可能变大），已保留原文件。').trim();
      return result;
    }

    if (blob.size >= file.size) {
      result.blob = file;
      result.name = file.name;
      result.after = file.size;
      result.note = (notes.join(' ') + ' 重编码后体积未减小（' + formatBytes(blob.size) + '），已保留原文件，不建议使用该档参数。').trim();
      result.warn = true;
      return result;
    }

    result.note = (notes.join(' ') + ' 输出 ' + fit.width + '×' + fit.height + ' · ' + target.mime.replace('image/', '').toUpperCase()).trim();
    return result;
  }

  async function compressGif(file, opt) {
    var gifuct = await loadGifuct();
    var gifenc = await loadGifenc();
    var buffer = await file.arrayBuffer();
    var parsed = gifuct.parseGIF(buffer);
    var frames = gifuct.decompressFrames(parsed, true);
    if (!frames || !frames.length) throw new Error('GIF 解析失败：未解析出任何帧');

    var width = parsed.lsd.width;
    var height = parsed.lsd.height;
    var fit = fitSize(width, height, opt.maxEdge);

    var full = document.createElement('canvas');
    full.width = width;
    full.height = height;
    var fctx = full.getContext('2d');
    fctx.fillStyle = opt.bg || '#ffffff';
    fctx.fillRect(0, 0, width, height);

    var out = document.createElement('canvas');
    out.width = fit.width;
    out.height = fit.height;
    var octx = out.getContext('2d');
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';

    var encoder = gifenc.GIFEncoder();
    var minInterval = opt.gifFps > 0 ? 1000 / opt.gifFps : 0;
    var accumulated = 0;
    var written = 0;
    var palette = null;
    var prevDisposal = 0;
    var prevDims = null;
    var backup = null;

    for (var i = 0; i < frames.length; i++) {
      var frame = frames[i];
      var dims = frame.dims || { left: 0, top: 0, width: width, height: height };

      if (prevDisposal === 2 && prevDims) {
        fctx.clearRect(prevDims.left, prevDims.top, prevDims.width, prevDims.height);
        fctx.fillStyle = opt.bg || '#ffffff';
        fctx.fillRect(prevDims.left, prevDims.top, prevDims.width, prevDims.height);
      }
      if (frame.disposalType === 3) {
        backup = fctx.getImageData(0, 0, width, height);
      }

      if (frame.patch && frame.patch.length) {
        var patchData = new ImageData(new Uint8ClampedArray(frame.patch), dims.width, dims.height);
        fctx.putImageData(patchData, dims.left, dims.top);
      }

      var delay = Math.max(20, Math.round(frame.delay || 100));
      accumulated += delay;

      var keep = minInterval <= 0 || accumulated >= minInterval || i === frames.length - 1;
      if (keep) {
        octx.clearRect(0, 0, fit.width, fit.height);
        octx.drawImage(full, 0, 0, fit.width, fit.height);
        var rgba = octx.getImageData(0, 0, fit.width, fit.height).data;
        if (!palette) {
          palette = gifenc.quantize(rgba, opt.gifColors, { format: 'rgb565' });
        }
        var index = gifenc.applyPalette(rgba, palette, 'rgb565');
        var frameOpts = { delay: Math.max(20, Math.round(accumulated)) };
        if (written === 0) {
          frameOpts.palette = palette;
          frameOpts.repeat = 0;
          frameOpts.first = true;
        }
        encoder.writeFrame(index, fit.width, fit.height, frameOpts);
        written++;
        accumulated = 0;
      }

      prevDisposal = frame.disposalType;
      prevDims = dims;
      if (frame.disposalType === 3 && backup) {
        fctx.putImageData(backup, 0, 0);
        backup = null;
      }
    }

    if (!written) throw new Error('GIF 未能写出任何帧');
    encoder.finish();
    var bytes = encoder.bytes();
    var blob = new Blob([bytes], { type: 'image/gif' });
    var parts = splitName(file.name);

    var result = {
      ok: true,
      name: parts.base + '.gif',
      before: file.size,
      after: blob.size,
      blob: blob,
      note: '',
      warn: false,
    };

    if (blob.size >= file.size) {
      result.blob = file;
      result.name = file.name;
      result.after = file.size;
      result.note = '重新编码后体积未减小（' + formatBytes(blob.size) + '），已保留原文件，不建议使用该档参数。';
      result.warn = true;
      return result;
    }

    result.note =
      '动画已保留：' +
      written +
      ' 帧（原 ' +
      frames.length +
      ' 帧）· ' +
      fit.width +
      '×' +
      fit.height +
      ' · ' +
      opt.gifColors +
      ' 色' +
      (opt.gifFps > 0 ? ' · 帧率上限 ' + opt.gifFps + ' fps' : '');
    return result;
  }

  async function runImageItem(file) {
    var opt = readImageOptions();
    if (isGifFile(file)) return compressGif(file, opt);
    return compressRasterImage(file, opt);
  }

  /* ------------------ Office 文档压缩 ------------------ */

  function readOfficeOptions() {
    var quality = Number(($('offQuality') || {}).value || 75);
    var maxEdge = Number(($('offMaxEdge') || {}).value || 1600);
    var pngToJpeg = !!($('offPngToJpeg') || {}).checked;
    return {
      quality: Math.min(100, Math.max(30, quality)),
      maxEdge: Math.min(4000, Math.max(400, maxEdge)),
      pngToJpeg: pngToJpeg,
    };
  }

  var MEDIA_RE = /^(word|xl|ppt)\/media\/[^/]+\.(png|jpe?g|bmp|gif|tiff?)$/i;

  async function compressMediaBytes(bytes, path, opt) {
    var lower = path.toLowerCase();
    if (/\.(gif|tiff?)$/.test(lower)) {
      throw new Error('该格式无法在浏览器内安全重编码，已跳过');
    }
    var isJpeg = /\.(jpe?g)$/.test(lower);
    var srcBlob = new Blob([bytes], { type: isJpeg ? 'image/jpeg' : 'image/png' });
    var bitmap = await decodeImage(srcBlob);
    var width = bitmap.width || bitmap.naturalWidth;
    var height = bitmap.height || bitmap.naturalHeight;
    if (!width || !height) throw new Error('无法读取图片尺寸');

    var fit = fitSize(width, height, opt.maxEdge);
    var outJpeg = isJpeg || opt.pngToJpeg;
    var canvas = document.createElement('canvas');
    canvas.width = fit.width;
    canvas.height = fit.height;
    var ctx = canvas.getContext('2d');
    if (outJpeg) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, fit.width, fit.height);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, fit.width, fit.height);
    if (typeof bitmap.close === 'function') bitmap.close();

    var outBlob = await canvasToBlob(canvas, outJpeg ? 'image/jpeg' : 'image/png', opt.quality / 100);
    var outBytes = new Uint8Array(await outBlob.arrayBuffer());
    if (outBytes.length >= bytes.length) {
      return null;
    }
    return { bytes: outBytes, mime: outJpeg ? 'image/jpeg' : 'image/png', width: fit.width, height: fit.height };
  }

  async function switchMediaExtension(zip, oldPath, newPath) {
    var oldBase = oldPath.split('/').pop();
    var newBase = newPath.split('/').pop();
    var xmlPaths = Object.keys(zip.files).filter(function (p) {
      return !zip.files[p].dir && /\.(xml|rels)$/i.test(p);
    });
    for (var i = 0; i < xmlPaths.length; i++) {
      var xp = xmlPaths[i];
      var text = await zip.file(xp).async('string');
      if (text.indexOf(oldBase) === -1) continue;
      var pattern = new RegExp(oldBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
      zip.file(xp, text.replace(pattern, newBase));
    }
    var ctFile = zip.file('[Content_Types].xml');
    if (ctFile) {
      var ct = await ctFile.async('string');
      if (!/Extension="jpe?g"/i.test(ct)) {
        ct = ct.replace(/<\/Types>\s*$/, '<Default Extension="jpg" ContentType="image/jpeg"/></Types>');
        zip.file('[Content_Types].xml', ct);
      }
    }
    zip.remove(oldPath);
  }

  async function runOfficeItem(file) {
    var ext = (splitName(file.name).ext || '').replace('.', '').toLowerCase();
    if (ext !== 'docx' && ext !== 'xlsx' && ext !== 'pptx') {
      throw new Error('仅支持 .docx / .xlsx / .pptx');
    }
    var opt = readOfficeOptions();
    var JSZip = await loadJSZip();
    var zip;
    try {
      zip = await JSZip.loadAsync(file);
    } catch (err) {
      throw new Error('无法解包：文件可能受密码保护或不是有效的 Office 文档，请先解密后再压缩');
    }
    if (!zip.file('[Content_Types].xml')) {
      throw new Error('不是有效的 Office 文档（缺少 [Content_Types].xml），若文档加密请先解密');
    }

    var mediaPaths = Object.keys(zip.files).filter(function (p) {
      return !zip.files[p].dir && MEDIA_RE.test(p);
    });

    var beforeMedia = 0;
    var shrunk = 0;
    var skipped = [];
    var renamed = 0;

    for (var i = 0; i < mediaPaths.length; i++) {
      var path = mediaPaths[i];
      var entry = zip.file(path);
      if (!entry) continue;
      try {
        var bytes = await entry.async('uint8array');
        beforeMedia += bytes.length;
        var out = await compressMediaBytes(bytes, path, opt);
        if (!out) {
          skipped.push(path.split('/').pop() + '（重编码后未变小，保留原图）');
          continue;
        }
        var targetPath = path;
        if (out.mime === 'image/jpeg' && /\.png$/i.test(path)) {
          targetPath = path.replace(/\.png$/i, '.jpg');
          await switchMediaExtension(zip, path, targetPath);
          renamed++;
        }
        zip.file(targetPath, out.bytes);
        shrunk++;
      } catch (err) {
        skipped.push(path.split('/').pop() + '（' + ((err && err.message) || err) + '）');
      }
    }

    var blob = await zip.generateAsync({
      type: 'blob',
      mimeType: file.type || 'application/octet-stream',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    var parts = splitName(file.name);
    var result = {
      ok: true,
      name: parts.base + parts.ext,
      before: file.size,
      after: blob.size,
      blob: blob,
      note: '',
      warn: false,
    };

    var summary = '媒体图片 ' + mediaPaths.length + ' 个，压缩 ' + shrunk + ' 个（原合计 ' + formatBytes(beforeMedia) + '）';
    if (renamed) summary += '，PNG 转 JPEG ' + renamed + ' 个（已同步改写关系引用）';
    if (skipped.length) {
      var preview = skipped.slice(0, 3).join('；');
      summary += '；跳过 ' + skipped.length + ' 个：' + preview + (skipped.length > 3 ? ' 等' : '');
    }
    result.note = summary;

    if (blob.size >= file.size) {
      result.note = summary + '。整体体积未减小（' + formatBytes(blob.size) + '），不建议使用当前参数。';
      result.warn = true;
    }
    return result;
  }

  /* ------------------ PDF 压缩 ------------------ */

  function readPdfOptions() {
    var modeNode = document.querySelector('input[name="pdfMode"]:checked');
    var mode = modeNode ? modeNode.value : 'lossless';
    var stripMeta = !!($('pdfStripMeta') || {}).checked;
    var dpi = Number(($('pdfDpi') || {}).value || 150);
    var quality = Number(($('pdfQuality') || {}).value || 70);
    return {
      mode: mode,
      stripMeta: stripMeta,
      dpi: Math.min(200, Math.max(100, dpi)),
      quality: Math.min(100, Math.max(30, quality)),
    };
  }

  async function runPdfItem(file) {
    var ext = (splitName(file.name).ext || '').replace('.', '').toLowerCase();
    if (ext !== 'pdf') throw new Error('仅支持 .pdf 文件');
    var opt = readPdfOptions();
    var PDFLib = await loadPdfLib();
    var bytes = new Uint8Array(await file.arrayBuffer());

    var srcDoc;
    try {
      srcDoc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
    } catch (err) {
      var msg = (err && err.message) || '';
      if (/encrypt/i.test(msg)) throw new Error('该 PDF 已加密，请先解密后再压缩');
      throw new Error('PDF 解析失败：' + msg);
    }

    var outDoc;
    var note;
    if (opt.mode === 'lossless') {
      outDoc = await PDFLib.PDFDocument.create();
      var indices = srcDoc.getPageIndices();
      var copied = await outDoc.copyPages(srcDoc, indices);
      copied.forEach(function (page) {
        outDoc.addPage(page);
      });
      if (opt.stripMeta) {
        outDoc.setTitle('');
        outDoc.setAuthor('');
        outDoc.setSubject('');
        outDoc.setKeywords([]);
        outDoc.setProducer('');
        outDoc.setCreator('');
      } else {
        try {
          outDoc.setTitle(srcDoc.getTitle() || '');
          outDoc.setAuthor(srcDoc.getAuthor() || '');
          outDoc.setSubject(srcDoc.getSubject() || '');
          outDoc.setProducer(srcDoc.getProducer() || '');
          outDoc.setCreator(srcDoc.getCreator() || '');
        } catch (metaErr) {
          console.warn('[文件压缩] 元数据写回失败：', metaErr);
        }
      }
      note = '无损重存：页面内容不作任何改动，' + (opt.stripMeta ? '已剔除文档元数据' : '保留原有元数据') + '；共 ' + indices.length + ' 页。';
    } else {
      var pdfjs = await loadPdfjs();
      var pdfDoc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
      outDoc = await PDFLib.PDFDocument.create();
      var total = pdfDoc.numPages;
      for (var i = 1; i <= total; i++) {
        var page = await pdfDoc.getPage(i);
        var baseViewport = page.getViewport({ scale: 1 });
        var viewport = page.getViewport({ scale: opt.dpi / 72 });
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: viewport }).promise;
        var jpeg = await canvasToBlob(canvas, 'image/jpeg', opt.quality / 100);
        var jpegBytes = new Uint8Array(await jpeg.arrayBuffer());
        var embedded = await outDoc.embedJpg(jpegBytes);
        var outPage = outDoc.addPage([baseViewport.width, baseViewport.height]);
        outPage.drawImage(embedded, {
          x: 0,
          y: 0,
          width: baseViewport.width,
          height: baseViewport.height,
        });
        if (typeof page.cleanup === 'function') page.cleanup();
        showProgress('pdf', i / total, '图片化压缩', '正在渲染第 ' + i + ' / ' + total + ' 页（' + opt.dpi + ' DPI）');
      }
      note =
        '图片化压缩：' +
        total +
        ' 页 @ ' +
        opt.dpi +
        ' DPI · JPEG 质量 ' +
        opt.quality +
        '；页面文字已变为图片，不可选中与搜索，仅推荐扫描件使用。';
      if (opt.stripMeta) note += '已剔除文档元数据。';
    }

    var outBytes = await outDoc.save({ useObjectStreams: true });
    var blob = new Blob([outBytes], { type: 'application/pdf' });
    var parts = splitName(file.name);
    var result = {
      ok: true,
      name: parts.base + '-compressed.pdf',
      before: file.size,
      after: blob.size,
      blob: blob,
      note: note,
      warn: false,
    };
    if (blob.size >= file.size) {
      result.note = note + ' 压缩后体积反而增大（' + formatBytes(blob.size) + '），不建议使用该模式，请改用另一档。';
      result.warn = true;
    }
    return result;
  }

  /* ------------------ 批处理驱动 ------------------ */

  var RUNNERS = {
    image: runImageItem,
    office: runOfficeItem,
    pdf: runPdfItem,
  };

  async function startSection(section) {
    var state = STATE[section];
    if (state.running) return;
    if (!state.files.length) {
      showError(section, '请先选择要压缩的文件');
      return;
    }
    showError(section, '');
    state.running = true;
    state.results.forEach(function (item) {
      if (item.url) URL.revokeObjectURL(item.url);
    });
    state.results = [];
    renderResults(section);
    syncButtons(section);
    showProgress(section, 0, '准备中', '正在加载处理引擎…');

    var total = state.files.length;
    for (var i = 0; i < total; i++) {
      var file = state.files[i];
      showProgress(section, i / total, '处理中 ' + (i + 1) + ' / ' + total, '正在处理：' + file.name);
      try {
        var result = await RUNNERS[section](file);
        if (!result.source) result.source = file.name;
        if (result.ok && result.blob) {
          result.url = URL.createObjectURL(result.blob);
        }
        state.results.push(result);
      } catch (err) {
        console.error('[文件压缩] 处理失败：', file.name, err);
        state.results.push({
          ok: false,
          name: file.name,
          before: file.size,
          after: 0,
          note: '失败：' + ((err && err.message) || err),
        });
      }
      renderResults(section);
      showProgress(section, (i + 1) / total, '处理中', '已完成 ' + (i + 1) + ' / ' + total);
    }

    state.running = false;
    showProgress(section, 1, '完成', '全部处理完毕');
    setTimeout(function () {
      hideProgress(section);
    }, 1200);
    renderResults(section);
    syncButtons(section);
  }

  async function zipSection(section) {
    var state = STATE[section];
    var okItems = state.results.filter(function (r) {
      return r.ok && r.blob;
    });
    if (okItems.length < 2) {
      showError(section, '至少需要 2 个成功结果才能打包下载');
      return;
    }
    var btn = $(IDS[section].zip);
    if (btn) btn.disabled = true;
    showError(section, '');
    try {
      var JSZip = await loadJSZip();
      var zip = new JSZip();
      var used = Object.create(null);
      okItems.forEach(function (item) {
        var name = item.name;
        if (used[name]) {
          var parts = splitName(name);
          name = parts.base + '-' + used[name] + parts.ext;
          used[item.name] += 1;
        } else {
          used[item.name] = 1;
        }
        zip.file(name, item.blob);
      });
      var blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
      downloadBlob(blob, '压缩结果-' + new Date().toISOString().slice(0, 10) + '.zip');
      renderResults(section);
    } catch (err) {
      showError(section, '打包失败：' + ((err && err.message) || err));
    } finally {
      syncButtons(section);
    }
  }

  function resetSection(section) {
    var state = STATE[section];
    state.results.forEach(function (item) {
      if (item.url) URL.revokeObjectURL(item.url);
    });
    state.files = [];
    state.results = [];
    renderFiles(section);
    renderResults(section);
    hideProgress(section);
    showError(section, '');
    var input = $(IDS[section].input);
    if (input) input.value = '';
  }

  /* ------------------ 拖拽 / 选择绑定 ------------------ */

  function bindDropzone(section) {
    var ids = IDS[section];
    var drop = $(ids.drop);
    var input = $(ids.input);
    if (!drop || !input) return;

    drop.addEventListener('click', function (event) {
      if (event.target.tagName === 'INPUT') return;
      input.click();
    });
    drop.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        input.click();
      }
    });
    input.addEventListener('change', function () {
      addFiles(section, input.files);
      input.value = '';
    });

    var counter = 0;
    ['dragenter', 'dragover'].forEach(function (type) {
      drop.addEventListener(type, function (event) {
        event.preventDefault();
        event.stopPropagation();
        if (type === 'dragenter') counter++;
        drop.classList.add('dragover');
      });
    });
    ['dragleave', 'dragend'].forEach(function (type) {
      drop.addEventListener(type, function (event) {
        event.preventDefault();
        event.stopPropagation();
        counter = Math.max(0, counter - 1);
        if (counter === 0) drop.classList.remove('dragover');
      });
    });
    drop.addEventListener('drop', function (event) {
      event.preventDefault();
      event.stopPropagation();
      counter = 0;
      drop.classList.remove('dragover');
      if (event.dataTransfer && event.dataTransfer.files) {
        addFiles(section, event.dataTransfer.files);
      }
    });
  }

  function bindSectionActions(section) {
    var ids = IDS[section];
    if ($(ids.start)) {
      $(ids.start).addEventListener('click', function () {
        startSection(section);
      });
    }
    if ($(ids.zip)) {
      $(ids.zip).addEventListener('click', function () {
        zipSection(section);
      });
    }
    if ($(ids.reset)) {
      $(ids.reset).addEventListener('click', function () {
        resetSection(section);
      });
    }
  }

  /* ------------------ 标签切换 ------------------ */

  function switchSection(name) {
    var tabs = document.querySelectorAll('[data-fc-tab]');
    Array.prototype.forEach.call(tabs, function (tab) {
      var active = tab.getAttribute('data-fc-tab') === name;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    ['image', 'office', 'pdf'].forEach(function (key) {
      var panel = $('sec-' + key);
      if (panel) panel.classList.toggle('hidden', key !== name);
    });
  }

  /* ------------------ 参数联动 ------------------ */

  function bindOptionFeedback() {
    var quality = $('imgQuality');
    var qualityLabel = $('imgQualityLabel');
    if (quality && qualityLabel) {
      var syncQuality = function () {
        qualityLabel.textContent = quality.value;
      };
      quality.addEventListener('input', syncQuality);
      syncQuality();
    }

    var maxEdge = $('imgMaxEdge');
    var maxEdgeLabel = $('imgMaxEdgeLabel');
    if (maxEdge && maxEdgeLabel) {
      var syncEdge = function () {
        maxEdgeLabel.textContent = maxEdge.value + ' px';
      };
      maxEdge.addEventListener('input', syncEdge);
      syncEdge();
    }

    var offQuality = $('offQuality');
    var offQualityLabel = $('offQualityLabel');
    if (offQuality && offQualityLabel) {
      var syncOffQuality = function () {
        offQualityLabel.textContent = offQuality.value;
      };
      offQuality.addEventListener('input', syncOffQuality);
      syncOffQuality();
    }

    var offMaxEdge = $('offMaxEdge');
    var offMaxEdgeLabel = $('offMaxEdgeLabel');
    if (offMaxEdge && offMaxEdgeLabel) {
      var syncOffEdge = function () {
        offMaxEdgeLabel.textContent = offMaxEdge.value + ' px';
      };
      offMaxEdge.addEventListener('input', syncOffEdge);
      syncOffEdge();
    }

    var pdfQuality = $('pdfQuality');
    var pdfQualityLabel = $('pdfQualityLabel');
    if (pdfQuality && pdfQualityLabel) {
      var syncPdfQuality = function () {
        pdfQualityLabel.textContent = pdfQuality.value;
      };
      pdfQuality.addEventListener('input', syncPdfQuality);
      syncPdfQuality();
    }

    var rasterBox = $('pdfRasterBox');
    var metaBox = $('pdfMetaBox');
    var modes = document.querySelectorAll('input[name="pdfMode"]');
    Array.prototype.forEach.call(modes, function (radio) {
      radio.addEventListener('change', function () {
        var raster = radio.checked && radio.value === 'raster';
        if (rasterBox) rasterBox.classList.toggle('hidden', !raster);
        if (metaBox) metaBox.classList.remove('hidden');
      });
    });
  }

  function init() {
    ['image', 'office', 'pdf'].forEach(function (section) {
      bindDropzone(section);
      bindSectionActions(section);
      renderFiles(section);
      renderResults(section);
      syncButtons(section);
    });

    var tabs = document.querySelectorAll('[data-fc-tab]');
    Array.prototype.forEach.call(tabs, function (tab) {
      tab.addEventListener('click', function () {
        switchSection(tab.getAttribute('data-fc-tab'));
      });
    });

    bindOptionFeedback();
    switchSection('image');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  /* 供自检脚本调用（不影响页面正常使用） */
  window.FileCompress = {
    setFiles: function (section, files) {
      STATE[section].files = Array.prototype.slice.call(files);
      STATE[section].results = [];
      renderFiles(section);
      renderResults(section);
    },
    start: startSection,
    switchSection: switchSection,
    getResults: function (section) {
      return STATE[section].results.map(function (r) {
        return {
          ok: r.ok,
          name: r.name,
          before: r.before,
          after: r.after,
          note: r.note,
          hasBlob: !!r.blob,
          size: r.blob ? r.blob.size : 0,
        };
      });
    },
    downloadBlob: downloadBlob,
  };
})();
