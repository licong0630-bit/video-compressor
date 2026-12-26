/* =========================================================
 * 阿氓-便捷工具箱 · 图片拼接（竖向长图 / 横向长图 / 宫格拼图）
 * 纯前端本地处理：Canvas 等比缩放 + 顺序绘制，不请求网络
 * 页面：image-stitch.html（data-tool="image-stitch"）
 * ========================================================= */

(function () {
  'use strict';

  var MAX_IMAGES = 30;
  var MAX_SIDE = 16384;
  var MAX_PIXELS = 100000000; // 约 1 亿像素，避免移动端 OOM

  var state = {
    items: [],
    mode: 'vertical',
    strategy: 'min',
    customSize: 1080,
    cols: 3,
    gap: 0,
    radius: 0,
    bg: '#ffffff',
    transparent: false,
    format: 'png',
    quality: 0.92,
    blob: null,
    blobName: '',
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

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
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
    return new Promise(function (resolve, reject) {
      if (typeof window.createImageBitmap === 'function') {
        try {
          window
            .createImageBitmap(file, { imageOrientation: 'from-image' })
            .then(function (bitmap) {
              if (bitmap && bitmap.width && bitmap.height) resolve(bitmap);
              else throw new Error('empty bitmap');
            })
            .catch(function () {
              loadViaImage(file, resolve, reject);
            });
          return;
        } catch (err) {
          /* 走 <img> 兜底 */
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
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 20000);
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      reject(new Error('图片解码失败：' + file.name));
    };
    img.src = url;
  }

  /* ------------------ 布局计算 ------------------ */

  function pickCommon(values, strategy, custom) {
    if (!values.length) return custom;
    if (strategy === 'max') return Math.max.apply(null, values);
    if (strategy === 'custom') return custom;
    return Math.min.apply(null, values);
  }

  function computeLayout() {
    var items = state.items;
    var gap = state.gap;
    var layout = { W: 0, H: 0, cells: [], mode: state.mode };

    if (!items.length) return layout;

    if (state.mode === 'vertical') {
      var widths = items.map(function (item) {
        return item.w;
      });
      var targetW = Math.round(clamp(pickCommon(widths, state.strategy, state.customSize), 16, MAX_SIDE));
      var y = 0;
      items.forEach(function (item, index) {
        var w = targetW;
        var h = Math.max(1, Math.round((item.h * targetW) / item.w));
        layout.cells.push({ item: item, x: 0, y: y, w: w, h: h });
        y += h + (index < items.length - 1 ? gap : 0);
      });
      layout.W = targetW;
      layout.H = y;
      return layout;
    }

    if (state.mode === 'horizontal') {
      var heights = items.map(function (item) {
        return item.h;
      });
      var targetH = Math.round(clamp(pickCommon(heights, state.strategy, state.customSize), 16, MAX_SIDE));
      var x = 0;
      items.forEach(function (item, index) {
        var h = targetH;
        var w = Math.max(1, Math.round((item.w * targetH) / item.h));
        layout.cells.push({ item: item, x: x, y: 0, w: w, h: h });
        x += w + (index < items.length - 1 ? gap : 0);
      });
      layout.W = x;
      layout.H = targetH;
      return layout;
    }

    // 宫格拼图
    var gridCols = Math.round(clamp(state.cols, 1, 6));
    var gridWidths = items.map(function (item) {
      return item.w;
    });
    var cellW = Math.round(clamp(pickCommon(gridWidths, state.strategy, state.customSize), 16, MAX_SIDE));
    var scaledHeights = items.map(function (item) {
      return Math.max(1, Math.round((item.h * cellW) / item.w));
    });
    var cellH = Math.max.apply(null, scaledHeights);
    var rows = Math.ceil(items.length / gridCols);

    items.forEach(function (item, index) {
      var r = Math.floor(index / gridCols);
      var c = index % gridCols;
      var cellX = c * (cellW + gap);
      var cellY = r * (cellH + gap);
      var h = scaledHeights[index];
      layout.cells.push({
        item: item,
        x: cellX,
        y: cellY + Math.round((cellH - h) / 2),
        w: cellW,
        h: h,
        cellX: cellX,
        cellY: cellY,
        cellW: cellW,
        cellH: cellH
      });
    });
    layout.W = gridCols * cellW + gap * (gridCols - 1);
    layout.H = rows * cellH + gap * (rows - 1);
    return layout;
  }

  function shrinkFactor(W, H) {
    var factor = 1;
    if (W > MAX_SIDE) factor = Math.min(factor, MAX_SIDE / W);
    if (H > MAX_SIDE) factor = Math.min(factor, MAX_SIDE / H);
    var pixels = W * H;
    if (pixels > MAX_PIXELS) factor = Math.min(factor, Math.sqrt(MAX_PIXELS / pixels));
    return factor;
  }

  /* ------------------ 绘制 ------------------ */

  function roundRectPath(ctx, x, y, w, h, r) {
    var radius = Math.max(0, Math.min(r, Math.floor(Math.min(w, h) / 2)));
    if (radius <= 0) {
      ctx.rect(x, y, w, h);
      return;
    }
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.arcTo(x + w, y, x + w, y + radius, radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
    ctx.lineTo(x + radius, y + h);
    ctx.arcTo(x, y + h, x, y + h - radius, radius);
    ctx.lineTo(x, y + radius);
    ctx.arcTo(x, y, x + radius, y, radius);
    ctx.closePath();
  }

  function useTransparent() {
    return state.transparent && state.format === 'png';
  }

  function paint(ctx, layout, factor, radiusScale) {
    var W = Math.max(1, Math.round(layout.W * factor));
    var H = Math.max(1, Math.round(layout.H * factor));
    ctx.clearRect(0, 0, W, H);
    if (!useTransparent()) {
      ctx.fillStyle = state.bg;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    var radius = state.radius * (radiusScale === undefined ? factor : radiusScale);
    layout.cells.forEach(function (cell) {
      var x = cell.x * factor;
      var y = cell.y * factor;
      var w = cell.w * factor;
      var h = cell.h * factor;
      ctx.save();
      ctx.beginPath();
      roundRectPath(ctx, x, y, w, h, radius);
      ctx.clip();
      try {
        ctx.drawImage(cell.item.drawable, x, y, w, h);
      } catch (err) {
        /* 单张绘制失败不阻断整体 */
      }
      ctx.restore();
    });
  }

  function drawPreview() {
    var canvas = $('stitchPreview');
    if (!canvas) return;
    if (!state.items.length) return;
    var layout = computeLayout();
    if (!layout.W || !layout.H) return;

    var wrap = canvas.parentElement;
    var wrapWidth = wrap ? wrap.clientWidth - 28 : 720;
    var maxW = Math.max(240, Math.min(wrapWidth > 0 ? wrapWidth : 720, 860));
    var maxH = 560;
    var factor = Math.min(maxW / layout.W, maxH / layout.H, 1);
    var cssW = Math.max(1, Math.round(layout.W * factor));
    var cssH = Math.max(1, Math.round(layout.H * factor));
    var dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';

    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    paint(ctx, layout, factor, state.radius * factor);

    var shrink = shrinkFactor(layout.W, layout.H);
    var outW = Math.round(layout.W * shrink);
    var outH = Math.round(layout.H * shrink);
    var text = '输出尺寸：' + outW + ' × ' + outH + ' px（预览为缩放显示）';
    if (shrink < 1) {
      text += ' · 超出浏览器画布上限，导出时会等比缩小到该尺寸';
    }
    setText('layoutHint', text);
  }

  /* ------------------ 顺序列表 ------------------ */

  function renderOrderList() {
    var list = $('orderList');
    if (!list) return;
    list.innerHTML = '';
    state.items.forEach(function (item, index) {
      var row = document.createElement('div');
      row.className = 'st-order-row';

      var idx = document.createElement('span');
      idx.className = 'st-order-idx';
      idx.textContent = String(index + 1);
      row.appendChild(idx);

      var thumb = document.createElement('img');
      thumb.className = 'st-order-thumb';
      thumb.src = item.thumbUrl;
      thumb.alt = item.name;
      row.appendChild(thumb);

      var main = document.createElement('div');
      main.className = 'st-order-main';
      var name = document.createElement('span');
      name.className = 'st-order-name';
      name.textContent = item.name;
      name.title = item.name;
      main.appendChild(name);
      var meta = document.createElement('span');
      meta.className = 'st-order-meta';
      meta.textContent = item.w + ' × ' + item.h + ' · ' + formatBytes(item.size);
      main.appendChild(meta);
      row.appendChild(main);

      var btns = document.createElement('div');
      btns.className = 'st-order-btns';
      btns.appendChild(miniBtn('↑', '上移', index === 0, function () {
        moveItem(index, -1);
      }));
      btns.appendChild(miniBtn('↓', '下移', index === state.items.length - 1, function () {
        moveItem(index, 1);
      }));
      btns.appendChild(miniBtn('✕', '移除', false, function () {
        removeItem(index);
      }));
      row.appendChild(btns);

      list.appendChild(row);
    });
  }

  function miniBtn(label, title, disabled, handler) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'st-mini-btn';
    btn.textContent = label;
    btn.title = title;
    btn.setAttribute('aria-label', title);
    if (disabled) {
      btn.disabled = true;
    } else {
      btn.addEventListener('click', handler);
    }
    return btn;
  }

  function moveItem(index, delta) {
    var target = index + delta;
    if (target < 0 || target >= state.items.length) return;
    var items = state.items.slice();
    var tmp = items[index];
    items[index] = items[target];
    items[target] = tmp;
    state.items = items;
    renderOrderList();
    drawPreview();
    setHidden('resultPanel', true);
  }

  function removeItem(index) {
    var item = state.items[index];
    if (item && item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
    if (item && item.drawable && typeof item.drawable.close === 'function') {
      try {
        item.drawable.close();
      } catch (err) {
        /* 忽略 */
      }
    }
    state.items.splice(index, 1);
    renderOrderList();
    updateSummary();
    setHidden('resultPanel', true);
    if (!state.items.length) {
      setHidden('filePanel', true);
      return;
    }
    drawPreview();
  }

  function updateSummary() {
    var count = state.items.length;
    var hint = $('pickHint');
    if (hint) hint.textContent = '支持 JPG / PNG / WEBP / BMP，可继续追加（最多 ' + MAX_IMAGES + ' 张）';
    setText('fileSummary', '已选择 ' + count + ' 张图片（按下方顺序拼接）');
  }

  /* ------------------ 文件接入 ------------------ */

  function addFiles(fileList) {
    if (!fileList || !fileList.length) return;
    var files = Array.prototype.slice.call(fileList);
    var images = files.filter(function (file) {
      return /^image\//.test(file.type) || /\.(jpe?g|png|webp|bmp)$/i.test(file.name);
    });
    if (!images.length) {
      showError('没有识别到图片文件，支持 JPG / PNG / WEBP / BMP');
      return;
    }
    var room = MAX_IMAGES - state.items.length;
    if (room <= 0) {
      showError('最多支持 ' + MAX_IMAGES + ' 张图片，请先移除部分图片再添加');
      return;
    }
    if (images.length > room) {
      images = images.slice(0, room);
      showError('单次最多 ' + MAX_IMAGES + ' 张，已只加入前 ' + room + ' 张');
    } else {
      showError('');
    }

    state.busy = true;
    setHidden('resultPanel', true);

    var chain = Promise.resolve();
    images.forEach(function (file) {
      chain = chain
        .then(function () {
          return decodeImage(file).then(function (drawable) {
            var w = drawable.width || drawable.naturalWidth;
            var h = drawable.height || drawable.naturalHeight;
            if (!w || !h) throw new Error('无法读取尺寸：' + file.name);
            state.items.push({
              id: state.nextId++,
              name: file.name,
              size: file.size,
              w: w,
              h: h,
              drawable: drawable,
              thumbUrl: URL.createObjectURL(file)
            });
          });
        })
        .catch(function (err) {
          showError(err && err.message ? err.message : '有图片读取失败，已跳过');
        });
    });

    chain.then(function () {
      state.busy = false;
      if (!state.items.length) return;
      setHidden('filePanel', false);
      renderOrderList();
      updateSummary();
      drawPreview();
    });
  }

  /* ------------------ 生成 ------------------ */

  function setProgress(percent, detail) {
    setText('percentText', Math.round(percent) + '%');
    var fill = $('progressFill');
    if (fill) fill.style.width = clamp(percent, 0, 100) + '%';
    if (detail) setText('progressDetail', detail);
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise(function (resolve, reject) {
      if (typeof canvas.toBlob === 'function') {
        canvas.toBlob(
          function (blob) {
            if (blob) resolve(blob);
            else reject(new Error('浏览器无法编码该尺寸的图片'));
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

  function generate() {
    if (state.busy) return;
    if (state.items.length < 1) {
      showError('请先添加图片');
      return;
    }
    showError('');
    state.busy = true;
    var btn = $('stitchBtn');
    if (btn) btn.disabled = true;

    var layout = computeLayout();
    var factor = shrinkFactor(layout.W, layout.H);
    var outW = Math.max(1, Math.round(layout.W * factor));
    var outH = Math.max(1, Math.round(layout.H * factor));

    setHidden('progressPanel', false);
    setHidden('resultPanel', true);
    setText('stageText', '生成拼接图');
    setProgress(25, '正在生成 ' + outW + ' × ' + outH + ' 画布…');

    setTimeout(function () {
      var canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      var ctx = canvas.getContext('2d');
      if (!ctx) {
        state.busy = false;
        if (btn) btn.disabled = false;
        setHidden('progressPanel', true);
        showError('当前浏览器不支持 Canvas 2D，无法拼接');
        return;
      }

      paint(ctx, layout, factor);
      setProgress(65, '正在编码 ' + (state.format === 'jpeg' ? 'JPEG' : 'PNG') + '…');

      var type = state.format === 'jpeg' ? 'image/jpeg' : 'image/png';
      canvasToBlob(canvas, type, state.format === 'jpeg' ? state.quality : undefined)
        .then(function (blob) {
          state.blob = blob;
          state.blobName = 'stitch-' + state.mode + '-' + outW + 'x' + outH + (state.format === 'jpeg' ? '.jpg' : '.png');
          setProgress(100, '完成');

          var resultCanvas = $('resultCanvas');
          if (resultCanvas) {
            var wrap = resultCanvas.parentElement;
            var wrapWidth = wrap ? wrap.clientWidth - 28 : 720;
            var maxW = Math.max(240, Math.min(wrapWidth > 0 ? wrapWidth : 720, 860));
            var fit = Math.min(maxW / outW, 560 / outH, 1);
            var cssW = Math.max(1, Math.round(outW * fit));
            var cssH = Math.max(1, Math.round(outH * fit));
            var dpr = Math.min(window.devicePixelRatio || 1, 2);
            resultCanvas.width = Math.round(cssW * dpr);
            resultCanvas.height = Math.round(cssH * dpr);
            resultCanvas.style.width = cssW + 'px';
            resultCanvas.style.height = cssH + 'px';
            var rctx = resultCanvas.getContext('2d');
            if (rctx) {
              rctx.setTransform(dpr, 0, 0, dpr, 0, 0);
              rctx.clearRect(0, 0, cssW, cssH);
              rctx.imageSmoothingQuality = 'high';
              rctx.drawImage(canvas, 0, 0, cssW, cssH);
            }
          }

          canvas.width = 1;
          canvas.height = 1;

          setText('outSize', outW + ' × ' + outH);
          setText('imgCount', state.items.length + ' 张');
          setText('outWeight', formatBytes(blob.size));
          setText('resultCount', state.mode === 'grid' ? '宫格拼图' : state.mode === 'vertical' ? '竖向长图' : '横向长图');
          setText('resultTitle', '拼接完成');
          setText(
            'resultNote',
            factor < 1
              ? '原尺寸超过浏览器画布上限，已等比缩小到 ' + outW + ' × ' + outH + ' 导出；如需更大尺寸请减少图片数量或降低统一尺寸。'
              : '图片已生成在浏览器内存中，关闭页面后会清除，请及时保存。'
          );

          setHidden('progressPanel', true);
          setHidden('resultPanel', false);
        })
        .catch(function (err) {
          setHidden('progressPanel', true);
          showError(err && err.message ? err.message : '拼接失败');
        })
        .then(function () {
          state.busy = false;
          if (btn) btn.disabled = false;
        });
    }, 30);
  }

  function download() {
    if (!state.blob) {
      showError('还没有生成结果');
      return;
    }
    saveBlob(state.blob, state.blobName || 'stitch.png');
  }

  function resetAll() {
    state.items.forEach(function (item) {
      if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl);
      if (item.drawable && typeof item.drawable.close === 'function') {
        try {
          item.drawable.close();
        } catch (err) {
          /* 忽略 */
        }
      }
    });
    state.items = [];
    state.blob = null;
    var list = $('orderList');
    if (list) list.innerHTML = '';
    setHidden('filePanel', true);
    setHidden('resultPanel', true);
    setHidden('progressPanel', true);
    showError('');
    var input = $('fileInput');
    if (input) input.value = '';
  }

  /* ------------------ 事件绑定 ------------------ */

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

  function bindMode() {
    var group = $('modeGroup');
    if (!group) return;
    group.addEventListener('click', function (event) {
      var btn = event.target.closest ? event.target.closest('.seg-btn') : null;
      if (!btn || !group.contains(btn)) return;
      Array.prototype.forEach.call(group.querySelectorAll('.seg-btn'), function (item) {
        item.classList.toggle('active', item === btn);
      });
      state.mode = btn.getAttribute('data-mode') || 'vertical';
      setHidden('colsWrap', state.mode !== 'grid');
      updateStrategyHint();
      setHidden('resultPanel', true);
      drawPreview();
    });
  }

  function updateStrategyHint() {
    var target = state.mode === 'vertical' ? '统一宽度' : state.mode === 'horizontal' ? '统一高度' : '统一单元格宽度';
    setText(
      'strategyHint',
      state.mode === 'vertical'
        ? '竖向长图：按选定规则' + target + '，各图等比缩放后从上到下排列。'
        : state.mode === 'horizontal'
          ? '横向长图：按选定规则' + target + '，各图等比缩放后从左到右排列。'
          : '宫格拼图：按选定规则' + target + '，先定列数再自动排行，每格内等比居中。'
    );
  }

  function bindStrategy() {
    var select = $('strategySelect');
    var input = $('sizeInput');
    if (select) {
      select.addEventListener('change', function () {
        state.strategy = select.value;
        setHidden('sizeInput', select.value !== 'custom');
        if (select.value === 'custom' && input) {
          input.value = String(state.customSize);
        }
        setHidden('resultPanel', true);
        drawPreview();
      });
    }
    if (input) {
      var update = function () {
        var value = parseInt(input.value, 10);
        if (!value || value < 40) value = 40;
        if (value > MAX_SIDE) value = MAX_SIDE;
        state.customSize = value;
        setHidden('resultPanel', true);
        drawPreview();
      };
      input.addEventListener('change', update);
      input.addEventListener('input', update);
    }
  }

  function bindCols() {
    var input = $('colsInput');
    if (!input) return;
    var update = function () {
      var value = parseInt(input.value, 10);
      if (!value || value < 1) value = 1;
      if (value > 6) value = 6;
      state.cols = value;
      setHidden('resultPanel', true);
      drawPreview();
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
  }

  function bindRange(id, key, labelId, unitSuffix) {
    var input = $(id);
    if (!input) return;
    var update = function () {
      var value = parseInt(input.value, 10);
      if (!value || value < 0) value = 0;
      state[key] = value;
      setText(labelId, value + unitSuffix);
      setHidden('resultPanel', true);
      drawPreview();
    };
    input.addEventListener('input', update);
    input.addEventListener('change', update);
    update();
  }

  function bindBg() {
    var color = $('bgColorInput');
    if (color) {
      color.addEventListener('input', function () {
        state.bg = color.value || '#ffffff';
        setHidden('resultPanel', true);
        drawPreview();
      });
      color.addEventListener('change', function () {
        state.bg = color.value || '#ffffff';
        setHidden('resultPanel', true);
        drawPreview();
      });
    }
    var transparent = $('transparentInput');
    if (transparent) {
      transparent.addEventListener('change', function () {
        state.transparent = !!transparent.checked;
        setHidden('resultPanel', true);
        drawPreview();
      });
    }
  }

  function bindFormat() {
    var group = $('formatGroup');
    if (group) {
      group.addEventListener('click', function (event) {
        var btn = event.target.closest ? event.target.closest('.seg-btn') : null;
        if (!btn || !group.contains(btn)) return;
        Array.prototype.forEach.call(group.querySelectorAll('.seg-btn'), function (item) {
          item.classList.toggle('active', item === btn);
        });
        state.format = btn.getAttribute('data-format') || 'png';
        setHidden('qualityWrap', state.format !== 'jpeg');
        setHidden('resultPanel', true);
        drawPreview();
      });
    }
    var quality = $('qualityInput');
    if (quality) {
      var update = function () {
        state.quality = clamp(parseFloat(quality.value) || 0.92, 0.5, 1);
        setText('qualityLabel', Math.round(state.quality * 100) + '%');
        setHidden('resultPanel', true);
      };
      quality.addEventListener('input', update);
      quality.addEventListener('change', update);
      update();
    }
  }

  function bindButtons() {
    var stitchBtn = $('stitchBtn');
    if (stitchBtn) stitchBtn.addEventListener('click', generate);
    var downloadBtn = $('downloadBtn');
    if (downloadBtn) downloadBtn.addEventListener('click', download);
    var regenBtn = $('regenBtn');
    if (regenBtn) {
      regenBtn.addEventListener('click', function () {
        setHidden('resultPanel', true);
        var canvas = $('stitchPreview');
        if (canvas && canvas.scrollIntoView) canvas.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
    var againBtn = $('againBtn');
    if (againBtn) againBtn.addEventListener('click', resetAll);
    var clearBtn = $('clearBtn');
    if (clearBtn) clearBtn.addEventListener('click', resetAll);
  }

  function bindResize() {
    var timer = null;
    window.addEventListener('resize', function () {
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        if (state.items.length) drawPreview();
      }, 160);
    });
  }

  function init() {
    bindDropzone();
    bindMode();
    bindStrategy();
    bindCols();
    bindRange('gapInput', 'gap', 'gapLabel', ' px');
    bindRange('radiusInput', 'radius', 'radiusLabel', ' px');
    bindBg();
    bindFormat();
    bindButtons();
    bindResize();
    updateStrategyHint();
    setHidden('qualityWrap', true);
    setHidden('colsWrap', true);
    setHidden('sizeInput', true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();