/* =========================================================
 * 阿氓-便捷工具箱 · SVG 优化（浏览器内本地运行 SVGO）
 * 依赖：assets/vendor/svgo.browser.iife.js（全局 SVGO.optimize）
 *        assets/vendor/jszip.min.js（多文件打包，可选）
 * 页面：svg-optimize.html（data-tool="svg-optimize"）
 * ========================================================= */

(function () {
  'use strict';

  var MAX_FILES = 30;

  var state = {
    items: [],
    opts: {
      level: 'standard',
      multipass: false,
      precision: 3,
      keepViewBox: true,
      keepMeta: true,
      stripDims: false,
      pretty: false
    },
    activeId: null,
    view: 'after',
    previewUrl: null,
    busy: false,
    nextId: 1
  };

  function $(id) {
    return document.getElementById(id);
  }

  function setText(id, text) {
    var node = $(id);
    if (node) node.textContent = text;
  }

  function setHidden(id, hidden) {
    var node = $(id);
    if (!node) return;
    if (hidden) node.classList.add('hidden');
    else node.classList.remove('hidden');
  }

  function formatBytes(bytes) {
    if (!bytes && bytes !== 0) return '—';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(2) + ' MB';
  }

  function byteLength(text) {
    try {
      return new Blob([text]).size;
    } catch (err) {
      return new TextEncoder().encode(text).length;
    }
  }

  function showError(message) {
    var box = $('errorBox');
    if (!box) return;
    if (!message) {
      box.textContent = '';
      box.classList.add('hidden');
      return;
    }
    box.textContent = message;
    box.classList.remove('hidden');
  }

  function saveBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 6000);
  }

  function readAsText(file) {
    if (typeof file.text === 'function') return file.text();
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        resolve(String(reader.result || ''));
      };
      reader.onerror = function () {
        reject(new Error('读取失败：' + file.name));
      };
      reader.readAsText(file, 'utf-8');
    });
  }

  function displayName(name) {
    return String(name).replace(/\.svg$/i, '') + '.min.svg';
  }

  /* ------------------ SVGO 配置 ------------------ */

  function buildConfig() {
    var opts = state.opts;
    var overrides = {};

    if (!opts.keepViewBox) overrides.removeViewBox = true;
    if (!opts.keepMeta) {
      overrides.removeTitle = true;
      overrides.removeDesc = true;
      overrides.removeMetadata = true;
    }
    if (opts.level === 'light') {
      overrides.mergePaths = false;
      overrides.collapseGroups = false;
      overrides.convertShapeToPath = false;
      overrides.removeUselessStrokeAndFill = false;
      overrides.cleanupIds = false;
      overrides.removeUnknownsAndDefaults = false;
      overrides.removeHiddenElems = false;
    }

    var plugins = [
      {
        name: 'preset-default',
        params: Object.keys(overrides).length ? { overrides: overrides } : {}
      }
    ];
    if (opts.stripDims) plugins.push({ name: 'removeDimensions' });

    var config = {
      plugins: plugins,
      multipass: opts.level === 'aggressive' ? true : !!opts.multipass,
      js2svg: { pretty: !!opts.pretty, indent: 2 }
    };
    if (opts.precision >= 0 && opts.precision <= 8) config.floatPrecision = opts.precision;
    return config;
  }

  function fallbackConfigs(primary) {
    return [
      primary,
      { plugins: ['preset-default'], multipass: !!primary.multipass, js2svg: primary.js2svg },
      { plugins: ['preset-default'] }
    ];
  }

  function optimizeText(text, configs) {
    var svgo = window.SVGO;
    if (!svgo || typeof svgo.optimize !== 'function') {
      throw new Error('SVGO 未加载，请刷新页面后重试');
    }
    var lastError = null;
    for (var i = 0; i < configs.length; i += 1) {
      try {
        var result = svgo.optimize(text, configs[i]);
        var data = typeof result === 'string' ? result : result && result.data;
        if (typeof data === 'string' && data.length) return data;
        throw new Error('SVGO 返回内容为空');
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error('优化失败');
  }

  function levelHint() {
    var level = state.opts.level;
    if (level === 'light') return '轻度：关闭合并路径、折叠分组、转换形状等改动结构的插件，尽量保持原始结构。';
    if (level === 'aggressive') return '激进：自动开启多轮压缩，反复优化直到体积不再下降，适合图标类 SVG。';
    return '标准：SVGO preset-default，兼顾体积与还原度。';
  }

  /* ------------------ 文件接入 ------------------ */

  function addFiles(fileList) {
    if (!fileList || !fileList.length) return;
    var files = Array.prototype.slice.call(fileList).filter(function (file) {
      return /\.svg$/i.test(file.name) || file.type === 'image/svg+xml';
    });
    if (!files.length) {
      showError('没有识别到 SVG 文件，请选择扩展名为 .svg 的文件');
      return;
    }
    var room = MAX_FILES - state.items.length;
    if (room <= 0) {
      showError('最多支持 ' + MAX_FILES + ' 个文件，请先移除部分再添加');
      return;
    }
    if (files.length > room) {
      files = files.slice(0, room);
      showError('单次最多 ' + MAX_FILES + ' 个，已只加入前 ' + room + ' 个');
    } else {
      showError('');
    }

    state.busy = true;
    setHidden('resultPanel', true);

    var chain = Promise.resolve();
    files.forEach(function (file) {
      chain = chain
        .then(function () {
          return readAsText(file).then(function (text) {
            var trimmed = text.trim();
            if (!trimmed || trimmed.indexOf('<svg') === -1) {
              throw new Error('不是有效的 SVG 文件：' + file.name);
            }
            state.items.push({
              id: state.nextId++,
              name: file.name,
              text: text,
              bytes: byteLength(text),
              out: null,
              outBytes: 0,
              error: ''
            });
          });
        })
        .catch(function (err) {
          showError(err && err.message ? err.message : '有文件读取失败，已跳过');
        });
    });

    chain.then(function () {
      state.busy = false;
      if (!state.items.length) return;
      setHidden('filePanel', false);
      renderFileList();
      updateSummary();
    });
  }

  function updateSummary() {
    var total = state.items.reduce(function (sum, item) {
      return sum + item.bytes;
    }, 0);
    setText('fileSummary', '已选择 ' + state.items.length + ' 个 SVG，合计 ' + formatBytes(total) + '（点「开始优化」运行 SVGO）');
    var hint = $('pickHint');
    if (hint) hint.textContent = '支持 .svg 文件，可继续追加（最多 ' + MAX_FILES + ' 个）';
  }

  function renderFileList() {
    var list = $('sgList');
    if (!list) return;
    list.innerHTML = '';
    state.items.forEach(function (item, index) {
      var row = document.createElement('div');
      row.className = 'sg-row';

      var idx = document.createElement('span');
      idx.className = 'sg-row-idx';
      idx.textContent = String(index + 1);
      row.appendChild(idx);

      var main = document.createElement('div');
      main.className = 'sg-row-main';
      var name = document.createElement('span');
      name.className = 'sg-row-name';
      name.textContent = item.name;
      name.title = item.name;
      main.appendChild(name);
      var meta = document.createElement('span');
      meta.className = 'sg-row-meta';
      meta.textContent = formatBytes(item.bytes);
      main.appendChild(meta);
      row.appendChild(main);

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'st-mini-btn';
      btn.textContent = '✕';
      btn.title = '移除';
      btn.setAttribute('aria-label', '移除');
      btn.addEventListener('click', function () {
        state.items.splice(index, 1);
        renderFileList();
        updateSummary();
        setHidden('resultPanel', true);
        if (!state.items.length) setHidden('filePanel', true);
      });
      row.appendChild(btn);

      list.appendChild(row);
    });
  }

  /* ------------------ 优化执行 ------------------ */

  function setProgress(percent, detail) {
    setText('percentText', Math.round(percent) + '%');
    var fill = $('progressFill');
    if (fill) fill.style.width = Math.max(0, Math.min(100, percent)) + '%';
    if (detail) setText('progressDetail', detail);
  }

  function optimizeAll() {
    if (state.busy) return;
    if (!state.items.length) {
      showError('请先添加 SVG 文件');
      return;
    }
    if (!window.SVGO || typeof window.SVGO.optimize !== 'function') {
      showError('SVGO 组件未加载成功，请刷新页面重试（若使用了代理或拦截插件，请放行 assets/vendor/svgo.browser.iife.js）。');
      return;
    }

    showError('');
    state.busy = true;
    var btn = $('optimizeBtn');
    if (btn) btn.disabled = true;

    var configs = fallbackConfigs(buildConfig());
    var total = state.items.length;
    var done = 0;
    var failed = 0;

    setHidden('progressPanel', false);
    setHidden('resultPanel', true);
    setText('stageText', '优化中');
    setProgress(0, '准备优化 ' + total + ' 个文件…');

    var chain = Promise.resolve();
    state.items.forEach(function (item) {
      chain = chain.then(function () {
        return new Promise(function (resolve) {
          setTimeout(function () {
            try {
              var out = optimizeText(item.text, configs);
              item.out = out;
              item.outBytes = byteLength(out);
              item.error = '';
            } catch (err) {
              item.out = null;
              item.outBytes = 0;
              item.error = err && err.message ? err.message : '优化失败';
              failed += 1;
            }
            done += 1;
            setProgress((done / total) * 100, '已处理 ' + done + ' / ' + total + ' 个文件');
            resolve();
          }, 0);
        });
      });
    });

    chain.then(function () {
      state.busy = false;
      if (btn) btn.disabled = false;
      setProgress(100, '全部完成');
      setHidden('progressPanel', true);
      renderResults();
      setHidden('resultPanel', false);
      if (failed) {
        showError(failed + ' 个文件优化失败，已在列表中标注原因（多为包含不受支持的语法或并非标准 SVG）。');
      }
    });
  }

  function renderResults() {
    var list = $('resultList');
    if (!list) return;
    list.innerHTML = '';

    var before = 0;
    var after = 0;
    var okCount = 0;

    state.items.forEach(function (item, index) {
      before += item.bytes;
      var effective = item.out ? item.outBytes : item.bytes;
      after += effective;
      if (item.out) okCount += 1;

      var row = document.createElement('div');
      row.className = 'sg-row' + (item.id === state.activeId ? ' is-active' : '');
      row.setAttribute('data-id', String(item.id));

      var idx = document.createElement('span');
      idx.className = 'sg-row-idx';
      idx.textContent = String(index + 1);
      row.appendChild(idx);

      var main = document.createElement('div');
      main.className = 'sg-row-main';
      var name = document.createElement('span');
      name.className = 'sg-row-name';
      name.textContent = item.name;
      name.title = item.name;
      main.appendChild(name);

      var meta = document.createElement('span');
      meta.className = 'sg-row-meta';
      if (item.out) {
        meta.textContent = formatBytes(item.bytes) + ' → ' + formatBytes(item.outBytes);
      } else {
        meta.textContent = formatBytes(item.bytes) + ' → 优化失败';
      }
      main.appendChild(meta);
      row.appendChild(main);

      var badge = document.createElement('span');
      if (item.out) {
        var ratio = item.bytes > 0 ? (1 - item.outBytes / item.bytes) * 100 : 0;
        badge.className = 'sg-badge' + (ratio > 0 ? ' is-down' : ratio < 0 ? ' is-up' : '');
        badge.textContent = ratio > 0 ? '-' + ratio.toFixed(1) + '%' : ratio < 0 ? '+' + Math.abs(ratio).toFixed(1) + '%' : '0%';
      } else {
        badge.className = 'sg-badge is-fail';
        badge.textContent = '失败';
        badge.title = item.error || '';
      }
      row.appendChild(badge);

      var actions = document.createElement('div');
      actions.className = 'sg-row-actions';

      var previewBtn = document.createElement('button');
      previewBtn.type = 'button';
      previewBtn.className = 'btn ghost small';
      previewBtn.textContent = '预览';
      previewBtn.addEventListener('click', function () {
        showPreview(item.id);
      });
      actions.appendChild(previewBtn);

      if (item.out) {
        var downloadBtn = document.createElement('button');
        downloadBtn.type = 'button';
        downloadBtn.className = 'btn ghost small';
        downloadBtn.textContent = '下载';
        downloadBtn.addEventListener('click', function () {
          saveBlob(new Blob([item.out], { type: 'image/svg+xml' }), displayName(item.name));
        });
        actions.appendChild(downloadBtn);
      }

      row.appendChild(actions);
      list.appendChild(row);
    });

    var ratioAll = before > 0 ? (1 - after / before) * 100 : 0;
    setText('totalBefore', formatBytes(before));
    setText('totalAfter', formatBytes(after));
    setText('totalRatio', ratioAll > 0 ? '-' + ratioAll.toFixed(1) + '%' : ratioAll < 0 ? '+' + Math.abs(ratioAll).toFixed(1) + '%' : '0%');
    setText('resultCount', okCount + ' / ' + state.items.length + ' 个成功');
    setText('resultTitle', '优化完成');

    var firstOk = state.items.filter(function (item) {
      return !!item.out;
    })[0];
    if (firstOk) showPreview(firstOk.id);
    else {
      setText('previewEmpty', '没有可预览的结果');
      setHidden('previewImg', true);
    }
  }

  /* ------------------ 预览 ------------------ */

  function findItem(id) {
    for (var i = 0; i < state.items.length; i += 1) {
      if (state.items[i].id === id) return state.items[i];
    }
    return null;
  }

  function showPreview(id) {
    var item = findItem(id);
    if (!item) return;
    state.activeId = id;

    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    var text = state.view === 'before' ? item.text : item.out || item.text;
    var blob = new Blob([text], { type: 'image/svg+xml' });
    state.previewUrl = URL.createObjectURL(blob);

    var img = $('previewImg');
    var empty = $('previewEmpty');
    if (img) {
      img.src = state.previewUrl;
      img.classList.remove('hidden');
      var bytes = byteLength(text);
      img.alt = item.name + ' 预览';
      setText(
        'previewMeta',
        item.name + ' · ' + (state.view === 'before' ? '原始' : '优化后') + ' · ' + formatBytes(bytes)
      );
    }
    if (empty) empty.classList.add('hidden');

    Array.prototype.forEach.call(document.querySelectorAll('#resultList .sg-row'), function (row) {
      row.classList.toggle('is-active', row.getAttribute('data-id') === String(id));
    });
  }

  function bindPreviewToggle() {
    var group = $('previewToggle');
    if (!group) return;
    group.addEventListener('click', function (event) {
      var btn = event.target.closest ? event.target.closest('.seg-btn') : null;
      if (!btn || !group.contains(btn)) return;
      Array.prototype.forEach.call(group.querySelectorAll('.seg-btn'), function (item) {
        item.classList.toggle('active', item === btn);
      });
      state.view = btn.getAttribute('data-view') || 'after';
      if (state.activeId) showPreview(state.activeId);
    });
  }

  /* ------------------ 打包下载 ------------------ */

  function downloadZip() {
    var okItems = state.items.filter(function (item) {
      return !!item.out;
    });
    if (!okItems.length) {
      showError('没有可下载的优化结果');
      return;
    }
    if (typeof window.JSZip !== 'function') {
      okItems.forEach(function (item, index) {
        setTimeout(function () {
          saveBlob(new Blob([item.out], { type: 'image/svg+xml' }), displayName(item.name));
        }, index * 260);
      });
      showError('ZIP 组件未加载，已改为逐个下载 ' + okItems.length + ' 个文件。');
      return;
    }

    var btn = $('zipBtn');
    if (btn) btn.disabled = true;
    var zip = new window.JSZip();
    okItems.forEach(function (item) {
      zip.file(displayName(item.name), item.out);
    });
    zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } })
      .then(function (blob) {
        saveBlob(blob, 'svg-optimized.zip');
      })
      .catch(function (err) {
        showError('打包失败：' + (err && err.message ? err.message : '未知错误'));
      })
      .then(function () {
        if (btn) btn.disabled = false;
      });
  }

  /* ------------------ 设置 ------------------ */

  function bindLevel() {
    var group = $('levelGroup');
    if (!group) return;
    group.addEventListener('click', function (event) {
      var btn = event.target.closest ? event.target.closest('.seg-btn') : null;
      if (!btn || !group.contains(btn)) return;
      Array.prototype.forEach.call(group.querySelectorAll('.seg-btn'), function (item) {
        item.classList.toggle('active', item === btn);
      });
      state.opts.level = btn.getAttribute('data-level') || 'standard';
      var multipass = $('multipassInput');
      if (state.opts.level === 'aggressive' && multipass) {
        multipass.checked = true;
        state.opts.multipass = true;
      }
      setText('levelHint', levelHint());
      setHidden('resultPanel', true);
    });
  }

  function bindCheckbox(id, key, afterChange) {
    var input = $(id);
    if (!input) return;
    input.addEventListener('change', function () {
      state.opts[key] = !!input.checked;
      setHidden('resultPanel', true);
      if (afterChange) afterChange();
    });
  }

  function bindPrecision() {
    var input = $('precisionInput');
    if (!input) return;
    var update = function () {
      var value = parseInt(input.value, 10);
      if (isNaN(value)) value = 3;
      if (value < 0) value = 0;
      if (value > 8) value = 8;
      state.opts.precision = value;
      setHidden('resultPanel', true);
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
  }

  function bindDropzone() {
    var zone = $('dropZone');
    var input = $('fileInput');
    if (!zone || !input) return;

    zone.addEventListener('click', function () {
      input.click();
    });
    zone.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        input.click();
      }
    });
    input.addEventListener('change', function () {
      addFiles(input.files);
      input.value = '';
    });

    ['dragenter', 'dragover'].forEach(function (name) {
      zone.addEventListener(name, function (event) {
        event.preventDefault();
        zone.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach(function (name) {
      zone.addEventListener(name, function (event) {
        event.preventDefault();
        if (name === 'dragleave' && zone.contains(event.relatedTarget)) return;
        zone.classList.remove('dragover');
      });
    });
    zone.addEventListener('drop', function (event) {
      var files = event.dataTransfer && event.dataTransfer.files;
      if (files && files.length) addFiles(files);
    });
  }

  function resetAll() {
    state.items = [];
    state.activeId = null;
    if (state.previewUrl) {
      URL.revokeObjectURL(state.previewUrl);
      state.previewUrl = null;
    }
    var list = $('sgList');
    if (list) list.innerHTML = '';
    var results = $('resultList');
    if (results) results.innerHTML = '';
    var img = $('previewImg');
    if (img) {
      img.removeAttribute('src');
      img.classList.add('hidden');
    }
    var empty = $('previewEmpty');
    if (empty) empty.classList.remove('hidden');
    setText('previewMeta', '');
    setHidden('filePanel', true);
    setHidden('resultPanel', true);
    setHidden('progressPanel', true);
    showError('');
    var input = $('fileInput');
    if (input) input.value = '';
  }

  function bindButtons() {
    var optimizeBtn = $('optimizeBtn');
    if (optimizeBtn) optimizeBtn.addEventListener('click', optimizeAll);
    var zipBtn = $('zipBtn');
    if (zipBtn) zipBtn.addEventListener('click', downloadZip);
    var againBtn = $('againBtn');
    if (againBtn) againBtn.addEventListener('click', resetAll);
    var clearBtn = $('clearBtn');
    if (clearBtn) clearBtn.addEventListener('click', resetAll);
    var regenBtn = $('regenBtn');
    if (regenBtn) {
      regenBtn.addEventListener('click', function () {
        setHidden('resultPanel', true);
        var settings = document.querySelector('#filePanel .settings');
        if (settings && settings.scrollIntoView) settings.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  function init() {
    bindDropzone();
    bindLevel();
    bindCheckbox('multipassInput', 'multipass');
    bindCheckbox('keepViewBoxInput', 'keepViewBox');
    bindCheckbox('keepMetaInput', 'keepMeta');
    bindCheckbox('stripDimsInput', 'stripDims');
    bindCheckbox('prettyInput', 'pretty');
    bindPrecision();
    bindPreviewToggle();
    bindButtons();
    setText('levelHint', levelHint());
    setHidden('previewImg', true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();