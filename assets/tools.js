/* =========================================================
 * 实用工具 · 纯前端本地处理（不依赖后端 / 不需要构建）
 * 引擎分工：
 *   - 视频裁剪 / 抽帧 / 变速静音 / 视频合并：@ffmpeg/ffmpeg 0.12.x + @ffmpeg/core 0.12.6（单线程）
 *   - 单帧封面提取 / 图片批量压缩：浏览器原生 Canvas（无需内核）
 *   - HEIC → JPG：heic2any（CDN UMD）
 *   - PDF 合并 / 拆分 / 旋转：pdf-lib（CDN UMD）
 *   - ZIP 打包：JSZip（CDN UMD）
 * 说明：本文件是普通脚本（非 module），不能有顶层 import / export。
 * ========================================================= */

(function () {
  'use strict';

  /* ------------------ 配置 ------------------ */

  var FFMPEG_VERSION = '0.12.10';
  var CORE_VERSION = '0.12.6';

  var FFMPEG_MODULE_URLS = [
    'https://registry.npmmirror.com/@ffmpeg/ffmpeg/' + FFMPEG_VERSION + '/files/dist/esm/index.js',
    'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@' + FFMPEG_VERSION + '/dist/esm/index.js',
    'https://fastly.jsdelivr.net/npm/@ffmpeg/ffmpeg@' + FFMPEG_VERSION + '/dist/esm/index.js',
    'https://unpkg.com/@ffmpeg/ffmpeg@' + FFMPEG_VERSION + '/dist/esm/index.js',
  ];

  var CORE_BASE_URLS = [
    'https://registry.npmmirror.com/@ffmpeg/core/' + CORE_VERSION + '/files/dist/esm',
    'https://cdn.jsdelivr.net/npm/@ffmpeg/core@' + CORE_VERSION + '/dist/esm',
    'https://fastly.jsdelivr.net/npm/@ffmpeg/core@' + CORE_VERSION + '/dist/esm',
    'https://unpkg.com/@ffmpeg/core@' + CORE_VERSION + '/dist/esm',
  ];

  var PDFLIB_URLS = [
    'https://registry.npmmirror.com/pdf-lib/1.17.1/files/dist/pdf-lib.min.js',
    'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
    'https://fastly.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
    'https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js',
  ];

  var JSZIP_URLS = [
    'https://registry.npmmirror.com/jszip/3.10.1/files/dist/jszip.min.js',
    'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
    'https://fastly.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
    'https://unpkg.com/jszip@3.10.1/dist/jszip.min.js',
  ];

  var HEIC_URLS = [
    'https://registry.npmmirror.com/heic2any/0.0.4/files/dist/heic2any.min.js',
    'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js',
    'https://fastly.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js',
    'https://unpkg.com/heic2any@0.0.4/dist/heic2any.min.js',
  ];

  var NET_STALL_MS = 30000;
  var LOAD_TIMEOUT_MS = 90000;
  var MAX_FILE_BYTES = 1024 * 1024 * 1024;
  var BIG_FILE_BYTES = 120 * 1024 * 1024;
  var PHASE = { LOAD_END: 40, ENCODE_END: 96, DONE: 100 };

  /* ------------------ 通用工具 ------------------ */

  function $(id) {
    return document.getElementById(id);
  }

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function formatBytes(bytes, digits) {
    if (typeof bytes !== 'number' || !isFinite(bytes)) return '—';
    if (bytes < 1024) return bytes + ' B';
    var units = ['KB', 'MB', 'GB', 'TB'];
    var value = bytes;
    var i = -1;
    do {
      value /= 1024;
      i += 1;
    } while (value >= 1024 && i < units.length - 1);
    var d = typeof digits === 'number' ? digits : 1;
    return (value >= 100 ? value.toFixed(0) : value.toFixed(d)) + ' ' + units[i];
  }

  function formatDuration(seconds) {
    if (!seconds || !isFinite(seconds) || seconds <= 0) return '—';
    var total = Math.round(seconds);
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    var mm = h > 0 ? String(m).padStart(2, '0') : String(m);
    return (h > 0 ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
  }

  function formatTimecode(seconds) {
    var sec = Math.max(0, Number(seconds) || 0);
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    return (
      (h > 0 ? String(h).padStart(2, '0') + ':' : '') +
      String(m).padStart(2, '0') +
      ':' +
      (s < 10 ? '0' : '') +
      s.toFixed(1)
    );
  }

  function isNumericPiece(text) {
    if (!text) return false;
    var seenDot = false;
    for (var i = 0; i < text.length; i += 1) {
      var ch = text.charAt(i);
      if (ch === '.') {
        if (seenDot || i === 0 || i === text.length - 1) return false;
        seenDot = true;
        continue;
      }
      if (ch < '0' || ch > '9') return false;
    }
    return true;
  }

  function parseTimecode(text) {
    var raw = String(text == null ? '' : text).trim();
    if (!raw) return null;
    var parts = raw.split(':');
    if (parts.length > 3) return null;
    var total = 0;
    for (var i = 0; i < parts.length; i += 1) {
      var piece = parts[i].trim();
      if (!isNumericPiece(piece)) return null;
      total = total * 60 + parseFloat(piece);
    }
    return total;
  }

  function splitName(name) {
    var i = name.lastIndexOf('.');
    if (i <= 0 || i === name.length - 1) return { base: name, ext: '' };
    return { base: name.slice(0, i), ext: name.slice(i + 1).toLowerCase() };
  }

  function CancelError() {
    var err = new Error('用户已取消');
    err.name = 'CancelError';
    err.cancelled = true;
    return err;
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (typeof text === 'string') node.textContent = text;
    return node;
  }

  /* ------------------ CDN 下载 ------------------ */

  function toBlobURL(url, mimeType, onProgress) {
    var controller = new AbortController();
    var stallTimer = null;
    var loaded = 0;

    function armStall() {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(function () {
        controller.abort();
      }, NET_STALL_MS);
    }

    armStall();

    return fetch(url, {
      mode: 'cors',
      credentials: 'omit',
      cache: 'force-cache',
      signal: controller.signal,
    })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + res.statusText);
        var total = Number(res.headers.get('content-length') || 0);
        if (!res.body || typeof res.body.getReader !== 'function') {
          return res.arrayBuffer().then(function (buf) {
            return URL.createObjectURL(new Blob([buf], { type: mimeType }));
          });
        }
        var reader = res.body.getReader();
        var chunks = [];
        function pump() {
          return reader.read().then(function (r) {
            if (r.done) {
              return URL.createObjectURL(new Blob(chunks, { type: mimeType }));
            }
            chunks.push(r.value);
            loaded += r.value.length;
            armStall();
            if (onProgress) onProgress(loaded, total);
            return pump();
          });
        }
        if (onProgress) onProgress(0, total);
        return pump();
      })
      .finally(function () {
        clearTimeout(stallTimer);
      });
  }

  function withFallback(candidates, task, label) {
    var index = 0;
    var reasons = [];

    function next() {
      if (index >= candidates.length) {
        throw new Error('无法下载 ' + label + '（已尝试 ' + candidates.length + ' 个镜像）：' + reasons.join('；'));
      }
      var candidate = candidates[index++];
      return Promise.resolve()
        .then(function () {
          return task(candidate);
        })
        .catch(function (err) {
          reasons.push(
            (candidate.replace('https://', '').split('/')[0] || candidate) + ' → ' + ((err && err.message) || err)
          );
          console.warn('[工具] 镜像失败：', candidate, err);
          return next();
        });
    }

    return next();
  }

  function loadScript(urls, globalName, label) {
    return withFallback(
      urls,
      function (url) {
        return new Promise(function (resolve, reject) {
          var script = document.createElement('script');
          script.src = url;
          script.async = true;
          script.onload = function () {
            resolve(window[globalName]);
          };
          script.onerror = function () {
            script.remove();
            reject(new Error('脚本加载失败'));
          };
          document.head.appendChild(script);
        });
      },
      label
    );
  }

  var pdfLibPromise = null;
  function loadPdfLib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    if (pdfLibPromise) return pdfLibPromise;
    pdfLibPromise = loadScript(PDFLIB_URLS, 'PDFLib', 'pdf-lib')
      .then(function (lib) {
        if (!lib) throw new Error('pdf-lib 未注册全局变量');
        return lib;
      })
      .catch(function (err) {
        pdfLibPromise = null;
        throw err;
      });
    return pdfLibPromise;
  }

  var jszipPromise = null;
  function loadJSZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    if (jszipPromise) return jszipPromise;
    jszipPromise = loadScript(JSZIP_URLS, 'JSZip', 'JSZip')
      .then(function (lib) {
        if (!lib) throw new Error('JSZip 未注册全局变量');
        return lib;
      })
      .catch(function (err) {
        jszipPromise = null;
        throw err;
      });
    return jszipPromise;
  }

  var heicPromise = null;
  function loadHeic2any() {
    if (window.heic2any) return Promise.resolve(window.heic2any);
    if (heicPromise) return heicPromise;
    heicPromise = loadScript(HEIC_URLS, 'heic2any', 'heic2any')
      .then(function (lib) {
        if (!lib) throw new Error('heic2any 未注册全局变量');
        return lib;
      })
      .catch(function (err) {
        heicPromise = null;
        throw err;
      });
    return heicPromise;
  }

  /* ------------------ FFmpeg 内核 ------------------ */

  function createClassWorkerURL(moduleURL) {
    var workerURL = moduleURL.slice(0, moduleURL.lastIndexOf('/') + 1) + 'worker.js';
    return toBlobURL(workerURL, 'text/javascript').then(function (blobURL) {
      return fetch(blobURL)
        .then(function (r) {
          return r.text();
        })
        .then(function (source) {
          var rewritten = source.replace(/(\bfrom\s*|\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"]+)\2/g, function (m, prefix, quote, spec) {
            return prefix + quote + new URL(spec, workerURL).href + quote;
          });
          return URL.createObjectURL(new Blob([rewritten], { type: 'text/javascript' }));
        });
    });
  }

  function loadCoreAssets(onStatus) {
    var lastChangeAt = Date.now();
    var slowTimer = setInterval(function () {
      if (Date.now() - lastChangeAt >= 12000 && onStatus) {
        onStatus({ detail: '内核下载较慢，正在自动切换镜像…' });
      }
    }, 4000);

    function reporter(base, label, from, to) {
      return function (loaded, total) {
        lastChangeAt = Date.now();
        if (onStatus) {
          onStatus({
            percent: total ? from + Math.min(loaded / total, 1) * (to - from) : undefined,
            detail: label + ' ' + formatBytes(loaded) + (total ? ' / ' + formatBytes(total) : '') + ' · 镜像 ' + new URL(base).host,
          });
        }
      };
    }

    try {
      return withFallback(
        CORE_BASE_URLS,
        function (base) {
          return toBlobURL(base + '/ffmpeg-core.js', 'text/javascript', reporter(base, '正在下载内核脚本', 0, 10));
        },
        'ffmpeg-core.js'
      ).then(function (coreURL) {
        lastChangeAt = Date.now();
        return withFallback(
          CORE_BASE_URLS,
          function (base) {
            return toBlobURL(base + '/ffmpeg-core.wasm', 'application/wasm', reporter(base, '正在下载内核', 10, PHASE.LOAD_END - 10));
          },
          'ffmpeg-core.wasm'
        ).then(function (wasmURL) {
          return { coreURL: coreURL, wasmURL: wasmURL };
        });
      });
    } finally {
      clearInterval(slowTimer);
    }
  }

  var ffmpegInstance = null;
  var ffmpegLoading = null;
  var ffmpegLogBound = false;

  function loadFFmpegInstance(onStatus) {
    if (location.protocol === 'file:') {
      var fatal = new Error(
        '当前以 file:// 方式打开，浏览器禁止在本地文件页面创建 Web Worker，视频内核无法启动。请用本地服务器打开：在项目目录执行 python3 -m http.server 8000，然后访问 http://127.0.0.1:8000'
      );
      fatal.fatal = true;
      return Promise.reject(fatal);
    }

    var lastError = null;

    function tryNext(offset) {
      if (offset >= FFMPEG_MODULE_URLS.length) {
        return Promise.reject(lastError || new Error('FFmpeg 模块加载失败'));
      }
      var moduleURL = FFMPEG_MODULE_URLS[offset];
      if (onStatus) onStatus({ detail: '正在加载视频处理模块（' + new URL(moduleURL).host + '）…' });

      return import(/* webpackIgnore: true */ moduleURL)
        .then(function (mod) {
          var FFmpegCtor = mod && mod.FFmpeg;
          if (typeof FFmpegCtor !== 'function') throw new Error('模块中未找到 FFmpeg 类');
          return createClassWorkerURL(moduleURL).then(function (classWorkerURL) {
            return loadCoreAssets(onStatus).then(function (assets) {
              if (onStatus) {
                onStatus({ stage: '初始化内核', percent: PHASE.LOAD_END - 2, detail: '正在启动视频处理内核…' });
              }
              var instance = new FFmpegCtor();
              return Promise.race([
                instance.load({ coreURL: assets.coreURL, wasmURL: assets.wasmURL, classWorkerURL: classWorkerURL }),
                new Promise(function (_, reject) {
                  setTimeout(function () {
                    reject(new Error('视频内核启动超时（90 秒），可能是浏览器限制或内核文件损坏'));
                  }, LOAD_TIMEOUT_MS);
                }),
              ]).then(function () {
                return instance;
              });
            });
          });
        })
        .catch(function (err) {
          if (err && err.fatal) throw err;
          lastError = err;
          console.warn('[工具] FFmpeg 模块候选失败：', moduleURL, err);
          return tryNext(offset + 1);
        });
    }

    return tryNext(0);
  }

  function onFFmpegStatus(status) {
    if (!status) return;
    if (status.stage) setStage(status.stage);
    if (typeof status.percent === 'number') setPercent(status.percent);
    if (status.detail) setDetail(status.detail);
  }

  function ensureFFmpeg() {
    if (ffmpegInstance) return Promise.resolve(ffmpegInstance);
    if (ffmpegLoading) return ffmpegLoading;
    setStage('加载内核');
    setPercent(0);
    setDetail('正在准备视频处理内核…');
    ffmpegLoading = loadFFmpegInstance(onFFmpegStatus)
      .then(function (instance) {
        ffmpegInstance = instance;
        ffmpegLoading = null;
        bindFFmpegLog(instance);
        return instance;
      })
      .catch(function (err) {
        ffmpegLoading = null;
        throw err;
      });
    return ffmpegLoading;
  }

  function dropFFmpeg() {
    if (ffmpegInstance) {
      try {
        ffmpegInstance.terminate();
      } catch (e) {
        /* ignore */
      }
    }
    ffmpegInstance = null;
    ffmpegLoading = null;
    ffmpegLogBound = false;
  }

  function bindFFmpegLog(instance) {
    if (ffmpegLogBound) return;
    ffmpegLogBound = true;
    instance.on('log', function (e) {
      var message = (e && e.message) || '';
      if (!message.trim()) return;
      var match = message.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
      if (match) {
        var seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
        if (S.currentDuration > 0) {
          var ratio = clamp(seconds / S.currentDuration, 0, 1);
          setPercent(PHASE.LOAD_END + ratio * (PHASE.ENCODE_END - PHASE.LOAD_END));
          setDetail('处理中 ' + formatDuration(seconds) + ' / ' + formatDuration(S.currentDuration));
        }
      }
      setLog(message.trim().slice(0, 160));
    });
  }

  function ffmpegExec(args, durationHint) {
    try { (window.__ffArgs = window.__ffArgs || []).push(args.slice()); } catch (e) { /* debug */ }
    S.currentDuration = durationHint || 0;
    return ensureFFmpeg().then(function (instance) {
      if (S.cancel) throw CancelError();
      return instance.exec(args).then(function (code) {
        if (S.cancel) throw CancelError();
        if (code !== 0) throw new Error('处理失败（内核返回 ' + code + '）');
        return instance;
      });
    });
  }

  function readOutFile(instance, name, mimeType) {
    return Promise.resolve()
      .then(function () {
        return instance.readFile(name);
      })
      .then(function (data) {
        var bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
        var copy = new Uint8Array(bytes.length);
        copy.set(bytes);
        return new Blob([copy], { type: mimeType });
      });
  }

  function cleanupFiles(instance, names) {
    names.forEach(function (name) {
      try {
        instance.deleteFile(name);
      } catch (e) {
        /* ignore */
      }
    });
  }

  /* ------------------ 页面状态与 UI ------------------ */

  var S = {
    files: [],
    outputs: [],
    cancel: false,
    running: false,
    currentDuration: 0,
    dragIndex: -1,
    previewURLs: [],
    statAfter: null,
  };

  var CFG = null;

  function setStage(text) {
    var node = $('stageText');
    if (node) node.textContent = text;
  }

  function setPercent(value) {
    var node = $('percentText');
    var fill = $('progressFill');
    var pct = clamp(Number(value) || 0, 0, 100);
    if (node) node.textContent = pct.toFixed(0) + '%';
    if (fill) fill.style.width = pct.toFixed(1) + '%';
  }

  function setDetail(text) {
    var node = $('progressDetail');
    if (node) node.textContent = text || '';
  }

  function setLog(text) {
    var node = $('logLine');
    if (node) node.textContent = text || '';
  }

  function clearError() {
    var box = $('errorBox');
    if (box) {
      box.classList.add('hidden');
      box.classList.remove('warn');
      box.textContent = '';
    }
  }

  function showError(message, kind) {
    var box = $('errorBox');
    if (!box) return;
    box.textContent = message;
    box.classList.remove('hidden');
    box.classList.toggle('warn', kind === 'warn');
  }

  function showPanel(name) {
    var panels = { file: 'filePanel', progress: 'progressPanel', result: 'resultPanel' };
    Object.keys(panels).forEach(function (key) {
      var node = $(panels[key]);
      if (node) node.classList.toggle('hidden', key !== name);
    });
  }

  function paintRange(input) {
    if (!input) return;
    var min = Number(input.min || 0);
    var max = Number(input.max || 100);
    var value = Number(input.value || 0);
    var pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
    input.style.setProperty('--range-pct', pct.toFixed(2) + '%');
  }

  function revokePreviewURLs() {
    S.previewURLs.forEach(function (url) {
      try {
        URL.revokeObjectURL(url);
      } catch (e) {
        /* ignore */
      }
    });
    S.previewURLs = [];
  }

  /* ------------------ 文件选择与列表 ------------------ */

  function acceptedExts() {
    return (CFG.accept || '').split(',').map(function (item) {
      return item.trim().toLowerCase();
    });
  }

  function validateFile(file) {
    var name = (file.name || '').toLowerCase();
    var exts = acceptedExts().filter(function (ext) {
      return ext.charAt(0) === '.';
    });
    var okExt = exts.some(function (ext) {
      return name.slice(-ext.length) === ext;
    });
    if (!okExt) {
      return '「' + file.name + '」格式不支持，本工具只接受 ' + exts.join(' / ').toUpperCase();
    }
    var limit = CFG.maxBytes || MAX_FILE_BYTES;
    if (file.size > limit) {
      return '「' + file.name + '」体积 ' + formatBytes(file.size) + ' 超过上限 ' + formatBytes(limit);
    }
    return '';
  }

  function addFiles(list) {
    var incoming = Array.prototype.slice.call(list || []);
    if (!incoming.length) return;
    clearError();

    if (!CFG.multiple) {
      incoming = incoming.slice(0, 1);
      S.files = [];
      revokePreviewURLs();
    }

    var problems = [];
    incoming.forEach(function (file) {
      var problem = validateFile(file);
      if (problem) {
        problems.push(problem);
        return;
      }
      var dup = S.files.some(function (f) {
        return f.name === file.name && f.size === file.size;
      });
      if (!dup) S.files.push(file);
    });

    if (CFG.maxFiles && S.files.length > CFG.maxFiles) {
      S.files = S.files.slice(0, CFG.maxFiles);
      problems.push('最多一次处理 ' + CFG.maxFiles + ' 个文件，多余的已忽略');
    }

    if (problems.length) showError(problems.join('；'), 'warn');
    if (!S.files.length) return;

    renderFileList();
    updateRiskNote();
    showPanel('file');
    var panel = $('filePanel');
    if (panel) panel.classList.remove('hidden');
    var startBtn = $('startBtn');
    if (startBtn) startBtn.disabled = false;
    if (CFG.onFiles) CFG.onFiles();
  }

  function renderFileList() {
    var wrap = $('fileList');
    if (!wrap) return;
    wrap.innerHTML = '';

    S.files.forEach(function (file, index) {
      var row = el('div', 'tool-file');
      row.draggable = !!CFG.reorder;
      row.dataset.index = String(index);

      if (CFG.reorder) row.appendChild(el('span', 'tf-handle', '⠿'));
      if (CFG.multiple) row.appendChild(el('span', 'tf-index', String(index + 1)));

      var body = el('div', 'tf-body');
      body.appendChild(el('span', 'tf-name', file.name));
      body.appendChild(el('span', 'tf-meta', formatBytes(file.size)));
      row.appendChild(body);

      if (CFG.reorder && S.files.length > 1) {
        var up = el('button', 'tf-move', '↑');
        up.type = 'button';
        up.title = '上移';
        up.addEventListener('click', function () {
          if (index === 0) return;
          moveFile(index, index - 1);
        });
        var down = el('button', 'tf-move', '↓');
        down.type = 'button';
        down.title = '下移';
        down.addEventListener('click', function () {
          if (index === S.files.length - 1) return;
          moveFile(index, index + 1);
        });
        row.appendChild(up);
        row.appendChild(down);
      }

      var remove = el('button', 'icon-btn', '×');
      remove.type = 'button';
      remove.title = '移除';
      remove.setAttribute('aria-label', '移除 ' + file.name);
      remove.addEventListener('click', function () {
        S.files.splice(index, 1);
        if (!S.files.length) {
          resetToEmpty();
          return;
        }
        renderFileList();
        updateRiskNote();
        if (CFG.onFiles) CFG.onFiles();
      });
      row.appendChild(remove);

      if (CFG.reorder) {
        row.addEventListener('dragstart', function (event) {
          S.dragIndex = index;
          row.classList.add('dragging');
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'move';
            try {
              event.dataTransfer.setData('text/plain', String(index));
            } catch (e) {
              /* ignore */
            }
          }
        });
        row.addEventListener('dragend', function () {
          S.dragIndex = -1;
          row.classList.remove('dragging');
        });
        row.addEventListener('dragover', function (event) {
          event.preventDefault();
          row.classList.add('dragover');
        });
        row.addEventListener('dragleave', function () {
          row.classList.remove('dragover');
        });
        row.addEventListener('drop', function (event) {
          event.preventDefault();
          event.stopPropagation();
          row.classList.remove('dragover');
          if (S.dragIndex < 0 || S.dragIndex === index) return;
          moveFile(S.dragIndex, index);
          S.dragIndex = -1;
        });
      }

      wrap.appendChild(row);
    });

    var summary = $('fileSummary');
    if (summary) {
      var total = S.files.reduce(function (sum, f) {
        return sum + f.size;
      }, 0);
      summary.textContent = '已选择 ' + S.files.length + ' 个文件 · 合计 ' + formatBytes(total);
    }
  }

  function moveFile(from, to) {
    if (from === to || from < 0 || to < 0 || from >= S.files.length || to >= S.files.length) return;
    var item = S.files.splice(from, 1)[0];
    S.files.splice(to, 0, item);
    renderFileList();
    if (CFG.onFiles) CFG.onFiles();
  }

  function resetToEmpty() {
    S.files = [];
    S.outputs = [];
    S.cancel = false;
    revokePreviewURLs();
    var wrap = $('fileList');
    if (wrap) wrap.innerHTML = '';
    var summary = $('fileSummary');
    if (summary) summary.textContent = '';
    var panel = $('filePanel');
    if (panel) panel.classList.add('hidden');
    showPanel('none');
    var startBtn = $('startBtn');
    if (startBtn) startBtn.disabled = true;
    clearError();
    setLog('');
    if (CFG.onReset) CFG.onReset();
  }

  function updateRiskNote() {
    var note = $('riskNote');
    if (!note) return;
    var total = S.files.reduce(function (sum, f) {
      return sum + f.size;
    }, 0);
    var messages = [];
    if (CFG.riskNote && S.files.length) messages.push(CFG.riskNote);
    if (total > BIG_FILE_BYTES) {
      messages.push('本次合计 ' + formatBytes(total) + '，浏览器内存占用会明显升高：建议分批次处理，处理过程中不要切换到其它标签页。');
    }
    if (S.files.length > 6) {
      messages.push('共 ' + S.files.length + ' 个文件，将串行处理（一次一个），总耗时较长。');
    }
    note.innerHTML = '';
    if (!messages.length) {
      note.classList.add('hidden');
      return;
    }
    messages.forEach(function (message) {
      var p = el('p', null, message);
      p.style.margin = '0';
      note.appendChild(p);
    });
    note.classList.remove('hidden');
  }

  /* ------------------ 结果区 ------------------ */

  function pushOutput(name, blob) {
    var url = URL.createObjectURL(blob);
    var item = { name: name, blob: blob, url: url, size: blob.size };
    S.outputs.push(item);
    return item;
  }

  function renderResults(beforeBytes, afterOverride) {
    var list = $('resultList');
    if (list) {
      list.innerHTML = '';
      S.outputs.forEach(function (item) {
        var row = el('div', 'result-item');
        row.appendChild(el('span', 'ri-name', item.name));
        row.appendChild(el('span', 'ri-size', formatBytes(item.size)));
        var link = document.createElement('a');
        link.href = item.url;
        link.download = item.name;
        link.textContent = '下载';
        row.appendChild(link);
        list.appendChild(row);
      });
    }

    var afterBytes = typeof afterOverride === 'number'
      ? afterOverride
      : (typeof S.statAfter === 'number'
          ? S.statAfter
          : S.outputs.reduce(function (sum, item) {
              return sum + item.size;
            }, 0));

    var beforeNode = $('beforeSize');
    var afterNode = $('afterSize');
    var ratioNode = $('savedRatio');
    if (beforeNode) beforeNode.textContent = formatBytes(beforeBytes);
    if (afterNode) afterNode.textContent = formatBytes(afterBytes);
    if (ratioNode) {
      if (!beforeBytes) {
        ratioNode.textContent = '—';
      } else {
        var diff = ((afterBytes - beforeBytes) / beforeBytes) * 100;
        ratioNode.textContent = (diff > 0 ? '+' : '') + diff.toFixed(1) + '%';
        ratioNode.style.color = diff > 0 ? '#b45309' : '';
      }
    }

    var headTitle = $('resultTitle');
    if (headTitle) headTitle.textContent = CFG.resultTitle || '处理完成';
    var resultCount = $('resultCount');
    if (resultCount) resultCount.textContent = S.outputs.length + ' 个文件';

    var downloadBtn = $('downloadBtn');
    var downloadAllBtn = $('downloadAllBtn');
    if (downloadBtn) {
      if (S.outputs.length >= 1) {
        downloadBtn.href = S.outputs[0].url;
        downloadBtn.download = S.outputs[0].name;
        downloadBtn.textContent = S.outputs.length > 1 ? '下载第 1 个' : '下载文件';
        downloadBtn.classList.remove('hidden');
      } else {
        downloadBtn.classList.add('hidden');
      }
    }
    if (downloadAllBtn) downloadAllBtn.classList.toggle('hidden', S.outputs.length < 2);
  }

  function downloadAll() {
    S.outputs.forEach(function (item, index) {
      setTimeout(function () {
        var link = document.createElement('a');
        link.href = item.url;
        link.download = item.name;
        document.body.appendChild(link);
        link.click();
        link.remove();
      }, index * 350);
    });
  }

  /* ------------------ 通用流程 ------------------ */

  function mediaDuration(file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var video = document.createElement('video');
      video.preload = 'metadata';
      var settled = false;
      function finish(value) {
        if (settled) return;
        settled = true;
        URL.revokeObjectURL(url);
        resolve(value);
      }
      video.onloadedmetadata = function () {
        finish({
          duration: isFinite(video.duration) ? video.duration : 0,
          width: video.videoWidth,
          height: video.videoHeight,
        });
      };
      video.onerror = function () {
        finish({ duration: 0, width: 0, height: 0 });
      };
      setTimeout(function () {
        finish({
          duration: isFinite(video.duration) ? video.duration : 0,
          width: video.videoWidth,
          height: video.videoHeight,
        });
      }, 8000);
      video.src = url;
    });
  }

  function blobDuration(blob) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(blob);
      var video = document.createElement('video');
      video.preload = 'metadata';
      var settled = false;
      function finish(value) {
        if (settled) return;
        settled = true;
        URL.revokeObjectURL(url);
        resolve(value);
      }
      video.onloadedmetadata = function () {
        finish(isFinite(video.duration) ? video.duration : 0);
      };
      video.onerror = function () {
        finish(0);
      };
      setTimeout(function () {
        finish(isFinite(video.duration) ? video.duration : 0);
      }, 8000);
      video.src = url;
    });
  }

  async function startRun() {
    if (S.running || !S.files.length) return;
    clearError();
    S.outputs.forEach(function (item) {
      try {
        URL.revokeObjectURL(item.url);
      } catch (e) {
        /* ignore */
      }
    });
    S.outputs = [];
    S.statAfter = null;
    S.cancel = false;
    S.running = true;
    var startBtn = $('startBtn');
    if (startBtn) startBtn.disabled = true;
    showPanel('progress');
    setStage('准备中');
    setPercent(0);
    setDetail('正在读取文件…');
    setLog('');

    var totalBefore = S.files.reduce(function (sum, f) {
      return sum + f.size;
    }, 0);

    // 隐私埋点：仅记录工具 slug、扩展名、大小区间、结果与耗时
    var trackCtx = window.MarvisAnalytics ? window.MarvisAnalytics.jobStart({
      tool: (document.body.getAttribute('data-tool') || 'unknown'),
      page: 'tools',
      files: S.files
    }) : null;

    try {
      await CFG.run();
      if (S.cancel) throw CancelError();
      setStage('完成');
      setPercent(PHASE.DONE);
      setDetail('全部处理完成');
      renderResults(totalBefore);
      showPanel('result');
      if (trackCtx) window.MarvisAnalytics.jobEnd(trackCtx, 'success', null, { outBytes: S.statAfter });
    } catch (err) {
      if ((err && (err.cancelled || err.name === 'CancelError')) || S.cancel) {
        clearError();
        showPanel('file');
        setStage('已取消');
        setDetail('');
        setLog('');
        if (trackCtx) window.MarvisAnalytics.jobEnd(trackCtx, 'cancel');
      } else {
        var message = (err && err.message) || String(err);
        if (trackCtx) window.MarvisAnalytics.jobEnd(trackCtx, 'fail', err);
        showError('处理失败：' + message);
        showPanel('file');
        setStage('处理失败');
        setDetail('');
      }
    } finally {
      S.running = false;
      S.cancel = false;
      setLog('');
      var btn = $('startBtn');
      if (btn) btn.disabled = S.files.length === 0;
      var cancelBtn = $('cancelBtn');
      if (cancelBtn) cancelBtn.classList.remove('hidden');
    }
  }

  function checkCancel() {
    if (S.cancel) throw CancelError();
  }

  async function zipOutputs(entries, zipName, progressLabel) {
    var JSZip = await loadJSZip();
    var zip = new JSZip();
    entries.forEach(function (entry) {
      zip.file(entry.name, entry.blob);
    });
    var blob = await zip.generateAsync(
      { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
      function (meta) {
        setDetail((progressLabel || '正在打包 ZIP') + ' ' + meta.percent.toFixed(0) + '%');
      }
    );
    return pushOutput(zipName, blob);
  }

  /* =========================================================
   * 工具 1 · 视频裁剪 (video-trim)
   * ========================================================= */

  var trim = { duration: 0, start: 0, end: 0, previewURL: '' };

  function initTimeline(duration) {
    var track = $('tlTrack');
    if (!track) return;
    trim.duration = duration;

    if (trim.bound) {
      trim.start = 0;
      trim.end = duration;
      trim.active = null;
      renderTicks(duration);
      syncTrimUI();
      return;
    }
    trim.bound = true;

    track.addEventListener('pointerdown', function (event) {
      var handle = event.target.closest('.tl-handle');
      if (handle) {
        startDrag(handle.dataset.handle, event);
        return;
      }
      var rect = track.getBoundingClientRect();
      var ratio = clamp((event.clientX - rect.left) / rect.width, 0, 1);
      var seconds = ratio * trim.duration;
      if (Math.abs(seconds - trim.start) <= Math.abs(seconds - trim.end)) {
        setStart(seconds);
      } else {
        setEnd(seconds);
      }
    });

    function startDrag(which, event) {
      event.preventDefault();
      var rect = track.getBoundingClientRect();
      var move = function (e) {
        var ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
        var seconds = ratio * trim.duration;
        if (which === 'start') setStart(seconds);
        else setEnd(seconds);
      };
      var up = function () {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    }

    document.querySelectorAll('.tl-handle').forEach(function (handle) {
      handle.addEventListener('pointerdown', function (event) {
        event.stopPropagation();
        startDrag(handle.dataset.handle, event);
      });
    });

    renderTicks(duration);
    setStart(0);
    setEnd(duration);
  }

  function renderTicks(duration) {
    var wrap = $('tlTicks');
    if (!wrap) return;
    wrap.innerHTML = '';
    var steps = 6;
    for (var i = 0; i <= steps; i += 1) {
      var pct = (i / steps) * 100;
      var span = el('span', 'tl-tick', formatDuration((duration * i) / steps));
      span.style.left = pct + '%';
      wrap.appendChild(span);
    }
  }

  function setStart(seconds) {
    var value = clamp(seconds, 0, Math.max(0, trim.duration - 0.1));
    if (trim.end && value > trim.end - 0.1) {
      value = Math.max(0, trim.end - 0.1);
    }
    trim.start = value;
    syncTrimUI();
  }

  function setEnd(seconds) {
    var value = clamp(seconds, trim.start + 0.1, trim.duration);
    trim.end = value;
    syncTrimUI();
  }

  function syncTrimUI() {
    var startInput = $('trimStartInput');
    var endInput = $('trimEndInput');
    if (startInput && document.activeElement !== startInput) startInput.value = trim.start.toFixed(2);
    if (endInput && document.activeElement !== endInput) endInput.value = trim.end.toFixed(2);

    var total = trim.duration || 1;
    var startPct = (trim.start / total) * 100;
    var endPct = (trim.end / total) * 100;
    var fill = document.querySelector('.tl-range');
    if (fill) {
      fill.style.left = startPct + '%';
      fill.style.width = Math.max(0, endPct - startPct) + '%';
    }
    var handleStart = document.querySelector('.tl-handle[data-handle="start"]');
    var handleEnd = document.querySelector('.tl-handle[data-handle="end"]');
    if (handleStart) handleStart.style.left = startPct + '%';
    if (handleEnd) handleEnd.style.left = endPct + '%';

    var label = $('trimRangeLabel');
    if (label) {
      label.textContent =
        '已选区间 ' + formatTimecode(trim.start) + ' → ' + formatTimecode(trim.end) + '（时长 ' + (trim.end - trim.start).toFixed(2) + ' 秒）';
    }
  }

  function bindTrimInputs() {
    var startInput = $('trimStartInput');
    var endInput = $('trimEndInput');
    if (startInput) {
      startInput.addEventListener('input', function () {
        applyTimeInput(startInput, 'start');
      });
    }
    if (endInput) {
      endInput.addEventListener('input', function () {
        applyTimeInput(endInput, 'end');
      });
    }

    var playBtn = $('trimPlayBtn');
    if (playBtn) {
      playBtn.addEventListener('click', function () {
        var video = $('trimPreview');
        if (!video) return;
        if (video.paused) {
          video.currentTime = trim.start;
          video.play().catch(function () {
            /* ignore */
          });
          playBtn.textContent = '暂停预览';
        } else {
          video.pause();
          playBtn.textContent = '播放选区';
        }
      });
    }

    var video = $('trimPreview');
    if (video) {
      video.addEventListener('timeupdate', function () {
        if (video.currentTime >= trim.end) {
          video.pause();
          video.currentTime = trim.start;
          var play = $('trimPlayBtn');
          if (play) play.textContent = '播放选区';
        }
      });
    }
  }

  function applyTimeInput(input, which) {
    var seconds = parseTimecode(input.value);
    if (seconds === null) {
      input.classList.add('input-invalid');
      showError('时间格式不正确，请使用 秒 或 分:秒（如 12.5 或 01:12.5）', 'warn');
      return;
    }
    input.classList.remove('input-invalid');
    clearError();
    if (which === 'start') {
      setStart(seconds);
      if (trim.start !== clamp(seconds, 0, Math.max(0, trim.end - 0.1))) {
        showError('起始时间不能晚于结束时间，已自动贴合到结束前 0.1 秒', 'warn');
      }
    } else {
      setEnd(seconds);
      if (trim.end !== clamp(seconds, trim.start + 0.1, trim.duration)) {
        showError('结束时间不能早于起始时间，已自动贴合到起始后 0.1 秒', 'warn');
      }
    }
  }

  function registerTrim() {
    return {
      slug: 'video-trim',
      icon: '✂️',
      title: '视频裁剪',
      desc: '设定起止时间，精准截取视频片段（时间轴拖动 + 精确输入双入口）。',
      accept: '.mp4,.mov,.mkv,.webm,.avi,.m4v,.ogv,.flv',
      support: 'MP4 / MOV / MKV / WEBM / AVI',
      maxBytes: MAX_FILE_BYTES,
      multiple: false,
      resultTitle: '裁剪完成',
      tip: '裁剪只截取选中的时间区间，不改变分辨率与画面比例。',
      riskNote: '视频处理在浏览器本地完成，文件不会上传；裁剪过程中请不要关闭页面。',

      run: async function () {
        var file = S.files[0];
        var meta = await mediaDuration(file);
        if (!meta.duration) {
          throw new Error('无法读取视频时长，请确认文件是完整可播放的视频。');
        }
        if (trim.duration && Math.abs(meta.duration - trim.duration) > 0.5) {
          setStart(Math.min(trim.start, meta.duration - 0.1));
          setEnd(Math.min(trim.end, meta.duration));
        }
        var duration = trim.end - trim.start;
        if (!(duration > 0.05)) throw new Error('选中区间过短，请至少选择 0.1 秒。');

        var instance = await ensureFFmpeg();
        checkCancel();

        var parts = splitName(file.name);
        var inputName = 'trim_in.' + (parts.ext || 'mp4');
        var actionNode = $('trimAction');
        var action = (actionNode && actionNode.value === 'reencode') ? 'reencode' : 'copy';
        var span = Math.max(0.05, trim.end - trim.start);
        var args;
        if (action === 'copy') {
          /* 流复制：时间参数放输入侧，快速定位（受关键帧限制） */
          args = ['-ss', trim.start.toFixed(3), '-t', span.toFixed(3), '-i', inputName];
        } else {
          /* 重编码：用 -ss + -t（时长）而非 -to，ffmpeg.wasm 下时长最稳 */
          args = ['-i', inputName, '-ss', trim.start.toFixed(3), '-t', span.toFixed(3)];
        }

        [['-map', '0:v:0'], ['-map', '0:a:0?']].forEach(function (pair) {
          args.push(pair[0], pair[1]);
        });

        if (action === 'copy') {
          args.push('-c', 'copy', '-avoid_negative_ts', 'make_zero');
        } else {
          args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-b:a', '192k');
        }
        var outName = 'trim_out.mp4';
        args.push('-movflags', '+faststart', '-y', outName);

        setStage('裁剪中');
        await instance.writeFile(inputName, new Uint8Array(await file.arrayBuffer()));
        checkCancel();
        await ffmpegExec(args, duration);
        var blob = await readOutFile(instance, outName, 'video/mp4');
        cleanupFiles(instance, [inputName, outName]);
        checkCancel();

        if (action === 'copy') {
          var actualCopy = await blobDuration(blob);
          if (actualCopy && Math.abs(actualCopy - span) > 0.25) {
            showError(
              '流复制受关键帧限制，实际截取 ' + actualCopy.toFixed(2) + ' 秒（目标 ' + span.toFixed(2) +
              ' 秒）。需要精确时长请把「编码方式」切换为「重编码」。',
              'warn'
            );
          }
        }

        if (Math.abs(trim.start) < 0.02) {
          setStage('校验输出');
          var actual = await blobDuration(blob);
          if (actual && Math.abs(actual - duration) > Math.max(1.2, duration * 0.2)) {
            setPercent(6);
            setDetail('时间轴精度不足，改用重编码补算…');
            var names = ['trim_in2.' + (parts.ext || 'mp4'), 'trim_out2.mp4'];
            await instance.writeFile(names[0], new Uint8Array(await file.arrayBuffer()));
            await ffmpegExec(
              ['-i', names[0], '-ss', trim.start.toFixed(3), '-t', span.toFixed(3), '-map', '0:v:0', '-map', '0:a:0?',
                '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-y', names[1]],
              duration
            );
            blob = await readOutFile(instance, names[1], 'video/mp4');
            cleanupFiles(instance, names);
          }
        }

        pushOutput(parts.base + '_trim.mp4', blob);
      },
    };
  }

  /* =========================================================
   * 工具 2 · 提取封面 / 转图片 (video-to-image)
   * ========================================================= */

  var frame = { duration: 0, seek: 0, grab: null };

  function registerFrame() {
    return {
      slug: 'video-to-image',
      icon: '🖼️',
      title: '提取封面 / 转图片',
      desc: '从视频抓取指定时间点的单帧，或按间隔抽帧批量导出 ZIP。',
      accept: '.mp4,.mov,.mkv,.webm,.avi,.m4v',
      support: 'MP4 / MOV / MKV / WEBM / AVI',
      maxBytes: MAX_FILE_BYTES,
      multiple: false,
      resultTitle: '导出完成',
      tip: '单帧导出走浏览器原生解码，速度快、不消耗内核；批量抽帧走视频内核，精度更高。',
      riskNote: '视频只在本地解码，不会上传。',

      init: function () {
        var mode = $('frameMode');
        var intervalWrap = $('frameIntervalWrap');
        var intervalSelect = $('frameInterval');
        if (mode) {
          mode.addEventListener('change', function () {
            var interval = mode.value !== 'single';
            if (intervalWrap) intervalWrap.classList.toggle('hidden', !interval);
            if (intervalSelect && interval) intervalSelect.value = mode.value;
          });
        }
        frame.grab = createFrameGrabber();
      },

      onFiles: function () {
        var file = S.files[0];
        var grabber = frame.grab;
        if (!file || !grabber) return;
        grabber.load(file).then(function (info) {
          frame.duration = info.duration || 0;
          frame.interval = info.interval || 1;
          var durationNode = $('frameDuration');
          if (durationNode) durationNode.textContent = formatDuration(frame.duration) + '（' + frame.duration.toFixed(2) + ' 秒）';
          var preview = $('framePreview');
          if (preview && info.canvas) {
            preview.innerHTML = '';
            info.canvas.style.width = '100%';
            preview.appendChild(info.canvas);
          }
          var slider = $('frameSlider');
          if (slider && frame.duration) {
            slider.max = String(frame.duration.toFixed(2));
            slider.value = '0';
            paintRange(slider);
          }
        });
      },

      onReset: function () {
        frame.duration = 0;
        var preview = $('framePreview');
        if (preview) preview.innerHTML = '';
        var durationNode = $('frameDuration');
        if (durationNode) durationNode.textContent = '—';
      },

      run: async function () {
        var file = S.files[0];
        var grabber = frame.grab;
        if (!grabber) throw new Error('页面初始化异常，请刷新重试。');

        var info = await grabber.load(file);
        var duration = info.duration || 0;
        if (!duration) throw new Error('无法读取视频时长，请确认文件可正常播放。');

        var format = ($('frameFormat') && $('frameFormat').value) || 'jpg';
        var quality = clamp(Number(($('frameQuality') && $('frameQuality').value) || 0.92), 0.1, 1);
        var mime = format === 'png' ? 'image/png' : 'image/jpeg';
        var ext = format === 'png' ? 'png' : 'jpg';
        var parts = splitName(file.name);
        var mode = ($('frameMode') && $('frameMode').value) || 'single';

        if (mode === 'single') {
          var slider = $('frameSlider');
          var seconds = slider ? Number(slider.value) : frame.seek;
          seconds = clamp(seconds, 0, Math.max(0, duration - 0.05));
          setStage('抓取单帧');
          setPercent(20);
          setDetail('正在抓取第 ' + seconds.toFixed(2) + ' 秒画面…');
          var canvas = await grabber.capture(seconds);
          checkCancel();
          setPercent(70);
          var blob = await canvasToBlob(canvas, mime, quality);
          var name = parts.base + '_t' + seconds.toFixed(2).replace(/\.?0+$/, '') + 's.' + ext;
          pushOutput(name, blob);
          setPercent(PHASE.ENCODE_END);
          return;
        }

        var intervalNode = $('frameInterval');
        var interval = clamp(Number((intervalNode && intervalNode.value) || info.interval || 1), 0.1, 60);
        var total = Math.min(Math.floor(duration / interval + 1e-6), 300);
        if (total < 1) throw new Error('视频太短，无法按当前间隔抽帧。');

        setStage('抽帧中');
        setPercent(2);
        setDetail('共 ' + total + ' 帧待导出，准备中…');
        var entries = [];
        for (var i = 0; i < total; i += 1) {
          checkCancel();
          var time = clamp(i * interval, 0, Math.max(0, duration - 0.05));
          var canvasFrame = await grabber.capture(time);
          var frameBlob = await canvasToBlob(canvasFrame, mime, quality);
          checkCancel();
          entries.push({
            name: parts.base + '_frame' + String(i + 1).padStart(3, '0') + '.' + ext,
            blob: frameBlob,
          });
          setPercent(2 + ((i + 1) / total) * (PHASE.ENCODE_END - 4));
          setDetail('第 ' + (i + 1) + ' / 共 ' + total + ' 帧');
        }
        setStage('打包 ZIP');
        await zipOutputs(entries, parts.base + '_frames.zip', '正在打包 ' + entries.length + ' 帧');
      },
    };
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(
        function (blob) {
          if (!blob) {
            reject(new Error('画面导出失败，可能是画布尺寸过大或浏览器拒绝导出该格式'));
            return;
          }
          resolve(blob);
        },
        mime,
        quality
      );
    });
  }

  function createFrameGrabber() {
    var video = document.createElement('video');
    video.playsInline = true;
    video.muted = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';
    var currentURL = '';
    var ready = null;
    var loaded = null;

    function readyPromise() {
      if (ready) return ready;
      ready = new Promise(function (resolve, reject) {
        var settled = false;
        var timer = setTimeout(function () {
          if (settled) return;
          settled = true;
          reject(new Error('视频解码超时，请尝试更短的视频或改用 MP4(H.264) 格式'));
        }, 15000);
        video.addEventListener('loadedmetadata', function () {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          var estimate = 0;
          try {
            if (video.seekable && video.seekable.length && video.duration) {
              var last = video.seekable.end(video.seekable.length - 1);
              if (last && isFinite(last)) estimate = last;
            }
          } catch (e) {
            estimate = 0;
          }
          resolve({
            duration: video.duration && isFinite(video.duration) ? video.duration : estimate,
            interval: inferInterval(video.duration),
          });
        });
        video.addEventListener('error', function () {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(new Error('浏览器无法解码该视频（部分编码如 HEVC 不被支持），请转换为 MP4(H.264) 后重试'));
        });
      });
      return ready;
    }

    function inferInterval(duration) {
      if (!duration || !isFinite(duration)) return 1;
      if (duration <= 12) return 0.5;
      if (duration <= 60) return 1;
      if (duration <= 300) return 5;
      return 10;
    }

    function seek(time) {
      return new Promise(function (resolve, reject) {
        var settled = false;
        var timer = setTimeout(function () {
          if (settled) return;
          settled = true;
          reject(new Error('定位视频时间点超时'));
        }, 8000);
        function onSeeked() {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          video.removeEventListener('seeked', onSeeked);
          resolve();
        }
        video.addEventListener('seeked', onSeeked);
        video.currentTime = time;
      });
    }

    function capture(time) {
      return readyPromise()
        .then(function () {
          return seek(time);
        })
        .then(function () {
          var width = video.videoWidth || 0;
          var height = video.videoHeight || 0;
          if (!width || !height) throw new Error('无法读取视频分辨率');
          var scale = Math.min(1, 1920 / Math.max(width, height));
          var canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
          var ctx = canvas.getContext('2d');
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          return canvas;
        });
    }

    return {
      load: function (file) {
        if (loaded === file && ready) return readyPromise();
        loaded = file;
        ready = null;
        if (currentURL) URL.revokeObjectURL(currentURL);
        currentURL = URL.createObjectURL(file);
        video.src = currentURL;
        video.load();
        return readyPromise();
      },
      capture: capture,
      preview: function () {
        return video;
      },
    };
  }

  /* =========================================================
   * 工具 3 · 变速与静音 (video-speed)
   * ========================================================= */

  function atempoChain(speed) {
    var chain = [];
    var remain = speed;
    while (remain > 2) {
      chain.push(2);
      remain = remain / 2;
    }
    while (remain < 0.5) {
      chain.push(0.5);
      remain = remain / 0.5;
    }
    chain.push(Number(remain.toFixed(4)));
    return chain.map(function (v) {
      return 'atempo=' + v;
    });
  }

  function registerSpeed() {
    return {
      slug: 'video-speed',
      icon: '⏩',
      title: '变速与静音',
      desc: '0.5x–2x 常用倍速或自定义 0.25–4x，音调保持不变；也可移除音轨或仅导出音频。',
      accept: '.mp4,.mov,.mkv,.webm,.avi,.m4v',
      support: 'MP4 / MOV / MKV / WEBM / AVI',
      maxBytes: MAX_FILE_BYTES,
      multiple: false,
      resultTitle: '变速完成',
      tip: '变速采用 atempo 链式拼接，倍速超过 2x 会自动拆成多级处理，音调不变。',
      riskNote: '变速需要重新编码，文件越大耗时越长；处理期间请勿关闭页面。',

      init: function () {
        var custom = $('speedCustom');
        var preset = $('speedPreset');
        var chipWrap = document.querySelector('.speed-chips');
        if (custom) {
          custom.addEventListener('input', function () {
            var value = Number(custom.value);
            if (!isFinite(value)) return;
            var label = $('speedActive');
            if (label) label.textContent = value.toFixed(2) + 'x';
            paintRange(custom);
          });
        }
        if (chipWrap) {
          chipWrap.addEventListener('click', function (event) {
            var chip = event.target.closest('.speed-chip');
            if (!chip) return;
            chipWrap.querySelectorAll('.speed-chip').forEach(function (node) {
              node.classList.remove('active');
            });
            chip.classList.add('active');
            if (custom) custom.value = chip.dataset.speed;
            var label = $('speedActive');
            if (label) label.textContent = Number(chip.dataset.speed).toFixed(2) + 'x';
            paintRange(custom);
          });
        }
        if (preset) {
          preset.addEventListener('change', function () {
            var customWrap = $('speedCustomWrap');
            if (customWrap) customWrap.classList.toggle('hidden', preset.value !== 'custom');
          });
        }
      },

      run: async function () {
        var file = S.files[0];
        var presetNode = $('speedPreset');
        var custom = $('speedCustom');
        var speed;
        if (presetNode) {
          speed = presetNode.value === 'custom' ? Number(custom && custom.value) : Number(presetNode.value);
        } else {
          speed = Number(custom && custom.value);
        }
        if (!isFinite(speed) || speed < 0.25 || speed > 4) {
          throw new Error('倍速需在 0.25x–4x 之间。');
        }
        var audioMode = ($('audioMode') && $('audioMode').value) || 'keep';
        var outFormat = ($('speedFormat') && $('speedFormat').value) || 'mp4';

        var meta = await mediaDuration(file);
        if (!meta.duration) throw new Error('无法读取视频时长，请确认文件可正常播放。');
        var estimate = meta.duration / speed;

        var instance = await ensureFFmpeg();
        checkCancel();

        var parts = splitName(file.name);
        var inputName = 'spd_in.' + (parts.ext || 'mp4');
        setStage('读取文件');
        await instance.writeFile(inputName, new Uint8Array(await file.arrayBuffer()));
        checkCancel();

        var args = ['-i', inputName];

        if (audioMode === 'mute') {
          args.push('-an');
        }

        if (outFormat === 'audio') {
          var audioArgs = ['-i', inputName, '-vn'];
          if (audioMode === 'mute') throw new Error('已选择移除音轨，无法同时「仅保留音频」，请调整选项。');
          var audioName = 'spd_out.mp3';
          audioArgs.push('-c:a', 'libmp3lame', '-b:a', '192k');
          if (speed !== 1) {
            audioArgs.push('-filter:a', atempoChain(speed).join(','));
          }
          audioArgs.push('-y', audioName);
          setStage('导出音频');
          await ffmpegExec(audioArgs, meta.duration);
          var audioBlob = await readOutFile(instance, audioName, 'audio/mpeg');
          cleanupFiles(instance, [inputName, audioName]);
          checkCancel();
          pushOutput(parts.base + '_' + speed + 'x.mp3', audioBlob);
          return;
        }

        var outName = 'spd_out.mp4';
        var videoChain = 'setpts=PTS/' + speed;
        if (speed !== 1) args.push('-filter:v', videoChain);
        if (audioMode !== 'mute' && speed !== 1) {
          args.push('-filter:a', atempoChain(speed).join(','));
        }
        args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23');
        if (audioMode !== 'mute') args.push('-c:a', 'aac', '-b:a', '192k');
        args.push('-movflags', '+faststart', '-y', outName);

        setStage('变速处理中');
        await ffmpegExec(args, estimate);
        var blob = await readOutFile(instance, outName, 'video/mp4');
        cleanupFiles(instance, [inputName, outName]);
        checkCancel();

        var suffix = audioMode === 'mute' ? '_mute' : '';
        pushOutput(parts.base + '_' + speed + 'x' + suffix + '.mp4', blob);
      },
    };
  }

  /* =========================================================
   * 工具 4 · 视频合并 (video-merge)
   * ========================================================= */

  function hasAudioStream(instance, name) {
    return instance
      .exec(['-hide_banner', '-i', name, '-map', '0:a:0', '-c', 'copy', '-f', 'null', '-'])
      .then(function (code) {
        return code === 0;
      })
      .catch(function () {
        return false;
      });
  }

  function registerMerge() {
    return {
      slug: 'video-merge',
      icon: '🔗',
      title: '视频合并',
      desc: '一次上传多个视频，拖动排序后按顺序拼接为一个 MP4。',
      accept: '.mp4,.mov,.mkv,.webm,.avi,.m4v',
      support: 'MP4 / MOV / MKV / WEBM / AVI',
      maxBytes: 600 * 1024 * 1024,
      maxFiles: 20,
      multiple: true,
      reorder: true,
      resultTitle: '合并完成',
      tip: '源文件分辨率与编码一致时直接无损拼接（速度快）；不一致时自动逐段重编码统一规格。',
      riskNote: '多文件合并需要把全部视频读入浏览器内存，文件越多越容易触发内存不足；建议单次合计不超过 600 MB。',

      run: async function () {
        if (S.files.length < 2) throw new Error('至少需要 2 个视频才能合并。');

        var metas = [];
        for (var i = 0; i < S.files.length; i += 1) {
          setStage('读取信息');
          setPercent(2 + (i / S.files.length) * 6);
          setDetail('正在读取第 ' + (i + 1) + ' / 共 ' + S.files.length + ' 个视频信息…');
          var meta = await mediaDuration(S.files[i]);
          if (!meta.duration) throw new Error('「' + S.files[i].name + '」无法读取时长，可能不是有效的视频文件。');
          metas.push(meta);
        }
        var totalDuration = metas.reduce(function (sum, m) {
          return sum + m.duration;
        }, 0);

        var sameSize = metas.every(function (m) {
          return m.width === metas[0].width && m.height === metas[0].height;
        });
        var sameExt = S.files.every(function (f) {
          return splitName(f.name).ext === splitName(S.files[0].name).ext;
        });
        S.reencodeMerge = !(sameSize && sameExt);

        var instance = await ensureFFmpeg();
        checkCancel();

        var prepare = [];
        for (var j = 0; j < S.files.length; j += 1) {
          checkCancel();
          setStage('读取文件');
          setDetail('正在加载第 ' + (j + 1) + ' / 共 ' + S.files.length + ' 个文件…');
          var partsJ = splitName(S.files[j].name);
          var nameJ = 'mrg_in' + j + '.' + (partsJ.ext || 'mp4');
          await instance.writeFile(nameJ, new Uint8Array(await S.files[j].arrayBuffer()));
          prepare.push(nameJ);
        }

        var targetWidth = metas[0].width || 1280;
        var targetHeight = metas[0].height || 720;
        var normalized = [];

        if (!S.reencodeMerge) {
          var listText = prepare.map(function (name) {
            return "file '" + name + "'";
          }).join('\n');
          await instance.writeFile('mrg_list.txt', new TextEncoder().encode(listText));
          setStage('无损拼接');
          try {
            await ffmpegExec(
              ['-f', 'concat', '-safe', '0', '-i', 'mrg_list.txt', '-c', 'copy', '-movflags', '+faststart', '-y', 'mrg_out.mp4'],
              totalDuration
            );
            var copyBlob = await readOutFile(instance, 'mrg_out.mp4', 'video/mp4');
            var copyDuration = await blobDuration(copyBlob);
            if (copyDuration && Math.abs(copyDuration - totalDuration) > Math.max(1.5, totalDuration * 0.15)) {
              throw new Error('无损拼接时长异常，改为重编码');
            }
            cleanupFiles(instance, prepare.concat(['mrg_list.txt', 'mrg_out.mp4']));
            checkCancel();
            pushOutput('merged.mp4', copyBlob);
            return;
          } catch (err) {
            if (err && (err.cancelled || err.name === 'CancelError')) throw err;
            console.warn('[合并] 无损拼接失败，改为重编码：', err);
            S.reencodeMerge = true;
            cleanupFiles(instance, ['mrg_out.mp4']);
          }
        }

        setStage('统一规格重编码');
        for (var k = 0; k < prepare.length; k += 1) {
          checkCancel();
          var source = prepare[k];
          var durationK = metas[k].duration;
          var hasAudio = await hasAudioStream(instance, source);
          var normName = 'mrg_n' + k + '.mp4';
          var basePct = 8 + (k / prepare.length) * 80;
          setPercent(basePct);
          setDetail('统一规格处理 第 ' + (k + 1) + ' / 共 ' + prepare.length + ' 个');
          var normArgs = ['-i', source];
          if (!hasAudio) {
            normArgs.push('-f', 'lavfi', '-t', durationK.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
          }
          normArgs.push(
            '-filter:v',
            'scale=' + targetWidth + ':' + targetHeight + ':force_original_aspect_ratio=decrease,' +
              'pad=' + targetWidth + ':' + targetHeight + ':(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30'
          );
          normArgs.push('-map', '0:v:0');
          normArgs.push('-map', hasAudio ? '0:a:0' : '1:a:0');
          normArgs.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-b:a', '160k', '-ar', '44100');
          normArgs.push('-movflags', '+faststart', '-y', normName);
          await ffmpegExec(normArgs, durationK);
          normalized.push(normName);
        }

        var listNormalized = normalized.map(function (name) {
          return "file '" + name + "'";
        }).join('\n');
        await instance.writeFile('mrg_list2.txt', new TextEncoder().encode(listNormalized));
        setStage('拼接成片');
        setPercent(90);
        setDetail('正在拼接 ' + normalized.length + ' 段视频…');
        await ffmpegExec(
          ['-f', 'concat', '-safe', '0', '-i', 'mrg_list2.txt', '-c', 'copy', '-movflags', '+faststart', '-y', 'mrg_out2.mp4'],
          totalDuration
        );
        var mergedBlob = await readOutFile(instance, 'mrg_out2.mp4', 'video/mp4');
        cleanupFiles(instance, prepare.concat(normalized).concat(['mrg_list2.txt', 'mrg_out2.mp4']));
        checkCancel();
        pushOutput('merged.mp4', mergedBlob);
      },
    };
  }

  /* =========================================================
   * 工具 5 · HEIC 转 JPG (heic-to-jpg)
   * ========================================================= */

  function registerHeic() {
    return {
      slug: 'heic-to-jpg',
      icon: '📷',
      title: 'HEIC 转 JPG',
      desc: '批量把 iPhone 的 .heic / .heif 转成通用 JPG，可调画质，多文件打包 ZIP。',
      accept: '.heic,.heif',
      support: 'HEIC / HEIF',
      maxBytes: 200 * 1024 * 1024,
      maxFiles: 50,
      multiple: true,
      resultTitle: '转换完成',
      tip: 'HEIC 是 iPhone 默认照片格式，转成 JPG 后兼容性最佳；HEIC 压缩效率高于 JPG，转换后体积通常变大属正常现象。',
      riskNote: '转换全部在本地完成，照片不会上传到任何服务器。',

      run: async function () {
        var quality = clamp(Number(($('heicQuality') && $('heicQuality').value) || 0.9), 0.3, 1);
        setStage('加载解码器');
        setPercent(2);
        setDetail('正在加载 HEIC 解码器…');
        var heic2any = await loadHeic2any();
        checkCancel();

        var entries = [];
        var total = S.files.length;
        for (var i = 0; i < total; i += 1) {
          checkCancel();
          var file = S.files[i];
          setStage('转换中');
          setPercent(4 + (i / total) * 84);
          setDetail('第 ' + (i + 1) + ' / 共 ' + total + ' 个：' + file.name);
          var parts = splitName(file.name);
          try {
            var converted = await heic2any({ blob: file, toType: 'image/jpeg', quality: quality, multiple: false });
            var blob = Array.isArray(converted) ? converted[0] : converted;
            if (!blob) throw new Error('解码结果为空');
            var jpeg = blob;
            if (blob.type !== 'image/jpeg') {
              jpeg = await new Promise(function (resolve, reject) {
                var url = URL.createObjectURL(blob);
                var img = new Image();
                img.onload = function () {
                  var canvas = document.createElement('canvas');
                  canvas.width = img.naturalWidth;
                  canvas.height = img.naturalHeight;
                  canvas.getContext('2d').drawImage(img, 0, 0);
                  URL.revokeObjectURL(url);
                  canvasToBlob(canvas, 'image/jpeg', quality).then(resolve).catch(reject);
                };
                img.onerror = function () {
                  URL.revokeObjectURL(url);
                  reject(new Error('图片解码失败'));
                };
                img.src = url;
              });
            }
            entries.push({ name: parts.base + '.jpg', blob: jpeg });
          } catch (err) {
            if (err && (err.cancelled || err.name === 'CancelError')) throw err;
            throw new Error('「' + file.name + '」转换失败：' + ((err && err.message) || err));
          }
        }

        setStage('整理结果');
        setPercent(PHASE.ENCODE_END);
        var heicBefore = S.files.reduce(function (sum, file) { return sum + file.size; }, 0);
        var heicAfter = entries.reduce(function (sum, item) { return sum + item.blob.size; }, 0);
        setDetail('共转换 ' + entries.length + ' 张图片，' + formatBytes(heicBefore) + ' → ' + formatBytes(heicAfter));
        if (entries.length === 1) {
          pushOutput(entries[0].name, entries[0].blob);
          S.statAfter = heicAfter;
          return;
        }
        await zipOutputs(entries, 'heic_to_jpg.zip', '正在打包 ' + entries.length + ' 张图片');
        S.statAfter = heicAfter;
      },
    };
  }

  /* =========================================================
   * 工具 6 · 图片批量压缩 (image-compress)
   * ========================================================= */

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        resolve({
          img: img,
          url: url,
          width: img.naturalWidth,
          height: img.naturalHeight,
        });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('浏览器无法解码该图片'));
      };
      img.src = url;
    });
  }

  function registerImageCompress() {
    return {
      slug: 'image-compress',
      icon: '🗜️',
      title: '图片批量压缩',
      desc: '批量压缩 JPG / PNG / WebP，可调画质与最长边，实时显示压缩前后体积。',
      accept: '.jpg,.jpeg,.png,.webp',
      support: 'JPG / PNG / WEBP',
      maxBytes: 60 * 1024 * 1024,
      maxFiles: 50,
      multiple: true,
      resultTitle: '压缩完成',
      tip: '画质滑杆越低体积越小；勾选「限制最长边」可同时缩小分辨率，适合发朋友圈或上传附件。',
      riskNote: '大图批量处理会占用较多内存，建议单次不超过 50 张。',

      init: function () {
        var quality = $('imgcQuality');
        var label = $('imgcQualityLabel');
        var maxEdge = $('imgcMaxEdge');
        var maxEdgeWrap = $('imgcMaxEdgeWrap');
        var useMaxEdge = $('imgcUseMaxEdge');
        if (quality) {
          var sync = function () {
            if (label) label.textContent = Math.round(Number(quality.value) * 100) + '%';
            paintRange(quality);
          };
          quality.addEventListener('input', sync);
          sync();
        }
        if (maxEdge) {
          maxEdge.addEventListener('input', function () {
            paintRange(maxEdge);
            var node = $('imgcMaxEdgeLabel');
            if (node) node.textContent = maxEdge.value + ' px';
          });
        }
        if (useMaxEdge && maxEdgeWrap) {
          useMaxEdge.addEventListener('change', function () {
            maxEdgeWrap.classList.toggle('hidden', !useMaxEdge.checked);
          });
        }
        var list = $('imgcPreview');
        if (list) list.innerHTML = '';
      },

      onFiles: function () {
        renderImagePreview();
      },

      onReset: function () {
        var list = $('imgcPreview');
        if (list) list.innerHTML = '';
      },

      run: async function () {
        var quality = clamp(Number(($('imgcQuality') && $('imgcQuality').value) || 0.7), 0.1, 1);
        var useMaxEdge = !!($('imgcUseMaxEdge') && $('imgcUseMaxEdge').checked);
        var maxEdge = clamp(Number(($('imgcMaxEdge') && $('imgcMaxEdge').value) || 1920), 320, 8000);
        var keepFormat = !!($('imgcKeepFormat') && $('imgcKeepFormat').checked);

        var entries = [];
        var total = S.files.length;
        for (var i = 0; i < total; i += 1) {
          checkCancel();
          var file = S.files[i];
          setStage('压缩中');
          setPercent(2 + (i / total) * 88);
          setDetail('第 ' + (i + 1) + ' / 共 ' + total + ' 个：' + file.name + '（' + formatBytes(file.size) + '）');

          var loaded = await loadImage(file);
          var width = loaded.width;
          var height = loaded.height;
          if (useMaxEdge) {
            var longest = Math.max(width, height);
            if (longest > maxEdge) {
              var scale = maxEdge / longest;
              width = Math.round(width * scale);
              height = Math.round(height * scale);
            }
          }
          var canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width);
          canvas.height = Math.max(1, height);
          var ctx = canvas.getContext('2d');
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(loaded.img, 0, 0, canvas.width, canvas.height);
          URL.revokeObjectURL(loaded.url);

          var parts = splitName(file.name);
          var srcExt = parts.ext === 'jpeg' ? 'jpg' : parts.ext;
          var targetExt = keepFormat && srcExt !== 'webp' ? srcExt : 'jpg';
          var mime = targetExt === 'png' ? 'image/png' : targetExt === 'webp' ? 'image/webp' : 'image/jpeg';
          var blob = await canvasToBlob(canvas, mime, quality);
          checkCancel();

          var outName = parts.base + '_min.' + (targetExt === 'jpeg' ? 'jpg' : targetExt);
          entries.push({ name: outName, blob: blob, before: file.size, after: blob.size, source: file.name });
        }

        setStage('整理结果');
        setPercent(PHASE.ENCODE_END);
        var beforeTotal = entries.reduce(function (sum, item) {
          return sum + item.before;
        }, 0);
        var afterTotal = entries.reduce(function (sum, item) {
          return sum + item.after;
        }, 0);
        setDetail('共压缩 ' + entries.length + ' 张，' + formatBytes(beforeTotal) + ' → ' + formatBytes(afterTotal));

        renderCompressDetail(entries);
        if (entries.length === 1) {
          pushOutput(entries[0].name, entries[0].blob);
          S.statAfter = afterTotal;
          return;
        }
        await zipOutputs(
          entries.map(function (item) {
            return { name: item.name, blob: item.blob };
          }),
          'images_compressed.zip',
          '正在打包 ' + entries.length + ' 张图片'
        );
        S.statAfter = afterTotal;
      },
    };
  }

  function renderImagePreview() {
    var wrap = $('imgcPreview');
    if (!wrap) return;
    wrap.innerHTML = '';
    S.files.forEach(function (file) {
      var box = el('div', 'imgc-item');
      var url = URL.createObjectURL(file);
      S.previewURLs.push(url);
      var img = document.createElement('img');
      img.src = url;
      img.alt = file.name;
      box.appendChild(img);
      box.appendChild(el('span', 'imgc-name', file.name));
      box.appendChild(el('span', 'imgc-size', formatBytes(file.size)));
      wrap.appendChild(box);
    });
  }

  function renderCompressDetail(entries) {
    var wrap = $('compressDetail');
    if (!wrap) return;
    wrap.innerHTML = '';
    entries.forEach(function (item) {
      var row = el('div', 'cd-row');
      row.appendChild(el('span', 'cd-name', item.source));
      row.appendChild(el('span', 'cd-size', formatBytes(item.before) + ' → ' + formatBytes(item.after)));
      var rate = item.before ? ((item.after - item.before) / item.before) * 100 : 0;
      var tag = el('span', 'cd-rate', (rate > 0 ? '+' : '') + rate.toFixed(1) + '%');
      if (rate > 0) tag.style.color = '#b45309';
      row.appendChild(tag);
      wrap.appendChild(row);
    });
    wrap.classList.toggle('hidden', entries.length === 0);
  }

  /* =========================================================
   * 工具 7–9 · PDF 合并 / 拆分 / 旋转（pdf-lib）
   * ========================================================= */

  function readPdfBytes(file) {
    return file.arrayBuffer().then(function (buffer) {
      return new Uint8Array(buffer);
    });
  }

  function parsePageRanges(text, pageCount) {
    var raw = String(text == null ? '' : text).replace(/\s+/g, '');
    if (!raw) throw new Error('请输入页码范围，例如 1-3,5,8-10');
    var pieces = raw.split(/[,，]/);
    var pages = [];
    pieces.forEach(function (piece) {
      if (!piece) return;
      var dash = piece.indexOf('-');
      if (dash === -1) {
        var single = Number(piece);
        if (!isFinite(single) || single < 1) throw new Error('页码「' + piece + '」不合法');
        if (single > pageCount) throw new Error('页码 ' + single + ' 超出文档总页数 ' + pageCount);
        if (pages.indexOf(single) === -1) pages.push(single);
        return;
      }
      var fromRaw = piece.slice(0, dash);
      var toRaw = piece.slice(dash + 1);
      if (!isNumericPiece(fromRaw) || !isNumericPiece(toRaw)) {
        throw new Error('页范围「' + piece + '」格式不正确');
      }
      var from = Number(fromRaw);
      var to = Number(toRaw);
      if (from > to) {
        var tmp = from;
        from = to;
        to = tmp;
      }
      if (from < 1 || to > pageCount) {
        throw new Error('页范围「' + piece + '」超出文档总页数 ' + pageCount);
      }
      for (var p = from; p <= to; p += 1) {
        if (pages.indexOf(p) === -1) pages.push(p);
      }
    });
    if (!pages.length) throw new Error('未解析到有效页码');
    pages.sort(function (a, b) {
      return a - b;
    });
    return pages;
  }

  function registerPdfMerge() {
    return {
      slug: 'pdf-merge',
      icon: '📑',
      title: 'PDF 合并',
      desc: '多个 PDF 拖拽排序后合并为一个文件，顺序完全由你掌控。',
      accept: '.pdf',
      support: 'PDF',
      maxBytes: 300 * 1024 * 1024,
      maxFiles: 30,
      multiple: true,
      reorder: true,
      resultTitle: '合并完成',
      tip: '合并按列表顺序进行，可拖动卡片或使用 ↑ ↓ 调整先后。',
      riskNote: 'PDF 只在本地浏览器内解析与合并，不会上传。',

      run: async function () {
        if (S.files.length < 2) throw new Error('至少需要 2 个 PDF 才能合并。');
        setStage('加载 PDF 引擎');
        setPercent(4);
        var pdfLib = await loadPdfLib();
        checkCancel();

        var merged = await pdfLib.PDFDocument.create();
        var total = S.files.length;
        for (var i = 0; i < total; i += 1) {
          checkCancel();
          setPercent(6 + (i / total) * 88);
          setDetail('第 ' + (i + 1) + ' / 共 ' + total + ' 个：' + S.files[i].name);
          var bytes = await readPdfBytes(S.files[i]);
          var doc;
          try {
            doc = await pdfLib.PDFDocument.load(bytes, { ignoreEncryption: false });
          } catch (err) {
            throw new Error('「' + S.files[i].name + '」读取失败：' + ((err && err.message) || '文件可能已加密或损坏'));
          }
          var pages = await merged.copyPages(doc, doc.getPageIndices());
          pages.forEach(function (page) {
            merged.addPage(page);
          });
        }
        checkCancel();
        setStage('生成文件');
        setPercent(PHASE.ENCODE_END);
        merged.setProducer('Marvis 实用工具 · PDF 合并');
        var outBytes = await merged.save({ useObjectStreams: true });
        var blob = new Blob([outBytes], { type: 'application/pdf' });
        pushOutput('merged.pdf', blob);
      },
    };
  }

  function registerPdfSplit() {
    return {
      slug: 'pdf-split',
      icon: '✂️',
      title: 'PDF 拆分',
      desc: '按页范围（如 1-3,5,8-10）拆分，或每页拆成独立文件并打包 ZIP。',
      accept: '.pdf',
      support: 'PDF',
      maxBytes: 300 * 1024 * 1024,
      multiple: false,
      resultTitle: '拆分完成',
      tip: '拆分模式支持「按页范围」与「每页一个文件」两种；后者超过 1 页会自动打包成 ZIP。',
      riskNote: 'PDF 只在本地浏览器内解析，不会上传。',

      init: function () {
        var mode = $('splitMode');
        var rangeWrap = $('splitRangeWrap');
        if (mode && rangeWrap) {
          mode.addEventListener('change', function () {
            rangeWrap.classList.toggle('hidden', mode.value === 'each');
          });
        }
      },

      onFiles: async function () {
        var file = S.files[0];
        var node = $('splitPageCount');
        if (!file || !node) return;
        node.textContent = '读取中…';
        try {
          var pdfLib = await loadPdfLib();
          var doc = await pdfLib.PDFDocument.load(await readPdfBytes(file));
          S.splitPageCount = doc.getPageCount();
          var parts = splitName(file.name);
          node.textContent = '共 ' + S.splitPageCount + ' 页';
          var range = $('splitRange');
          if (range && !range.value.trim()) {
            range.value = S.splitPageCount > 1 ? '1-' + S.splitPageCount : '1';
          }
          if (parts.base) S.splitBase = parts.base;
        } catch (err) {
          node.textContent = '读取失败';
          showError('无法解析该 PDF：' + ((err && err.message) || err), 'warn');
        }
      },

      run: async function () {
        var file = S.files[0];
        setStage('加载 PDF 引擎');
        setPercent(4);
        var pdfLib = await loadPdfLib();
        var bytes = await readPdfBytes(file);
        var source;
        try {
          source = await pdfLib.PDFDocument.load(bytes);
        } catch (err) {
          throw new Error('读取失败：' + ((err && err.message) || '文件可能已加密或损坏'));
        }
        checkCancel();

        var pageCount = source.getPageCount();
        if (!pageCount) throw new Error('该 PDF 没有页面');
        var base = splitName(file.name).base;
        var mode = ($('splitMode') && $('splitMode').value) || 'range';

        if (mode === 'each') {
          setStage('逐页拆分');
          var entries = [];
          for (var i = 0; i < pageCount; i += 1) {
            checkCancel();
            setPercent(8 + (i / pageCount) * 80);
            setDetail('第 ' + (i + 1) + ' / 共 ' + pageCount + ' 页');
            var target = await pdfLib.PDFDocument.create();
            var copied = await target.copyPages(source, [i]);
            copied.forEach(function (page) {
              target.addPage(page);
            });
            var outBytes = await target.save({ useObjectStreams: true });
            entries.push({
              name: base + '_p' + String(i + 1).padStart(3, '0') + '.pdf',
              blob: new Blob([outBytes], { type: 'application/pdf' }),
            });
          }
          if (entries.length === 1) {
            pushOutput(entries[0].name, entries[0].blob);
            return;
          }
          setStage('打包 ZIP');
          await zipOutputs(entries, base + '_split.zip', '正在打包 ' + entries.length + ' 个文件');
          return;
        }

        var rangeText = ($('splitRange') && $('splitRange').value) || '';
        var pages = parsePageRanges(rangeText, pageCount);
        setStage('按范围拆分');
        setPercent(40);
        setDetail('提取第 ' + pages.join(',') + ' 页（共 ' + pages.length + ' 页）');
        var doc = await pdfLib.PDFDocument.create();
        var pageCopies = await doc.copyPages(
          source,
          pages.map(function (p) {
            return p - 1;
          })
        );
        pageCopies.forEach(function (page) {
          doc.addPage(page);
        });
        checkCancel();
        setPercent(PHASE.ENCODE_END);
        var saved = await doc.save({ useObjectStreams: true });
        var suffix = pages.length === 1 ? '_p' + pages[0] : '_' + pages[0] + '-' + pages[pages.length - 1];
        pushOutput(base + suffix + '.pdf', new Blob([saved], { type: 'application/pdf' }));
      },
    };
  }

  function registerPdfRotate() {
    return {
      slug: 'pdf-rotate',
      icon: '🔄',
      title: 'PDF 旋转',
      desc: '整份或指定页旋转 90° / 180° / 270°，修正扫描件方向。',
      accept: '.pdf',
      support: 'PDF',
      maxBytes: 300 * 1024 * 1024,
      multiple: false,
      resultTitle: '旋转完成',
      tip: '旋转只写入页面旋转标记，不重新渲染图片，速度快且不会损失清晰度。',
      riskNote: 'PDF 只在本地浏览器内处理，不会上传。',

      init: function () {
        var scope = $('rotateScope');
        var pagesWrap = $('rotatePagesWrap');
        if (scope && pagesWrap) {
          scope.addEventListener('change', function () {
            pagesWrap.classList.toggle('hidden', scope.value !== 'pages');
          });
        }
      },

      onFiles: async function () {
        var file = S.files[0];
        var node = $('rotatePageCount');
        if (!file || !node) return;
        node.textContent = '读取中…';
        try {
          var pdfLib = await loadPdfLib();
          var doc = await pdfLib.PDFDocument.load(await readPdfBytes(file));
          S.rotatePageCount = doc.getPageCount();
          node.textContent = '共 ' + S.rotatePageCount + ' 页';
        } catch (err) {
          node.textContent = '读取失败';
          showError('无法解析该 PDF：' + ((err && err.message) || err), 'warn');
        }
      },

      run: async function () {
        var file = S.files[0];
        setStage('加载 PDF 引擎');
        setPercent(6);
        var pdfLib = await loadPdfLib();
        var bytes = await readPdfBytes(file);
        var doc;
        try {
          doc = await pdfLib.PDFDocument.load(bytes);
        } catch (err) {
          throw new Error('读取失败：' + ((err && err.message) || '文件可能已加密或损坏'));
        }
        checkCancel();

        var angle = Number(($('rotateAngle') && $('rotateAngle').value) || 90);
        if ([90, 180, 270].indexOf(angle) === -1) throw new Error('旋转角度只能是 90 / 180 / 270');
        var scope = ($('rotateScope') && $('rotateScope').value) || 'all';
        var pageCount = doc.getPageCount();
        var pages = doc.getPages();
        var targets;
        if (scope === 'pages') {
          var text = ($('rotatePages') && $('rotatePages').value) || '';
          var selected = parsePageRanges(text, pageCount);
          targets = selected.map(function (p) {
            return pages[p - 1];
          });
        } else {
          targets = pages;
        }
        if (!targets.length) throw new Error('没有需要旋转的页面');

        setStage('旋转中');
        setPercent(50);
        setDetail('正在旋转 ' + targets.length + ' 页');
        targets.forEach(function (page) {
          var current = page.getRotation().angle || 0;
          page.setRotation(pdfLib.degrees((current + angle) % 360));
        });
        checkCancel();
        setPercent(PHASE.ENCODE_END);
        doc.setProducer('Marvis 实用工具 · PDF 旋转');
        var outBytes = await doc.save({ useObjectStreams: true });
        var base = splitName(file.name).base;
        pushOutput(base + '_rot' + angle + '.pdf', new Blob([outBytes], { type: 'application/pdf' }));
      },
    };
  }

  /* =========================================================
   * 工具注册表
   * ========================================================= */

  var REGISTRY = {
    'video-trim': registerTrim,
    'video-to-image': registerFrame,
    'video-speed': registerSpeed,
    'video-merge': registerMerge,
    'heic-to-jpg': registerHeic,
    'image-compress': registerImageCompress,
    'pdf-merge': registerPdfMerge,
    'pdf-split': registerPdfSplit,
    'pdf-rotate': registerPdfRotate,
  };

  /* =========================================================
   * 页面启动
   * ========================================================= */

  function bindInputs() {
    var fileInput = $('fileInput');
    var pickBtn = $('pickBtn');
    var dropZone = $('dropZone');

    if (pickBtn && fileInput) {
      pickBtn.addEventListener('click', function () {
        fileInput.click();
      });
    }
    if (fileInput) {
      fileInput.addEventListener('change', function () {
        addFiles(fileInput.files);
        fileInput.value = '';
      });
    }
    if (dropZone) {
      ['dragenter', 'dragover'].forEach(function (name) {
        dropZone.addEventListener(name, function (event) {
          event.preventDefault();
          dropZone.classList.add('dragover');
        });
      });
      ['dragleave', 'drop'].forEach(function (name) {
        dropZone.addEventListener(name, function (event) {
          event.preventDefault();
          dropZone.classList.remove('dragover');
        });
      });
      dropZone.addEventListener('drop', function (event) {
        if (event.dataTransfer && event.dataTransfer.files) addFiles(event.dataTransfer.files);
      });
      dropZone.addEventListener('click', function (event) {
        if (event.target.closest('button')) return;
        if (fileInput) fileInput.click();
      });
    }

    var startBtn = $('startBtn');
    if (startBtn) startBtn.addEventListener('click', startRun);

    var cancelBtn = $('cancelBtn');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', function () {
        S.cancel = true;
        setStage('正在取消');
        setDetail('等待当前步骤结束…');
        showPanel('file');
        clearError();
        var start = $('startBtn');
        if (start) start.disabled = false;
      });
    }

    var againBtn = $('againBtn');
    if (againBtn) {
      againBtn.addEventListener('click', function () {
        S.outputs.forEach(function (item) {
          try {
            URL.revokeObjectURL(item.url);
          } catch (e) {
            /* ignore */
          }
        });
        S.outputs = [];
        showPanel('file');
        clearError();
      });
    }

    var downloadAllBtn = $('downloadAllBtn');
    if (downloadAllBtn) downloadAllBtn.addEventListener('click', downloadAll);

    document.querySelectorAll('input[type="range"]').forEach(function (input) {
      paintRange(input);
      input.addEventListener('input', function () {
        paintRange(input);
      });
    });

    var frameSlider = $('frameSlider');
    if (frameSlider) {
      frameSlider.addEventListener('input', function () {
        var node = $('frameTime');
        if (node) node.textContent = formatTimecode(Number(frameSlider.value));
      });
    }
  }

  function init() {
    var root = document.querySelector('[data-tool]');
    if (!root) return;
    var slug = root.dataset.tool;
    var factory = REGISTRY[slug];
    if (!factory) {
      showError('未识别该工具页面：' + slug);
      return;
    }
    CFG = factory();
    if (typeof CFG.init === 'function') CFG.init();
    bindInputs();
    var startBtn = $('startBtn');
    if (startBtn) startBtn.disabled = true;
    if (CFG.multiple === false) {
      var hint = $('pickHint');
      if (hint && CFG.support) hint.textContent = '支持 ' + CFG.support + '，单个文件';
    }
  }

  document.addEventListener('DOMContentLoaded', init);

  window.MarvisTools = {
    trim: function (duration) {
      initTimeline(duration);
      bindTrimInputs();
    },
    mediaDuration: mediaDuration,
    formatBytes: formatBytes,
    formatDuration: formatDuration,
    formatTimecode: formatTimecode,
  };
})();
