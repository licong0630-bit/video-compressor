/* =========================================================
 * 二维码 / 条码生成 · 纯前端本地处理
 * 引擎：bwip-js 4.5.1（assets/vendor/bwip-js.min.js，UMD，全局 bwipjs）
 * 本文件是普通脚本（非 module），不能有顶层 import / export。
 * ========================================================= */

(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  /* ------------------ 类型配置 ------------------ */
  // twoD: 二维码，scale 表示每个模块的像素；一维码 scale 表示模块宽度，需配合 height
  var TYPES = [
    { group: '二维码（可扫码跳转 / 存文本）', items: [
      { id: 'qrcode', label: '二维码 QR Code', hint: '最通用：网址、文本、Wi-Fi、名片都能编', ec: true },
      { id: 'microqrcode', label: 'Micro QR（微型）', hint: '内容很短时体积更小，扫码枪支持有限', ec: true },
      { id: 'datamatrix', label: 'Data Matrix', hint: '工业 / 医疗标签常用，小尺寸仍可读' },
      { id: 'pdf417', label: 'PDF417', hint: '登机牌、证件、物流单据常见' },
      { id: 'azteccode', label: 'Aztec Code', hint: '车票、电子票券常用' }
    ] },
    { group: '一维条码（数字 / 字母串）', items: [
      { id: 'code128', label: 'Code 128', hint: '字母 + 数字 + 符号，长度不限' },
      { id: 'code39', label: 'Code 39', hint: '大写字母与数字，兼容性好' },
      { id: 'code93', label: 'Code 93', hint: '比 Code 39 更紧凑' },
      { id: 'ean13', label: 'EAN-13', hint: '商品条码，需 12 或 13 位数字' },
      { id: 'ean8', label: 'EAN-8', hint: '小包装商品码，需 7 或 8 位数字' },
      { id: 'upca', label: 'UPC-A', hint: '北美零售码，需 11 或 12 位数字' },
      { id: 'itf14', label: 'ITF-14', hint: '外箱条码，需 13 或 14 位数字' },
      { id: 'interleaved2of5', label: '交叉二五码 ITF', hint: '仅数字，长度需为偶数' }
    ] }
  ];

  var HINTS = {};
  var TYPE_META = {};
  TYPES.forEach(function (g) {
    g.items.forEach(function (it) {
      HINTS[it.id] = it.hint;
      TYPE_META[it.id] = it;
    });
  });

  /* ------------------ 元素 ------------------ */
  var typeSelect = $('barcodeType');
  var contentInput = $('barcodeText');
  var ecField = $('ecField');
  var ecSelect = $('ecLevel');
  var scaleInput = $('scaleRange');
  var scaleValue = $('scaleValue');
  var paddingInput = $('paddingRange');
  var paddingValue = $('paddingValue');
  var heightField = $('heightField');
  var heightInput = $('heightRange');
  var heightValue = $('heightValue');
  var textField = $('textField');
  var showText = $('showText');
  var fgInput = $('fgColor');
  var bgInput = $('bgColor');
  var canvas = $('barcodeCanvas');
  var emptyHint = $('qrEmpty');
  var typeHint = $('typeHint');
  var errorBox = $('errorBox');
  var downloadPng = $('downloadPng');
  var downloadSvg = $('downloadSvg');
  var copySvgBtn = $('copySvg');
  var metaLine = $('metaLine');

  if (!typeSelect || !canvas) return;

  var lastSvg = '';
  var renderTimer = null;

  /* ------------------ 初始化类型下拉 ------------------ */
  TYPES.forEach(function (g) {
    var og = document.createElement('optgroup');
    og.label = g.group;
    g.items.forEach(function (it) {
      var op = document.createElement('option');
      op.value = it.id;
      op.textContent = it.label;
      og.appendChild(op);
    });
    typeSelect.appendChild(og);
  });

  function currentType() {
    return typeSelect.value || 'qrcode';
  }

  function isTwoD(id) {
    return ['qrcode', 'microqrcode', 'datamatrix', 'pdf417', 'azteccode', 'maxicode'].indexOf(id) >= 0;
  }

  /* ------------------ UI 联动 ------------------ */
  function syncFields() {
    var id = currentType();
    var meta = TYPE_META[id] || {};
    var twoD = isTwoD(id);

    ecField.classList.toggle('hidden', !meta.ec);
    heightField.classList.toggle('hidden', twoD);
    textField.classList.toggle('hidden', twoD);

    typeHint.textContent = HINTS[id] || '';

    var ph = {
      qrcode: '输入网址或任意文本，例如 https://licong0630-bit.github.io/video-compressor/',
      microqrcode: '内容尽量短，例如数字编号',
      datamatrix: '例如 ABC-123456',
      pdf417: '例如 LICONG/WANG 20261223 PEK SHA',
      azteccode: '例如 TICKET-8842-9917',
      code128: '例如 ORD-20261223-0001',
      code39: '仅支持大写字母、数字与 - . $ / + % 空格',
      code93: '例如 INV-2026-0007',
      ean13: '12 位数字，例如 690123456789，校验位自动补全',
      ean8: '7 位数字，例如 6901234',
      upca: '11 位数字，例如 01234567890',
      itf14: '13 位数字，例如 1690123456789',
      interleaved2of5: '偶数位数字，例如 12345678'
    }[id] || '';
    contentInput.placeholder = ph;
  }

  /* ------------------ 生成 ------------------ */
  function buildOptions() {
    var id = currentType();
    var twoD = isTwoD(id);
    var opts = {
      bcid: id,
      text: contentInput.value || '',
      scale: parseInt(scaleInput.value, 10) || 4,
      barcolor: (fgInput.value || '#000000').replace('#', ''),
      backgroundcolor: (bgInput.value || '#ffffff').replace('#', ''),
      paddingwidth: parseInt(paddingInput.value, 10) || 0,
      paddingheight: parseInt(paddingInput.value, 10) || 0
    };

    if (id === 'qrcode' || id === 'microqrcode') {
      opts.eclevel = ecSelect.value || 'M';
    }
    if (!twoD) {
      opts.height = (parseInt(heightInput.value, 10) || 15);
    }
    if (!twoD && showText && showText.checked) {
      opts.includetext = true;
      opts.textxalign = 'center';
    }
    return opts;
  }

  function clearError() {
    errorBox.classList.add('hidden');
    errorBox.textContent = '';
  }

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.classList.remove('hidden');
  }

  function setOutputsEnabled(on) {
    [downloadPng, downloadSvg, copySvgBtn].forEach(function (el) {
      if (!el) return;
      el.classList.toggle('is-disabled', !on);
      el.setAttribute('aria-disabled', on ? 'false' : 'true');
    });
  }

  function render() {
    var opts = buildOptions();
    var raw = (opts.text || '').trim();

    if (!raw) {
      canvas.classList.add('hidden');
      if (emptyHint) emptyHint.classList.remove('hidden');
      if (metaLine) metaLine.textContent = '等待输入内容';
      lastSvg = '';
      setOutputsEnabled(false);
      clearError();
      return;
    }

    try {
      bwipjs.toCanvas(canvas, opts);
      canvas.classList.remove('hidden');
      if (emptyHint) emptyHint.classList.add('hidden');
      clearError();
      setOutputsEnabled(true);

      lastSvg = '';
      try { lastSvg = bwipjs.toSVG(opts); } catch (e) { lastSvg = ''; }

      if (metaLine) {
        metaLine.textContent = '输出尺寸 ' + canvas.width + ' × ' + canvas.height + ' px（'
          + (isTwoD(opts.bcid) ? '模块尺寸 ' + opts.scale + 'px' : '条宽比 ' + opts.scale + '，条高 ' + opts.height + 'mm')
          + '）';
      }
    } catch (err) {
      canvas.classList.add('hidden');
      if (emptyHint) emptyHint.classList.remove('hidden');
      lastSvg = '';
      setOutputsEnabled(false);
      var msg = (err && err.message) ? String(err.message) : '生成失败';
      showError('这个内容不符合所选码制要求：' + msg);
    }
  }

  function scheduleRender() {
    if (renderTimer) clearTimeout(renderTimer);
    renderTimer = setTimeout(render, 120);
  }

  /* ------------------ 下载 ------------------ */
  function stamp() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }

  function isDisabled(el) {
    return !el || el.classList.contains('is-disabled');
  }

  if (downloadPng) {
    downloadPng.addEventListener('click', function (e) {
      e.preventDefault();
      if (isDisabled(downloadPng)) return;
      canvas.toBlob(function (blob) {
        if (!blob) return;
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = currentType() + '-' + stamp() + '.png';
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
      }, 'image/png');
    });
  }

  if (downloadSvg) {
    downloadSvg.addEventListener('click', function (e) {
      e.preventDefault();
      if (isDisabled(downloadSvg)) return;
      if (!lastSvg) {
        try { lastSvg = bwipjs.toSVG(buildOptions()); } catch (err) { showError('SVG 导出失败：' + err.message); return; }
      }
      var blob = new Blob([lastSvg], { type: 'image/svg+xml' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = currentType() + '-' + stamp() + '.svg';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    });
  }

  if (copySvgBtn) {
    copySvgBtn.addEventListener('click', function () {
      if (isDisabled(copySvgBtn)) return;
      var svg = lastSvg;
      if (!svg) { try { svg = bwipjs.toSVG(buildOptions()); } catch (e) { return; } }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(svg).then(function () {
          copySvgBtn.textContent = '已复制';
          setTimeout(function () { copySvgBtn.textContent = '复制 SVG 代码'; }, 1500);
        }).catch(function () { showError('浏览器拒绝了剪贴板写入'); });
      } else {
        showError('当前浏览器不支持剪贴板写入');
      }
    });
  }

  /* ------------------ 事件绑定 ------------------ */
  typeSelect.addEventListener('change', function () {
    syncFields();
    render();
  });
  contentInput.addEventListener('input', scheduleRender);
  if (ecSelect) ecSelect.addEventListener('change', render);
  if (showText) showText.addEventListener('change', render);
  fgInput.addEventListener('input', render);
  bgInput.addEventListener('input', render);

  scaleInput.addEventListener('input', function () {
    scaleValue.textContent = scaleInput.value;
    scheduleRender();
  });
  paddingInput.addEventListener('input', function () {
    paddingValue.textContent = paddingInput.value;
    scheduleRender();
  });
  if (heightInput) {
    heightInput.addEventListener('input', function () {
      heightValue.textContent = heightInput.value;
      scheduleRender();
    });
  }

  /* ------------------ 启动 ------------------ */
  syncFields();
  scaleValue.textContent = scaleInput.value;
  paddingValue.textContent = paddingInput.value;
  if (heightValue) heightValue.textContent = heightInput.value;

  if (window.bwipjs) {
    contentInput.value = 'https://licong0630-bit.github.io/video-compressor/';
    render();
  } else {
    showError('条码引擎加载失败，请刷新页面重试。');
  }
})();
