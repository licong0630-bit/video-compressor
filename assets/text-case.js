/* =========================================================
 * 阿氓-便捷工具箱 · 英文大小写转换
 * 纯前端本地处理：不做任何上传，不请求网络
 * 页面：text-case.html　埋点 page='tools'，起手 jobStart，结束 jobEnd
 * ========================================================= */

(function () {
  'use strict';

  var MAX_LEN = 5000;
  var TOOL = 'text-case';

  /* ------------------ 词库（标题大小写的缩写 / 品牌原样输出） ------------------ */

  var BRAND = {
    IOS: 'iOS',
    MACOS: 'macOS',
    IPHONE: 'iPhone',
    IPAD: 'iPad',
    IWATCH: 'iWatch',
    ICLOUD: 'iCloud',
    GITHUB: 'GitHub',
    GITLAB: 'GitLab',
    JAVASCRIPT: 'JavaScript',
    TYPESCRIPT: 'TypeScript',
    NODEJS: 'Node.js',
    YOUTUBE: 'YouTube',
    OPENAI: 'OpenAI',
    WECHAT: 'WeChat',
    PAYPAL: 'PayPal',
    POWERPOINT: 'PowerPoint',
    WORDPRESS: 'WordPress'
  };

  var ABBR_LIST = [
    'API', 'APIS', 'AI', 'BIOS', 'CDN', 'CLI', 'CMS', 'CPU', 'CSS', 'CSV', 'DB', 'DNS', 'DOM',
    'FAQ', 'FPS', 'GIF', 'GPU', 'GUI', 'HTML', 'HTTP', 'HTTPS', 'ID', 'IP', 'JPEG', 'JPG', 'JS',
    'JSON', 'MAC', 'MP3', 'MP4', 'MVP', 'OS', 'PDF', 'PNG', 'PPT', 'PPTX', 'RAM', 'SDK', 'SEO',
    'SQL', 'SVG', 'TS', 'UI', 'URL', 'USB', 'UX', 'VR', 'WASM', 'WEBP', 'XML', 'XLSX', 'YAML',
    'ZIP', 'DOCX', 'EXE', 'RAM', 'ROM', 'SSD', 'HDD', 'VPN', 'LAN', 'WAN', 'FTP', 'SSH', 'RSS'
  ];

  var ABBR = {};
  ABBR_LIST.forEach(function (w) { ABBR[w] = w; });

  // 标题大小写里通常保持小写的虚词
  var SMALL = [
    'a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'so', 'yet', 'at', 'by', 'in', 'of', 'on',
    'to', 'up', 'as', 'per', 'via', 'vs', 'with', 'from', 'into', 'onto', 'over', 'off', 'out',
    'is', 'are', 'was', 'were', 'be', 'been', 'it', 'its', 'than', 'that', 'this'
  ];

  var DEFAULT_WORDS = [
    'iPhone', 'iPad', 'macOS', 'iOS', 'GitHub', 'JavaScript', 'TypeScript',
    'YouTube', 'PowerPoint', 'Word', 'Excel', 'Photoshop'
  ].join('\n');

  /* ------------------ DOM ------------------ */

  var srcText = document.getElementById('srcText');
  var srcCount = document.getElementById('srcCount');
  var outPanel = document.getElementById('outPanel');
  var outText = document.getElementById('outText');
  var outCount = document.getElementById('outCount');
  var wordWrap = document.getElementById('wordWrap');
  var wordInput = document.getElementById('wordInput');
  var wordReset = document.getElementById('wordReset');
  var toastBox = document.getElementById('tcToast');
  var errorBox = document.getElementById('errorBox');

  if (!srcText || !srcCount) return;

  var opts = { autoCopy: 'no', newBox: 'no', wordList: 'no' };

  /* ------------------ 工具函数 ------------------ */

  function each(nodes, fn) {
    Array.prototype.forEach.call(nodes || [], fn);
  }

  function escapeReg(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function showError(msg) {
    if (!errorBox) return;
    errorBox.textContent = msg;
    errorBox.classList.remove('hidden');
    errorBox.removeAttribute('hidden');
  }

  function clearError() {
    if (!errorBox) return;
    errorBox.classList.add('hidden');
    errorBox.setAttribute('hidden', '');
  }

  var toastTimer = null;
  function toast(msg) {
    if (!toastBox) return;
    toastBox.textContent = msg;
    toastBox.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastBox.classList.remove('show'); }, 1800);
  }

  function updateCount(node, len) {
    if (!node) return;
    node.textContent = len + ' / ' + MAX_LEN;
    node.classList.toggle('over', len >= MAX_LEN);
  }

  function isYes(key) { return opts[key] === 'yes'; }

  function currentInput() {
    if (isYes('newBox') && outText && outText.value) return outText.value;
    return srcText.value;
  }

  /* ------------------ 占位符保护（原样输出词库） ------------------ */

  var PH_OPEN = '\uE000';
  var PH_CLOSE = '\uE001';
  var PH_SPLIT = /(\uE000\d+\uE001)/;
  var PH_TEST = /^\uE000\d+\uE001$/;

  function parseWords() {
    if (!isYes('wordList') || !wordInput) return [];
    var raw = wordInput.value || '';
    var list = raw.split(/[\n,，;；]+/).map(function (w) { return w.trim(); }).filter(Boolean);
    // 长词优先，避免短词抢先匹配
    list.sort(function (a, b) { return b.length - a.length; });
    return list.slice(0, 200);
  }

  function protectWords(text) {
    var words = parseWords();
    if (!words.length) return { text: text, store: [] };
    var store = [];
    var out = text;
    words.forEach(function (w) {
      var re = new RegExp(escapeReg(w), 'gi');
      out = out.replace(re, function () {
        // 原样输出词库：按词库中定义的写法回填，而不是保留原文的大小写
        store.push(w);
        return PH_OPEN + (store.length - 1) + PH_CLOSE;
      });
    });
    return { text: out, store: store };
  }

  function restoreWords(text, store) {
    if (!store.length) return text;
    return text.replace(/\uE000(\d+)\uE001/g, function (m, i) {
      var v = store[Number(i)];
      return v == null ? '' : v;
    });
  }

  function applyToSegments(text, fn) {
    if (text.indexOf(PH_OPEN) < 0) return fn(text);
    return text.split(PH_SPLIT).map(function (p) {
      return PH_TEST.test(p) ? p : fn(p);
    }).join('');
  }

  /* ------------------ 大小写转换 ------------------ */

  var WORD_RE = /[A-Za-z][A-Za-z0-9'’]*/g;

  function toUpper(s) { return s.toUpperCase(); }
  function toLower(s) { return s.toLowerCase(); }

  // 每个单词首字母大写（依赖空格分隔，符合截图提示）
  function wordUpper(s) {
    return s.replace(/(^|[ \t\u3000])([a-z])/g, function (m, p1, p2) {
      return p1 + p2.toUpperCase();
    });
  }

  // 每个单词首字母小写
  function wordLower(s) {
    return s.replace(/(^|[ \t\u3000])([A-Z])/g, function (m, p1, p2) {
      return p1 + p2.toLowerCase();
    });
  }

  // 句子首字母大写：句首与 . ! ? , 之后的第一个字母
  function sentenceCase(s) {
    return s.replace(/(^|[.!?,]\s*|\n\s*)([a-z])/g, function (m, p1, p2) {
      return p1 + p2.toUpperCase();
    });
  }

  // 标题大小写：实词首字母大写、虚词小写、缩写与品牌词原样
  function titleCase(s) {
    var tokens = s.split(/(\s+)/);
    var wordCount = 0;
    tokens.forEach(function (t) {
      if (t && !/^\s+$/.test(t)) wordCount++;
    });
    var idx = 0;
    return tokens.map(function (t) {
      if (!t || /^\s+$/.test(t)) return t;
      var isFirst = idx === 0;
      var isLast = idx === wordCount - 1;
      idx++;
      return t.replace(WORD_RE, function (w) {
        var up = w.toUpperCase();
        if (BRAND[up]) return BRAND[up];
        if (ABBR[up]) return ABBR[up];
        var low = w.toLowerCase();
        if (!isFirst && !isLast && SMALL.indexOf(low) >= 0) return low;
        return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      });
    }).join('');
  }

  var CASE_FNS = {
    upper: toUpper,
    lower: toLower,
    'word-upper': wordUpper,
    'word-lower': wordLower,
    sentence: sentenceCase,
    title: titleCase
  };

  /* ------------------ 符号与格式转换 ------------------ */

  var CAMEL_HEAD = /([A-Z]+)([A-Z][a-z])/g;
  var CAMEL_TAIL = /([a-z0-9])([A-Z])/g;

  function toCamel(s) {
    var words = s.trim().split(/[\s_\u3000]+/).filter(Boolean);
    if (!words.length) return '';
    return words.map(function (w, i) {
      if (i === 0) return w.charAt(0).toLowerCase() + w.slice(1);
      return w.charAt(0).toUpperCase() + w.slice(1);
    }).join('');
  }

  function camelTo(s, sep, lower) {
    var out = s.replace(CAMEL_HEAD, '$1' + sep + '$2').replace(CAMEL_TAIL, '$1' + sep + '$2');
    out = out.replace(new RegExp(escapeReg(sep) + '{2,}', 'g'), sep);
    return lower ? out.toLowerCase() : out;
  }

  function stripSymbol(s) {
    try {
      return s.replace(/[^\p{L}\p{N}\s]/gu, '');
    } catch (e) {
      return s.replace(/[^\w\s\u4e00-\u9fa5]/g, '');
    }
  }

  var OPS = {
    'space-underscore': function (s) { return s.replace(/[ \t\u3000]+/g, '_'); },
    'to-camel': toCamel,
    'camel-underscore': function (s) { return camelTo(s, '_', true); },
    'camel-space': function (s) { return camelTo(s, ' ', false); },
    'space-hyphen': function (s) { return s.replace(/[ \t\u3000]+/g, '-'); },
    'underscore-hyphen': function (s) { return s.replace(/_/g, '-'); },
    'hyphen-underscore': function (s) { return s.replace(/-/g, '_'); },
    'underscore-space': function (s) { return s.replace(/_/g, ' '); },
    'underscore-dot': function (s) { return s.replace(/_/g, '.'); },
    'dot-underscore': function (s) { return s.replace(/\./g, '_'); },
    'space-newline': function (s) { return s.replace(/[ \t\u3000]+/g, '\n'); },
    'newline-space': function (s) {
      return s.replace(/\r?\n+/g, ' ').replace(/[ \t\u3000]{2,}/g, ' ').trim();
    },
    'strip-symbol': stripSymbol,
    'strip-space': function (s) { return s.replace(/[ \t\u3000]+/g, ''); },
    'strip-newline': function (s) { return s.replace(/\r?\n/g, ''); }
  };

  /* ------------------ 复制 / 剪切 ------------------ */

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    toast(ok ? '已复制到剪贴板' : '复制失败，请手动选中后复制');
    return ok;
  }

  function copyText(text) {
    if (!text) { toast('没有可复制的内容'); return; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast('已复制到剪贴板');
      }, function () {
        fallbackCopy(text);
      });
      return;
    }
    fallbackCopy(text);
  }

  function copyCurrent() {
    var text = (isYes('newBox') && outText && outText.value) ? outText.value : srcText.value;
    copyText(text);
  }

  function cutCurrent() {
    var val = srcText.value;
    if (!val) { toast('没有可剪切的内容'); return; }
    var start = srcText.selectionStart;
    var end = srcText.selectionEnd;
    var piece = (typeof start === 'number' && end > start) ? val.slice(start, end) : val;
    if (!piece) { toast('没有可剪切的内容'); return; }
    copyText(piece);
    srcText.value = (end > start) ? val.slice(0, start) + val.slice(end) : '';
    updateCount(srcCount, srcText.value.length);
  }

  function clearAll() {
    srcText.value = '';
    if (outText) outText.value = '';
    if (outPanel) {
      outPanel.classList.add('hidden');
      outPanel.setAttribute('hidden', '');
    }
    updateCount(srcCount, 0);
    updateCount(outCount, 0);
    clearError();
    srcText.focus();
  }

  /* ------------------ 结果输出 ------------------ */

  function pushResult(text) {
    var truncated = false;
    if (text.length > MAX_LEN) {
      text = text.slice(0, MAX_LEN);
      truncated = true;
    }
    if (isYes('newBox') && outText && outPanel) {
      outText.value = text;
      outPanel.classList.remove('hidden');
      outPanel.removeAttribute('hidden');
      updateCount(outCount, text.length);
    } else {
      srcText.value = text;
      updateCount(srcCount, text.length);
    }
    if (isYes('autoCopy')) copyText(text);
    if (truncated) toast('结果超过 ' + MAX_LEN + ' 字符，已截断');
  }

  function runConvert(kind) {
    var input = currentInput();
    if (!input) {
      toast('先粘贴或输入需要转换的内容');
      srcText.focus();
      return;
    }
    clearError();
    var track = window.MarvisAnalytics
      ? window.MarvisAnalytics.jobStart({ tool: TOOL, page: 'tools', outExt: 'txt' })
      : null;
    var result;
    try {
      var prot = protectWords(input);
      if (CASE_FNS[kind]) {
        result = CASE_FNS[kind](prot.text);
      } else if (OPS[kind]) {
        result = applyToSegments(prot.text, OPS[kind]);
      } else {
        throw new Error('未知的转换类型：' + kind);
      }
      result = restoreWords(result, prot.store);
    } catch (err) {
      if (track) window.MarvisAnalytics.jobEnd(track, 'fail', err);
      showError('转换失败：' + (err && err.message ? err.message : '未知错误'));
      return;
    }
    pushResult(result);
    if (track) window.MarvisAnalytics.jobEnd(track, 'success');
  }

  /* ------------------ 选项 ------------------ */

  function applyOptState() {
    if (wordWrap) {
      var on = isYes('wordList');
      wordWrap.classList.toggle('hidden', !on);
      if (on) wordWrap.removeAttribute('hidden');
      else wordWrap.setAttribute('hidden', '');
    }
    if (!isYes('newBox') && outPanel) {
      // 关闭"新文本框"时，把已有结果并回源框，避免内容丢失
      if (outText && outText.value) {
        srcText.value = outText.value;
        outText.value = '';
        updateCount(srcCount, srcText.value.length);
      }
      outPanel.classList.add('hidden');
      outPanel.setAttribute('hidden', '');
    }
  }

  function setOpt(key, seg, btn) {
    var val = btn.getAttribute('data-val');
    if (!val) return;
    opts[key] = val;
    each(seg.querySelectorAll('.seg-btn'), function (b) {
      var on = b === btn;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    applyOptState();
  }

  each(document.querySelectorAll('.tc-seg'), function (seg) {
    var key = seg.getAttribute('data-opt');
    each(seg.querySelectorAll('.seg-btn'), function (btn) {
      btn.addEventListener('click', function () { setOpt(key, seg, btn); });
    });
  });

  /* ------------------ 事件绑定 ------------------ */

  srcText.addEventListener('input', function () {
    updateCount(srcCount, srcText.value.length);
  });

  if (outText) {
    outText.addEventListener('input', function () {
      updateCount(outCount, outText.value.length);
    });
  }

  each(document.querySelectorAll('.js-case-btn'), function (btn) {
    btn.addEventListener('click', function () {
      runConvert(btn.getAttribute('data-case'));
    });
  });

  each(document.querySelectorAll('.js-op-btn'), function (btn) {
    btn.addEventListener('click', function () {
      runConvert(btn.getAttribute('data-op'));
    });
  });

  var btnCopy = document.getElementById('btnCopy');
  var btnCut = document.getElementById('btnCut');
  var btnClear = document.getElementById('btnClear');
  var btnOutCopy = document.getElementById('btnOutCopy');

  if (btnCopy) btnCopy.addEventListener('click', copyCurrent);
  if (btnCut) btnCut.addEventListener('click', cutCurrent);
  if (btnClear) btnClear.addEventListener('click', clearAll);
  if (btnOutCopy) btnOutCopy.addEventListener('click', copyCurrent);

  if (wordInput && !wordInput.value.trim()) wordInput.value = DEFAULT_WORDS;
  if (wordReset) {
    wordReset.addEventListener('click', function () {
      if (wordInput) wordInput.value = DEFAULT_WORDS;
      toast('已恢复默认词库');
    });
  }

  updateCount(srcCount, srcText.value.length);
  applyOptState();
})();
