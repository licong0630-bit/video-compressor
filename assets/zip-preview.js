/* =========================================================
 * 压缩包预览 / 解压 · 纯前端本地处理
 * 读取：@zip.js/zip.js 2.7.57（zip / tar / tar.gz 内条目列表与单条目解压）
 * 打包：JSZip 3.10（「导出全部」时重新打包为 zip 下载）
 * 本文件是普通脚本（非 module），不能有顶层 import / export。
 * ========================================================= */

(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var dropZone = $('dropZone');
  var fileInput = $('fileInput');
  var pickBtn = $('pickBtn');
  var workArea = $('workArea');
  var fileNameEl = $('fileName');
  var fileMetaEl = $('fileMeta');
  var entryCountEl = $('entryCount');
  var searchInput = $('zipSearch');
  var entryList = $('entryList');
  var previewPane = $('zipPreview');
  var previewTitle = $('previewTitle');
  var previewBody = $('zipPreview');
  var downloadAllBtn = $('downloadAll');
  var resetBtn = $('resetBtn');
  var statusLine = $('statusLine');
  var errorBox = $('errorBox');
  var progressWrap = $('zipProgress');
  var progressFill = $('zipProgressFill');
  var progressText = $('zipProgressText');

  if (!dropZone) return;

  var TEXT_EXT = ['txt', 'md', 'csv', 'json', 'xml', 'html', 'htm', 'css', 'js', 'ts', 'jsx', 'tsx',
    'yml', 'yaml', 'ini', 'conf', 'log', 'svg', 'py', 'java', 'c', 'h', 'cpp', 'cs', 'go', 'rs',
    'php', 'rb', 'sh', 'sql', 'gitignore', 'env'];
  var IMG_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico', 'avif'];
  var MAX_TEXT_BYTES = 200 * 1024;

  var state = {
    reader: null,
    entries: [],
    filtered: [],
    file: null,
    previewUrl: null
  };

  function fmtSize(n) {
    if (n === undefined || n === null) return '—';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(2) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }

  function extOf(name) {
    var base = (name || '').split('/').pop();
    var m = /\.([a-zA-Z0-9]+)$/.exec(base);
    return m ? m[1].toLowerCase() : '';
  }

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.classList.remove('hidden');
  }

  function clearError() {
    errorBox.textContent = '';
    errorBox.classList.add('hidden');
  }

  function setStatus(t) { statusLine.textContent = t || ''; }

  function progress(pct, text) {
    if (!progressWrap) return;
    if (pct === null) {
      progressWrap.classList.add('hidden');
      return;
    }
    progressWrap.classList.remove('hidden');
    progressFill.style.width = Math.max(0, Math.min(100, pct)) + '%';
    progressText.textContent = text || '';
  }

  /* ================= 读取压缩包 ================= */
  function openArchive(file) {
    clearError();
    if (!window.zip) { showError('zip.js 未加载，请刷新页面重试。'); return; }

    state.file = file;
    dropZone.classList.add('hidden');
    workArea.classList.remove('hidden');
    fileNameEl.textContent = file.name;
    fileMetaEl.textContent = fmtSize(file.size) + ' · 读取中…';
    entryList.innerHTML = '';
    previewBody.innerHTML = '<p class="hint center">从左侧选择文件查看内容</p>';
    previewTitle.textContent = '内容预览';
    progress(10, '正在打开压缩包…');

    zip.configure({ useWebWorkers: false });

    var reader = new zip.ZipReader(new zip.BlobReader(file));
    state.reader = reader;

    reader.getEntries().then(function (entries) {
      state.entries = entries;
      progress(null);

      var files = entries.filter(function (e) { return !e.directory; });
      var raw = files.reduce(function (s, e) { return s + (e.uncompressedSize || 0); }, 0);
      var compressed = files.reduce(function (s, e) { return s + (e.compressedSize || 0); }, 0);
      var ratio = raw > 0 ? Math.round((1 - compressed / raw) * 100) : 0;

      fileMetaEl.textContent = fmtSize(file.size) + ' · ' + entries.length + ' 个条目（'
        + files.length + ' 个文件）· 解压后 ' + fmtSize(raw) + ' · 压缩率 ' + ratio + '%';
      entryCountEl.textContent = String(files.length);
      setStatus('点击任意文件可预览；「导出全部」会在浏览器内重新打包后下载。');

      applyFilter('');
    }).catch(function (err) {
      progress(null);
      var msg = err && err.message ? err.message : String(err);
      if (/rar|7z/.test((file.name || '').toLowerCase())) {
        showError('暂不支持 rar / 7z 格式，目前支持 zip 与 tar / tar.gz。');
      } else {
        showError('无法读取该压缩包：' + msg);
      }
    });
  }

  /* ================= 列表 ================= */
  function applyFilter(kw) {
    var k = (kw || '').trim().toLowerCase();
    state.filtered = state.entries.filter(function (e) {
      if (!k) return true;
      return (e.filename || '').toLowerCase().indexOf(k) >= 0;
    }).sort(function (a, b) {
      if (a.directory !== b.directory) return a.directory ? -1 : 1;
      return (a.filename || '').localeCompare(b.filename || '', 'zh-CN');
    });
    renderList();
  }

  function renderList() {
    entryList.innerHTML = '';
    if (!state.filtered.length) {
      entryList.innerHTML = '<p class="hint">没有匹配的条目。</p>';
      return;
    }
    var frag = document.createDocumentFragment();
    var limit = 800;

    state.filtered.slice(0, limit).forEach(function (e) {
      var row = document.createElement('div');
      row.className = 'zp-row' + (e.directory ? ' is-dir' : '');
      row.setAttribute('title', e.filename);

      var icon = document.createElement('span');
      icon.className = 'zp-icon';
      icon.textContent = e.directory ? '📁' : '📄';

      var name = document.createElement('span');
      name.className = 'zp-name';
      name.textContent = e.filename;

      var size = document.createElement('span');
      size.className = 'zp-size';
      size.textContent = e.directory ? '' : fmtSize(e.uncompressedSize);

      var t = document.createElement('span');
      t.className = 'zp-time';
      try {
        t.textContent = e.lastModDate ? e.lastModDate.toLocaleDateString('zh-CN') : '';
      } catch (err) { t.textContent = ''; }

      row.appendChild(icon);
      row.appendChild(name);
      row.appendChild(size);
      row.appendChild(t);

      if (!e.directory) {
        row.addEventListener('click', function () {
          Array.prototype.forEach.call(entryList.querySelectorAll('.zp-row'), function (r) {
            r.classList.remove('active');
          });
          row.classList.add('active');
          previewEntry(e);
        });
      } else {
        row.addEventListener('click', function () {});
      }

      frag.appendChild(row);
    });

    entryList.appendChild(frag);
    if (state.filtered.length > limit) {
      var note = document.createElement('p');
      note.className = 'hint';
      note.textContent = '条目较多，仅列出前 ' + limit + ' 条（共 ' + state.filtered.length + ' 条），可用上方搜索缩小范围。';
      entryList.appendChild(note);
    }
  }

  /* ================= 预览与下载 ================= */
  function previewEntry(entry) {
    var ext = extOf(entry.filename);
    previewTitle.textContent = entry.filename;
    previewBody.innerHTML = '<p class="hint center">正在读取…</p>';

    if (state.previewUrl) { URL.revokeObjectURL(state.previewUrl); state.previewUrl = null; }

    if (IMG_EXT.indexOf(ext) >= 0) {
      entry.getData(new zip.BlobWriter()).then(function (blob) {
        var url = URL.createObjectURL(blob);
        state.previewUrl = url;
        previewBody.innerHTML = '';
        var img = document.createElement('img');
        img.src = url;
        img.alt = entry.filename;
        img.className = 'zp-img';
        previewBody.appendChild(img);
      }).catch(function (err) {
        previewBody.innerHTML = '<p class="hint">图片读取失败：' + (err.message || err) + '</p>';
      });
      return;
    }

    if (TEXT_EXT.indexOf(ext) >= 0) {
      if ((entry.uncompressedSize || 0) > MAX_TEXT_BYTES) {
        entry.getData(new zip.TextWriter()).then(function (text) {
          previewBody.innerHTML = '';
          var pre = document.createElement('pre');
          pre.className = 'zp-text';
          pre.textContent = text.slice(0, 60000) + '\n\n…（文件较大，仅显示前 60000 字符）';
          previewBody.appendChild(pre);
        });
        return;
      }
      entry.getData(new zip.TextWriter()).then(function (text) {
        previewBody.innerHTML = '';
        var pre = document.createElement('pre');
        pre.className = 'zp-text';
        pre.textContent = text;
        previewBody.appendChild(pre);
      }).catch(function (err) {
        previewBody.innerHTML = '<p class="hint">读取失败：' + (err.message || err) + '</p>';
      });
      return;
    }

    previewBody.innerHTML = '';
    var box = document.createElement('div');
    box.className = 'zp-unknown';
    box.innerHTML = '<p>该类型（.' + (ext || '未知') + '）不支持在线预览。</p>';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn primary small';
    btn.textContent = '单独下载此文件';
    btn.addEventListener('click', function () { downloadEntry(entry, btn); });
    box.appendChild(btn);
    previewBody.appendChild(box);
  }

  function downloadEntry(entry, btn) {
    if (btn) { btn.disabled = true; btn.textContent = '正在解压…'; }
    entry.getData(new zip.BlobWriter()).then(function (blob) {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (entry.filename || 'file').split('/').pop();
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
      if (btn) { btn.disabled = false; btn.textContent = '单独下载此文件'; }
    }).catch(function (err) {
      showError('解压失败：' + (err.message || err));
      if (btn) { btn.disabled = false; btn.textContent = '单独下载此文件'; }
    });
  }

  function downloadAll() {
    if (!state.reader || !state.entries.length) return;
    var files = state.entries.filter(function (e) { return !e.directory; });
    if (!files.length) { showError('压缩包内没有文件。'); return; }

    if (files.length > 1200) {
      showError('条目超过 1200 个，浏览器内存可能不足。建议用桌面解压工具处理超大压缩包。');
      return;
    }

    downloadAllBtn.disabled = true;
    progress(0, '准备解压…');

    var out = new JSZip();
    var done = 0;
    var chain = Promise.resolve();

    files.forEach(function (e) {
      chain = chain.then(function () {
        return e.getData(new zip.BlobWriter()).then(function (blob) {
          return blob.arrayBuffer().then(function (ab) {
            out.file(e.filename, ab);
            done++;
            var pct = Math.round((done / files.length) * 90);
            progress(pct, '正在解压 ' + done + ' / ' + files.length);
          });
        }).catch(function () {
          done++;
        });
      });
    });

    chain.then(function () {
      progress(95, '正在打包…');
      return out.generateAsync({ type: 'blob', compression: 'STORE' }, function (meta) {
        progress(95 + Math.round(meta.percent * 0.05), '正在打包 ' + Math.round(meta.percent) + '%');
      });
    }).then(function (blob) {
      var base = state.file.name.replace(/\.(zip|tar|tar\.gz|tgz)$/i, '');
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (base || 'archive') + '-解压.zip';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 8000);
      progress(null);
      setStatus('已导出：' + a.download + '（' + done + ' 个文件，' + fmtSize(blob.size) + '）');
      downloadAllBtn.disabled = false;
    }).catch(function (err) {
      progress(null);
      showError('导出失败：' + (err && err.message ? err.message : err));
      downloadAllBtn.disabled = false;
    });
  }

  /* ================= 交互绑定 ================= */
  pickBtn && pickBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    fileInput.click();
  });
  dropZone.addEventListener('click', function () { fileInput.click(); });
  dropZone.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
  });
  fileInput.addEventListener('change', function () {
    if (fileInput.files && fileInput.files[0]) openArchive(fileInput.files[0]);
    fileInput.value = '';
  });
  ['dragenter', 'dragover'].forEach(function (ev) {
    dropZone.addEventListener(ev, function (e) { e.preventDefault(); dropZone.classList.add('dragover'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    dropZone.addEventListener(ev, function (e) { e.preventDefault(); dropZone.classList.remove('dragover'); });
  });
  dropZone.addEventListener('drop', function (e) {
    var dt = e.dataTransfer;
    if (dt && dt.files && dt.files[0]) openArchive(dt.files[0]);
  });

  if (searchInput) {
    searchInput.addEventListener('input', function () { applyFilter(searchInput.value); });
  }

  if (downloadAllBtn) downloadAllBtn.addEventListener('click', downloadAll);

  if (resetBtn) {
    resetBtn.addEventListener('click', function () {
      try { if (state.reader) state.reader.close(); } catch (e) { /* 忽略 */ }
      state.reader = null;
      state.entries = [];
      state.filtered = [];
      if (state.previewUrl) { URL.revokeObjectURL(state.previewUrl); state.previewUrl = null; }
      entryList.innerHTML = '';
      previewBody.innerHTML = '';
      workArea.classList.add('hidden');
      dropZone.classList.remove('hidden');
      progress(null);
      clearError();
      setStatus('');
    });
  }

  if (!window.zip) showError('zip.js 未加载，请刷新页面重试。');
})();
