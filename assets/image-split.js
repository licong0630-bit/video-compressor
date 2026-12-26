/* =========================================================
 * 阿氓-便捷工具箱 · 九宫格 / 三宫格切图
 * 纯前端本地处理：Canvas 均分切割 + JSZip 打包，不请求网络
 * 页面：image-split.html（data-tool="image-split"）
 * ========================================================= */

(function () {
  'use strict';

  var MAX_TILES = 100;
  var MAX_SIDE = 20000;

  var state = {
    file: null,
    drawable: null,
    srcW: 0,
    srcH: 0,
    rows: 3,
    cols: 3,
    preset: '3x3',
    format: 'png',
    quality: 0.92,
    prefix: 'slice',
    tiles: [],
    zipUrl: null,
    busy: false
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
    if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB';
    return (bytes / 1024 / 1024 / 1024).toFixed(2) + ' GB';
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

  /* ------------------ 图片解码 ------------------ */

  function decodeImage(file) {
    if (!file) return Promise.reject(new Error('没有拿到文件'));
    return new Promise(function (resolve, reject) {
      if (typeof window.createImageBitmap === 'function') {
        try {
          window
            .createImageBitmap(file, { imageOrientation: 'from-image' })
            .then(function (bitmap) {
              if (bitmap && bitmap.width && bitmap.height) {
                resolve(bitmap);
              } else {
                throw new Error('empty bitmap');
              }
            })
            .catch(function () {
              loadViaImage(file, resolve, reject);
            });
          return;
        } catch (err) {
          /* 继续走 <img> 兜底 */
        }
      }
      loadViaImage(file, resolve, reject);
    });
  }

  function loadViaImage(file, resolve, reject) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      resolve(img);
      // 保留 blob URL 供 Image 内部缓存使用，稍后释放
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 20000);
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      reject(new Error('图片解码失败，可能是损坏的文件或浏览器不支持的格式'));
    };
    img.src = url;
  }

  function releaseDrawable() {
    if (state.drawable && typeof state.drawable.close === 'function') {
      try {
        state.drawable.close();
      } catch (err) {
        /* 忽略 */
      }
    }
    state.drawable = null;
  }

  /* ------------------ 切分位置计算 ------------------ */

  function computeEdges(total, parts) {
    var edges = [];
    for (var i = 0; i <= parts; i += 1) {
      edges.push(Math.round((i * total) / parts));
    }
    return edges;
  }

  function gridText() {
    var count = state.rows * state.cols;
    return state.rows + ' 行 × ' + state.cols + ' 列，共 ' + count + ' 张';
  }

  function fileNameFor(row, col) {
    var ext = state.format === 'jpeg' ? 'jpg' : 'png';
    var prefix = (state.prefix || 'slice').replace(/[\\/:*?"<>|]/g, '_').trim() || 'slice';
    return prefix + '-r' + row + 'c' + col + '.' + ext;
  }

  function namingSample() {
    setText('namingSample', fileNameFor(1, 1));
  }

  /* ------------------ 预览 ------------------ */

  function drawPreview() {
    var canvas = $('previewCanvas');
    if (!canvas || !state.drawable) return;
    var wrap = canvas.parentElement;
    var wrapWidth = wrap ? wrap.clientWidth - 28 : 720;
    var maxW = Math.max(240, Math.min(wrapWidth > 0 ? wrapWidth : 720, 860));
    var scale = Math.min(1, maxW / state.srcW);
    var maxH = 520;
    if (state.srcH * scale > maxH) scale = maxH / state.srcH;

    var cssW = Math.max(1, Math.round(state.srcW * scale));
    var cssH = Math.max(1, Math.round(state.srcH * scale));
    var dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';

    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.drawable, 0, 0, cssW, cssH);

    var colEdges = computeEdges(state.srcW, state.cols);
    var rowEdges = computeEdges(state.srcH, state.rows);

    ctx.save();
    ctx.strokeStyle = 'rgba(91, 91, 214, 0.92)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 4]);
    var i;
    for (i = 1; i < colEdges.length - 1; i += 1) {
      var x = Math.round(colEdges[i] * scale) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, cssH);
      ctx.stroke();
    }
    for (i = 1; i < rowEdges.length - 1; i += 1) {
      var y = Math.round(rowEdges[i] * scale) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(cssW, y);
      ctx.stroke();
    }
    ctx.restore();

    // 顺序标号
    ctx.save();
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.textBaseline = 'top';
    var index = 0;
    for (var r = 0; r < state.rows; r += 1) {
      for (var c = 0; c < state.cols; c += 1) {
        index += 1;
        var cellX = Math.round(colEdges[c] * scale);
        var cellY = Math.round(rowEdges[r] * scale);
        var label = String(index);
        var textW = ctx.measureText(label).width;
        if (cellX + textW + 12 > cssW || cellY + 18 > cssH) continue;
        if (colEdges[c + 1] - colEdges[c] < 22 || rowEdges[r + 1] - rowEdges[r] < 20) continue;
        ctx.fillStyle = 'rgba(91, 91, 214, 0.86)';
        ctx.beginPath();
        var bx = cellX + 4;
        var by = cellY + 4;
        var bw = textW + 10;
        var bh = 15;
        ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, 4) : ctx.rect(bx, by, bw, bh);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label, bx + 5, by + 2.5);
      }
    }
    ctx.restore();
  }

  /* ------------------ 文件接入 ------------------ */

  function handleFile(file) {
    if (!file) return;
    showError('');
    state.busy = true;
    setHidden('filePanel', true);
    setHidden('resultPanel', true);
    clearTiles();

    decodeImage(file)
      .then(function (drawable) {
        releaseDrawable();
        state.drawable = drawable;
        state.file = file;
        state.srcW = drawable.width || drawable.naturalWidth;
        state.srcH = drawable.height || drawable.naturalHeight;
        if (!state.srcW || !state.srcH) throw new Error('无法读取图片尺寸');
        if (state.srcW > MAX_SIDE || state.srcH > MAX_SIDE) {
          throw new Error('图片尺寸过大（超过 ' + MAX_SIDE + ' px），请先压缩后再切图');
        }
        setText(
          'fileSummary',
          file.name + ' · ' + state.srcW + ' × ' + state.srcH + ' · ' + formatBytes(file.size)
        );
        setHidden('filePanel', false);
        setText('gridLabel', gridText());
        namingSample();
        drawPreview();
      })
      .catch(function (err) {
        showError(err && err.message ? err.message : '图片读取失败');
      })
      .then(function () {
        state.busy = false;
      });
  }

  function clearTiles() {
    state.tiles.forEach(function (tile) {
      if (tile.url) URL.revokeObjectURL(tile.url);
    });
    state.tiles = [];
    var list = $('resultList');
    if (list) list.innerHTML = '';
    if (state.zipUrl) {
      URL.revokeObjectURL(state.zipUrl);
      state.zipUrl = null;
    }
  }

  /* ------------------ 切图执行 ------------------ */

  function canvasToBlob(canvas, type, quality) {
    return new Promise(function (resolve, reject) {
      if (typeof canvas.toBlob === 'function') {
        canvas.toBlob(
          function (blob) {
            if (blob) resolve(blob);
            else reject(new Error('浏览器无法编码该图片'));
          },
          type,
          quality
        );
        return;
      }
      try {
        var dataUrl = canvas.toDataURL(type, quality);
        var base64 = dataUrl.split(',')[1] || '';
        var bin = atob(base64);
        var arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
        resolve(new Blob([arr], { type: type }));
      } catch (err) {
        reject(err);
      }
    });
  }

  function setProgress(percent, detail) {
    setText('percentText', Math.round(percent) + '%');
    var fill = $('progressFill');
    if (fill) fill.style.width = Math.max(0, Math.min(100, percent)) + '%';
    if (detail) setText('progressDetail', detail);
  }

  function split() {
    if (state.busy || !state.drawable) return;
    var rows = state.rows;
    var cols = state.cols;
    if (!rows || !cols || rows < 1 || cols < 1) {
      showError('行列数必须为正整数');
      return;
    }
    if (rows * cols > MAX_TILES) {
      showError('单个图片最多切成 ' + MAX_TILES + ' 张，请减少行列数');
      return;
    }
    showError('');
    state.busy = true;
    clearTiles();

    var btn = $('splitBtn');
    if (btn) btn.disabled = true;
    setHidden('progressPanel', false);
    setHidden('resultPanel', true);
    setText('stageText', '生成切片');
    setProgress(0, '正在切分 ' + rows + ' × ' + cols + ' …');

    var colEdges = computeEdges(state.srcW, cols);
    var rowEdges = computeEdges(state.srcH, rows);
    var total = rows * cols;
    var type = state.format === 'jpeg' ? 'image/jpeg' : 'image/png';
    var jobs = [];

    for (var r = 0; r < rows; r += 1) {
      for (var c = 0; c < cols; c += 1) {
        jobs.push({
          row: r + 1,
          col: c + 1,
          sx: colEdges[c],
          sy: rowEdges[r],
          sw: Math.max(1, colEdges[c + 1] - colEdges[c]),
          sh: Math.max(1, rowEdges[r + 1] - rowEdges[r])
        });
      }
    }

    var done = 0;
    var chain = Promise.resolve();

    jobs.forEach(function (job) {
      chain = chain.then(function () {
        var canvas = document.createElement('canvas');
        canvas.width = job.sw;
        canvas.height = job.sh;
        var ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('当前浏览器不支持 Canvas 2D');
        if (state.format === 'jpeg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, job.sw, job.sh);
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(state.drawable, job.sx, job.sy, job.sw, job.sh, 0, 0, job.sw, job.sh);
        return canvasToBlob(canvas, type, state.format === 'jpeg' ? state.quality : undefined).then(
          function (blob) {
            done += 1;
            state.tiles.push({
              row: job.row,
              col: job.col,
              width: job.sw,
              height: job.sh,
              blob: blob,
              name: fileNameFor(job.row, job.col)
            });
            setProgress((done / total) * 100, '已生成 ' + done + ' / ' + total + ' 张');
          }
        );
      });
    });

    chain
      .then(function () {
        setProgress(100, '全部完成');
        renderResults();
        setHidden('progressPanel', true);
        setHidden('resultPanel', false);
        setText('resultTitle', '切图完成');
      })
      .catch(function (err) {
        setHidden('progressPanel', true);
        showError(err && err.message ? err.message : '切图失败');
      })
      .then(function () {
        state.busy = false;
        if (btn) btn.disabled = false;
      });
  }

  function renderResults() {
    var list = $('resultList');
    if (!list) return;
    list.innerHTML = '';
    var totalBytes = 0;

    state.tiles.forEach(function (tile, index) {
      totalBytes += tile.blob.size;
      tile.url = URL.createObjectURL(tile.blob);

      var card = document.createElement('div');
      card.className = 'sp-tile';

      var img = document.createElement('img');
      img.className = 'sp-tile-thumb';
      img.src = tile.url;
      img.alt = tile.name;
      img.loading = 'lazy';
      card.appendChild(img);

      var name = document.createElement('span');
      name.className = 'sp-tile-name';
      name.textContent = '#' + (index + 1) + ' ' + tile.name;
      name.title = tile.name;
      card.appendChild(name);

      var meta = document.createElement('span');
      meta.className = 'sp-tile-meta';

      var sizeText = document.createElement('span');
      sizeText.textContent = tile.width + '×' + tile.height + ' · ' + formatBytes(tile.blob.size);
      meta.appendChild(sizeText);

      var link = document.createElement('a');
      link.href = tile.url;
      link.download = tile.name;
      link.textContent = '下载';
      meta.appendChild(link);

      card.appendChild(meta);
      list.appendChild(card);
    });

    setText('srcSize', state.srcW + ' × ' + state.srcH);
    setText('tileCount', state.tiles.length + ' 张');
    setText('tileTotal', formatBytes(totalBytes));
    setText('resultCount', state.tiles.length + ' 张切片');
  }

  function buildZip() {
    if (!state.tiles.length) return;
    if (typeof window.JSZip !== 'function') {
      showError('ZIP 打包组件未加载，请刷新页面后重试（也可逐张点「下载」）。');
      return;
    }
    var btn = $('zipBtn');
    if (btn) btn.disabled = true;
    setText('stageText', '打包中');
    setHidden('progressPanel', false);
    setProgress(30, '正在打包 ZIP…');

    var zip = new window.JSZip();
    state.tiles.forEach(function (tile) {
      zip.file(tile.name, tile.blob);
    });

    zip.generateAsync({ type: 'blob', compression: 'STORE' })
      .then(function (blob) {
        if (state.zipUrl) URL.revokeObjectURL(state.zipUrl);
        state.zipUrl = URL.createObjectURL(blob);
        var prefix = (state.prefix || 'slice').replace(/[\\/:*?"<>|]/g, '_').trim() || 'slice';
        saveBlob(blob, prefix + '-' + state.rows + 'x' + state.cols + '.zip');
        setProgress(100, '打包完成，已开始下载');
        setHidden('progressPanel', true);
      })
      .catch(function (err) {
        setHidden('progressPanel', true);
        showError('打包失败：' + (err && err.message ? err.message : '未知错误'));
      })
      .then(function () {
        if (btn) btn.disabled = false;
      });
  }

  function reset() {
    clearTiles();
    releaseDrawable();
    state.file = null;
    state.srcW = 0;
    state.srcH = 0;
    setHidden('filePanel', true);
    setHidden('resultPanel', true);
    setHidden('progressPanel', true);
    showError('');
    var input = $('fileInput');
    if (input) input.value = '';
  }

  /* ------------------ 设置绑定 ------------------ */

  function bindPreset() {
    var group = $('presetGroup');
    if (!group) return;
    group.addEventListener('click', function (event) {
      var btn = event.target.closest ? event.target.closest('.seg-btn') : null;
      if (!btn || !group.contains(btn)) return;
      Array.prototype.forEach.call(group.querySelectorAll('.seg-btn'), function (item) {
        item.classList.toggle('active', item === btn);
      });
      var key = btn.getAttribute('data-key');
      state.preset = key;
      if (key === 'custom') {
        setHidden('customWrap', false);
        readCustomGrid();
      } else {
        setHidden('customWrap', true);
        state.rows = parseInt(btn.getAttribute('data-rows'), 10) || 1;
        state.cols = parseInt(btn.getAttribute('data-cols'), 10) || 1;
        setText('gridLabel', gridText());
        drawPreview();
      }
    });
  }

  function readCustomGrid() {
    var rowInput = $('rowInput');
    var colInput = $('colInput');
    var rows = parseInt(rowInput ? rowInput.value : '3', 10);
    var cols = parseInt(colInput ? colInput.value : '3', 10);
    if (!rows || rows < 1) rows = 1;
    if (!cols || cols < 1) cols = 1;
    if (rows > 20) rows = 20;
    if (cols > 20) cols = 20;
    state.rows = rows;
    state.cols = cols;
    setText('gridLabel', rows * cols > MAX_TILES ? rows + ' 行 × ' + cols + ' 列，超出单次上限（' + MAX_TILES + ' 张）' : gridText());
    drawPreview();
  }

  function bindCustomInputs() {
    ['rowInput', 'colInput'].forEach(function (id) {
      var node = $(id);
      if (!node) return;
      node.addEventListener('input', readCustomGrid);
      node.addEventListener('change', readCustomGrid);
    });
  }

  function bindFormat() {
    var group = $('formatGroup');
    if (!group) return;
    group.addEventListener('click', function (event) {
      var btn = event.target.closest ? event.target.closest('.seg-btn') : null;
      if (!btn || !group.contains(btn)) return;
      Array.prototype.forEach.call(group.querySelectorAll('.seg-btn'), function (item) {
        item.classList.toggle('active', item === btn);
      });
      state.format = btn.getAttribute('data-format') || 'png';
      setHidden('qualityWrap', state.format !== 'jpeg');
      namingSample();
    });
  }

  function bindQuality() {
    var input = $('qualityInput');
    if (!input) return;
    var update = function () {
      state.quality = Math.max(0.5, Math.min(1, parseFloat(input.value) || 0.92));
      setText('qualityLabel', Math.round(state.quality * 100) + '%');
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
    update();
  }

  function bindPrefix() {
    var input = $('prefixInput');
    if (!input) return;
    var update = function () {
      state.prefix = input.value || 'slice';
      namingSample();
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
  }

  function bindDropzone() {
    var zone = $('dropZone');
    var input = $('fileInput');
    if (!zone || !input) return;

    var openPicker = function () {
      input.click();
    };

    zone.addEventListener('click', openPicker);
    zone.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openPicker();
      }
    });

    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (file) handleFile(file);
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
      if (!files || !files.length) return;
      if (files.length > 1) showError('一次只处理一张图片，已使用第一张：' + files[0].name);
      handleFile(files[0]);
    });
  }

  function bindButtons() {
    var splitBtn = $('splitBtn');
    if (splitBtn) splitBtn.addEventListener('click', split);
    var zipBtn = $('zipBtn');
    if (zipBtn) zipBtn.addEventListener('click', buildZip);
    var againBtn = $('againBtn');
    if (againBtn) againBtn.addEventListener('click', reset);
  }

  function bindResize() {
    var timer = null;
    window.addEventListener('resize', function () {
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        if (state.drawable) drawPreview();
      }, 160);
    });
  }

  function init() {
    bindDropzone();
    bindPreset();
    bindCustomInputs();
    bindFormat();
    bindQuality();
    bindPrefix();
    bindButtons();
    bindResize();
    setHidden('qualityWrap', true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();