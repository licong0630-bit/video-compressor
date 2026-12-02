/* =========================================================
 * 格式转换 · 纯前端本地处理（不依赖后端 / 不需要构建）
 * 引擎分工：
 *   - 视频 / 音频 / GIF：@ffmpeg/ffmpeg 0.12.x + @ffmpeg/core 0.12.x（单线程版）
 *   - 图片：浏览器原生 Canvas（encode 走 canvas.toBlob）
 *   - 图片合集转 PDF：jsPDF（CDN UMD）
 *   - PDF 转图片 / PDF 提取文本：pdf.js（CDN ESM）
 * 说明：本文件是普通脚本（非 module），与 app.js 互不影响。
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

  var PDFJS_BASES = [
    'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.6.82',
    'https://registry.npmmirror.com/pdfjs-dist/4.6.82/files',
    'https://unpkg.com/pdfjs-dist@4.6.82',
  ];

  var JSPDF_URLS = [
    'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js',
    'https://fastly.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js',
    'https://unpkg.com/jspdf@2.5.1/dist/jspdf.umd.min.js',
  ];

  var NET_STALL_MS = 30000;
  var LOAD_TIMEOUT_MS = 90000;
  var MAX_FILE_BYTES = 1024 * 1024 * 1024; // 1GB
  var BIG_FILE_BYTES = 120 * 1024 * 1024; // 超过此值提示内存风险
  var BIG_DURATION_SEC = 900; // 超过 15 分钟提示耗时风险
  var PHASE = { LOAD_END: 40, ENCODE_END: 96, DONE: 100 };

  /* ------------------ 格式对注册表 ------------------ */

  /**
   * kind:
   *   ffmpeg        —— 走 WebAssembly 内核
   *   image         —— Canvas 转码
   *   images-to-pdf —— 多图合成 PDF（jsPDF）
   *   pdf-image     —— pdf.js 渲染为图片
   *   pdf-text      —— pdf.js 提取文本层
   */
  var PAIRS = {
    /* ---------- 视频 ---------- */
    'mp4-to-mp3': {
      kind: 'ffmpeg',
      category: 'video',
      from: 'MP4',
      to: 'MP3',
      outExt: 'mp3',
      mime: 'audio/mpeg',
      accept: '.mp4,.m4v,video/mp4',
      exts: ['mp4', 'm4v'],
      cardDesc: '提取视频里的音轨，导出 MP3',
      lead: '把 MP4 视频里的声音单独拿出来，导出为通用 MP3。视频画面会被丢弃。',
      options: [
        {
          key: 'bitrate',
          label: '音质',
          type: 'select',
          def: '192k',
          values: [
            ['128k', '标准 · 128 kbps'],
            ['192k', '较高 · 192 kbps'],
            ['320k', '最高 · 320 kbps'],
          ],
        },
      ],
      build: function (i, o, opt) {
        return ['-i', i, '-vn', '-c:a', 'libmp3lame', '-b:a', opt.bitrate, o];
      },
    },
    'mp4-to-wav': {
      kind: 'ffmpeg',
      category: 'video',
      from: 'MP4',
      to: 'WAV',
      outExt: 'wav',
      mime: 'audio/wav',
      accept: '.mp4,.m4v,video/mp4',
      exts: ['mp4', 'm4v'],
      cardDesc: '无损 PCM 音轨，方便剪辑',
      lead: '导出未压缩的 WAV（PCM），音质无损但体积较大，适合二次剪辑。',
      options: [
        {
          key: 'rate',
          label: '采样率',
          type: 'select',
          def: '44100',
          values: [
            ['44100', '44.1 kHz（CD 标准）'],
            ['48000', '48 kHz（视频常用）'],
            ['22050', '22.05 kHz（更小体积）'],
          ],
        },
      ],
      build: function (i, o, opt) {
        return ['-i', i, '-vn', '-c:a', 'pcm_s16le', '-ar', opt.rate, o];
      },
    },
    'mp4-to-aac': {
      kind: 'ffmpeg',
      category: 'video',
      from: 'MP4',
      to: 'AAC',
      outExt: 'm4a',
      mime: 'audio/mp4',
      accept: '.mp4,.m4v,video/mp4',
      exts: ['mp4', 'm4v'],
      cardDesc: 'AAC 音轨，.m4a 容器体积更小',
      lead: '把视频音轨重新编码为 AAC，封装成 .m4a 文件，兼容性与 MP3 相当、体积更小。',
      options: [
        {
          key: 'bitrate',
          label: '码率',
          type: 'select',
          def: '192k',
          values: [
            ['128k', '128 kbps'],
            ['192k', '192 kbps'],
            ['256k', '256 kbps'],
          ],
        },
      ],
      build: function (i, o, opt) {
        return ['-i', i, '-vn', '-c:a', 'aac', '-b:a', opt.bitrate, '-movflags', '+faststart', o];
      },
    },
    'mkv-to-mp4': {
      kind: 'ffmpeg',
      category: 'video',
      from: 'MKV',
      to: 'MP4',
      outExt: 'mp4',
      mime: 'video/mp4',
      accept: '.mkv,video/x-matroska',
      exts: ['mkv'],
      cardDesc: 'H.264 + AAC 重封装，兼容手机/网页',
      lead: 'MKV 重新编码为通用 MP4（H.264 + AAC）。MKV 里的字幕轨不会被保留。',
      options: null,
      build: function (i, o, opt) {
        return buildMp4Args(i, o, opt);
      },
    },
    'avi-to-mp4': {
      kind: 'ffmpeg',
      category: 'video',
      from: 'AVI',
      to: 'MP4',
      outExt: 'mp4',
      mime: 'video/mp4',
      accept: '.avi,video/x-msvideo',
      exts: ['avi'],
      cardDesc: '老视频转成手机能播的格式',
      lead: '把体积大、兼容性差的 AVI 重新编码为 MP4（H.264 + AAC）。',
      options: null,
      build: function (i, o, opt) {
        return buildMp4Args(i, o, opt);
      },
    },
    'mov-to-mp4': {
      kind: 'ffmpeg',
      category: 'video',
      from: 'MOV',
      to: 'MP4',
      outExt: 'mp4',
      mime: 'video/mp4',
      accept: '.mov,video/quicktime',
      exts: ['mov'],
      cardDesc: 'iPhone 录的 MOV 转通用 MP4',
      lead: '把 MOV（QuickTime）转成通用 MP4（H.264 + AAC），方便在安卓/网页/剪辑软件里使用。',
      options: null,
      build: function (i, o, opt) {
        return buildMp4Args(i, o, opt);
      },
    },
    'video-to-gif': {
      kind: 'ffmpeg',
      category: 'gif',
      from: '视频',
      to: 'GIF',
      outExt: 'gif',
      mime: 'image/gif',
      accept: '.mp4,.mov,.mkv,.avi,.webm,.m4v,video/*',
      exts: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v'],
      cardDesc: '带调色板优化，表情包/动图',
      lead: '截取视频转成 GIF 动图，使用 palettegen + paletteuse 生成调色板，比直接转更清晰。',
      twoPass: true,
      options: [
        {
          key: 'fps',
          label: '帧率',
          type: 'select',
          def: '12',
          values: [
            ['10', '10 帧/秒（体积小）'],
            ['12', '12 帧/秒（推荐）'],
            ['15', '15 帧/秒'],
            ['24', '24 帧/秒（更流畅）'],
          ],
        },
        {
          key: 'width',
          label: '宽度',
          type: 'select',
          def: '640',
          values: [
            ['320', '320 px'],
            ['480', '480 px'],
            ['640', '640 px（推荐）'],
            ['0', '保持原始宽度'],
          ],
        },
      ],
      buildPalette: function (i, opt, pal) {
        return ['-i', i, '-vf', gifFilter(opt) + ',palettegen=stats_mode=diff', '-y', pal];
      },
      build: function (i, o, opt, pal) {
        return [
          '-i',
          i,
          '-i',
          pal,
          '-lavfi',
          gifFilter(opt) + '[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5',
          '-loop',
          '0',
          o,
        ];
      },
    },

    /* ---------- 音频 ---------- */
    'mp3-to-wav': {
      kind: 'ffmpeg',
      category: 'audio',
      from: 'MP3',
      to: 'WAV',
      outExt: 'wav',
      mime: 'audio/wav',
      accept: '.mp3,audio/mpeg',
      exts: ['mp3'],
      cardDesc: '解压为无损 PCM，编辑更兼容',
      lead: '把 MP3 解码为 WAV（PCM 16bit），方便导入剪辑软件或做音频处理。',
      options: [
        {
          key: 'rate',
          label: '采样率',
          type: 'select',
          def: '44100',
          values: [
            ['44100', '44.1 kHz'],
            ['48000', '48 kHz'],
          ],
        },
      ],
      build: function (i, o, opt) {
        return ['-i', i, '-c:a', 'pcm_s16le', '-ar', opt.rate, o];
      },
    },
    'wav-to-mp3': {
      kind: 'ffmpeg',
      category: 'audio',
      from: 'WAV',
      to: 'MP3',
      outExt: 'mp3',
      mime: 'audio/mpeg',
      accept: '.wav,audio/wav,audio/x-wav',
      exts: ['wav'],
      cardDesc: '大幅减小体积，随处可播',
      lead: 'WAV 编码为 MP3，体积通常只有原来的 1/10 左右。',
      options: [
        {
          key: 'bitrate',
          label: '码率',
          type: 'select',
          def: '192k',
          values: [
            ['128k', '128 kbps'],
            ['192k', '192 kbps'],
            ['320k', '320 kbps'],
          ],
        },
      ],
      build: function (i, o, opt) {
        return ['-i', i, '-c:a', 'libmp3lame', '-b:a', opt.bitrate, o];
      },
    },
    'flac-to-mp3': {
      kind: 'ffmpeg',
      category: 'audio',
      from: 'FLAC',
      to: 'MP3',
      outExt: 'mp3',
      mime: 'audio/mpeg',
      accept: '.flac,audio/flac',
      exts: ['flac'],
      cardDesc: '无损转有损，省下大量空间',
      lead: 'FLAC 无损音频转成 MP3，保留听感的同时显著减小体积。',
      options: [
        {
          key: 'bitrate',
          label: '码率',
          type: 'select',
          def: '192k',
          values: [
            ['128k', '128 kbps'],
            ['192k', '192 kbps'],
            ['320k', '320 kbps'],
          ],
        },
      ],
      build: function (i, o, opt) {
        return ['-i', i, '-c:a', 'libmp3lame', '-b:a', opt.bitrate, o];
      },
    },
    'mp3-to-flac': {
      kind: 'ffmpeg',
      category: 'audio',
      from: 'MP3',
      to: 'FLAC',
      outExt: 'flac',
      mime: 'audio/flac',
      accept: '.mp3,audio/mpeg',
      exts: ['mp3'],
      cardDesc: '转无损容器（不会凭空提升音质）',
      lead: '把 MP3 装进 FLAC 容器：体积会变大，但音质不会比原 MP3 更好，适合统一归档格式。',
      options: [
        {
          key: 'rate',
          label: '采样率',
          type: 'select',
          def: '44100',
          values: [
            ['44100', '44.1 kHz'],
            ['48000', '48 kHz'],
          ],
        },
      ],
      build: function (i, o, opt) {
        return ['-i', i, '-c:a', 'flac', '-ar', opt.rate, o];
      },
    },

    /* ---------- 图片 ---------- */
    'png-to-jpg': {
      kind: 'image',
      category: 'image',
      from: 'PNG',
      to: 'JPG',
      outExt: 'jpg',
      mime: 'image/jpeg',
      accept: '.png,image/png',
      exts: ['png'],
      cardDesc: '体积更小，透明区填充纯色',
      lead: 'PNG 转 JPG：体积通常小很多，但 JPG 不支持透明，透明区域会填充为你选择的底色。',
      options: [
        {
          key: 'quality',
          label: '画质',
          type: 'range',
          def: 90,
          min: 50,
          max: 100,
          step: 1,
          unit: '%',
        },
        {
          key: 'bg',
          label: '透明区域底色',
          type: 'color',
          def: '#ffffff',
        },
      ],
    },
    'jpg-to-png': {
      kind: 'image',
      category: 'image',
      from: 'JPG',
      to: 'PNG',
      outExt: 'png',
      mime: 'image/png',
      accept: '.jpg,.jpeg,image/jpeg',
      exts: ['jpg', 'jpeg'],
      cardDesc: '无损保存，体积会变大',
      lead: 'JPG 转 PNG：编码无损、体积变大；JPG 本身没有透明通道，PNG 也不会凭空出现透明区域。',
      options: null,
    },
    'jpg-to-webp': {
      kind: 'image',
      category: 'image',
      from: 'JPG',
      to: 'WebP',
      outExt: 'webp',
      mime: 'image/webp',
      accept: '.jpg,.jpeg,image/jpeg',
      exts: ['jpg', 'jpeg'],
      cardDesc: '网页友好的现代格式，更省流量',
      lead: 'JPG 转 WebP：同等观感下体积更小，适合网页与移动端；Safari 14+ 等现代浏览器均可查看。',
      options: [
        {
          key: 'quality',
          label: '画质',
          type: 'range',
          def: 85,
          min: 40,
          max: 100,
          step: 1,
          unit: '%',
        },
      ],
    },
    'png-to-webp': {
      kind: 'image',
      category: 'image',
      from: 'PNG',
      to: 'WebP',
      outExt: 'webp',
      mime: 'image/webp',
      accept: '.png,image/png',
      exts: ['png'],
      cardDesc: '保留透明通道，体积更小',
      lead: 'PNG 转 WebP：保留透明通道的同时显著减小体积，是网页图标/素材的常用替换方案。',
      options: [
        {
          key: 'quality',
          label: '画质',
          type: 'range',
          def: 85,
          min: 40,
          max: 100,
          step: 1,
          unit: '%',
        },
      ],
    },
    'images-to-pdf': {
      kind: 'images-to-pdf',
      category: 'image',
      from: '图片',
      to: 'PDF',
      outExt: 'pdf',
      mime: 'application/pdf',
      accept: '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp',
      exts: ['jpg', 'jpeg', 'png', 'webp'],
      multiple: true,
      cardDesc: '多张图片合成一份 PDF，可一次选中多张',
      lead: '把多张图片按文件名顺序合成一个 PDF，每页一张图，自动等比缩放居中。文件只在本地生成。',
      options: [
        {
          key: 'pageSize',
          label: '纸张尺寸',
          type: 'select',
          def: 'a4',
          values: [
            ['a4', 'A4（210×297mm）'],
            ['letter', 'Letter（216×279mm）'],
            ['fit', '跟随图片（无白边）'],
          ],
        },
        {
          key: 'margin',
          label: '页边距',
          type: 'select',
          def: '24',
          values: [
            ['0', '无'],
            ['18', '小'],
            ['36', '大'],
          ],
        },
      ],
    },

    /* ---------- PDF ---------- */
    'pdf-to-png': {
      kind: 'pdf-image',
      category: 'pdf',
      from: 'PDF',
      to: 'PNG',
      outExt: 'png',
      mime: 'image/png',
      accept: '.pdf,application/pdf',
      exts: ['pdf'],
      cardDesc: '每页导出无损 PNG',
      lead: '用 pdf.js 把 PDF 每页渲染成 PNG，页数大于 1 时会逐页给出下载链接。',
      options: [
        {
          key: 'scale',
          label: '清晰度',
          type: 'select',
          def: '2',
          values: [
            ['1', '标准（约 72 DPI）'],
            ['2', '高清（约 144 DPI）'],
            ['3', '超清（约 216 DPI，较慢）'],
          ],
        },
        {
          key: 'pages',
          label: '页码范围',
          type: 'text',
          def: '',
          placeholder: '留空=全部，例如 1-3,5',
        },
      ],
    },
    'pdf-to-jpg': {
      kind: 'pdf-image',
      category: 'pdf',
      from: 'PDF',
      to: 'JPG',
      outExt: 'jpg',
      mime: 'image/jpeg',
      accept: '.pdf,application/pdf',
      exts: ['pdf'],
      cardDesc: '每页导出 JPG，体积更小',
      lead: '用 pdf.js 把 PDF 每页渲染成 JPG（白底），页数大于 1 时会逐页给出下载链接。',
      options: [
        {
          key: 'scale',
          label: '清晰度',
          type: 'select',
          def: '2',
          values: [
            ['1', '标准（约 72 DPI）'],
            ['2', '高清（约 144 DPI）'],
            ['3', '超清（约 216 DPI，较慢）'],
          ],
        },
        {
          key: 'quality',
          label: '画质',
          type: 'range',
          def: 88,
          min: 50,
          max: 100,
          step: 1,
          unit: '%',
        },
        {
          key: 'pages',
          label: '页码范围',
          type: 'text',
          def: '',
          placeholder: '留空=全部，例如 1-3,5',
        },
      ],
    },
    'pdf-to-txt': {
      kind: 'pdf-text',
      category: 'pdf',
      from: 'PDF',
      to: 'TXT',
      outExt: 'txt',
      mime: 'text/plain;charset=utf-8',
      accept: '.pdf,application/pdf',
      exts: ['pdf'],
      cardDesc: '提取文字层，导出纯文本',
      lead: '用 pdf.js 读取 PDF 的文字层并导出 UTF-8 文本。扫描件（图片型 PDF）没有文字层，提取结果会为空。',
      options: [
        {
          key: 'pageBreak',
          label: '分页处理',
          type: 'select',
          def: '1',
          values: [
            ['1', '页与页之间插入分隔标记'],
            ['0', '直接拼接，不插入标记'],
          ],
        },
        {
          key: 'pages',
          label: '页码范围',
          type: 'text',
          def: '',
          placeholder: '留空=全部，例如 1-3,5',
        },
      ],
    },
  };

  /* ------------------ 共用构建函数 ------------------ */

  function buildMp4Args(i, o, opt) {
    return [
      '-i',
      i,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      o,
    ];
  }

  function gifFilter(opt) {
    var width = String(opt.width || '0');
    var scale = width === '0' ? 'scale=iw:-1:flags=lanczos' : 'scale=' + width + ':-1:flags=lanczos';
    return 'fps=' + (opt.fps || '12') + ',' + scale;
  }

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
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  }

  /* ------------------ 首页功能切换 ------------------ */

  function initTabs() {
    var tabs = Array.prototype.slice.call(document.querySelectorAll('.site-tab[data-view]'));
    var views = { compress: $('viewCompress'), convert: $('viewConvert'), tools: $('viewTools') };
    if (!views.tools) delete views.tools;
    if (!tabs.length || !views.compress || !views.convert) return;

    function hashView() {
      if (location.hash === '#convert') return 'convert';
      if (location.hash === '#tools' && views.tools) return 'tools';
      return 'compress';
    }

    function apply(view) {
      Object.keys(views).forEach(function (key) {
        var node = views[key];
        var active = key === view;
        node.classList.toggle('hidden', !active);
        if (active) node.removeAttribute('hidden');
        else node.setAttribute('hidden', '');
      });
      tabs.forEach(function (tab) {
        var active = tab.getAttribute('data-view') === view;
        tab.classList.toggle('active', active);
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      var targetHash = view === 'convert' ? '#convert' : view === 'tools' ? '#tools' : '';
      if ((location.hash || '') !== targetHash) {
        try {
          history.replaceState(null, '', targetHash || location.pathname + location.search);
        } catch (e) {
          /* 忽略 */
        }
      }
    }

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        apply(tab.getAttribute('data-view'));
      });
    });

    apply(hashView());
    window.addEventListener('hashchange', function () {
      apply(hashView());
    });
  }

  /* ------------------ CDN 下载 / 内核加载 ------------------ */

  function toBlobURL(url, mimeType, onProgress) {
    var controller = new AbortController();
    var stallTimer = null;
    var lastLoaded = 0;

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
              var blob = new Blob(chunks, { type: mimeType });
              return URL.createObjectURL(blob);
            }
            chunks.push(r.value);
            lastLoaded += r.value.length;
            armStall();
            if (onProgress) onProgress(lastLoaded, total);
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
        throw new Error(
          '无法下载 ' + label + '（已尝试 ' + candidates.length + ' 个镜像）：' + reasons.join('；')
        );
      }
      var candidate = candidates[index++];
      return Promise.resolve()
        .then(function () {
          return task(candidate);
        })
        .catch(function (err) {
          reasons.push((candidate.replace(/^https?:\/\//, '').split('/')[0] || candidate) + ' → ' + ((err && err.message) || err));
          console.warn('[转换] 镜像失败：', candidate, err);
          return next();
        });
    }

    return next();
  }

  function createClassWorkerURL(moduleURL) {
    var workerURL = moduleURL.slice(0, moduleURL.lastIndexOf('/') + 1) + 'worker.js';
    return toBlobURL(workerURL, 'text/javascript').then(function (blobURL) {
      return fetch(blobURL)
        .then(function (r) {
          return r.text();
        })
        .then(function (source) {
          var rewritten = source.replace(
            /(\bfrom\s*|\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"]+)\2/g,
            function (m, prefix, quote, spec) {
              return prefix + quote + new URL(spec, workerURL).href + quote;
            }
          );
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
        var basePercent = from;
        var span = to - from;
        if (onStatus) {
          onStatus({
            percent: total ? basePercent + Math.min(loaded / total, 1) * span : undefined,
            detail:
              label + ' ' + formatBytes(loaded) + (total ? ' / ' + formatBytes(total) : '') + ' · 镜像 ' + new URL(base).host,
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
            return toBlobURL(
              base + '/ffmpeg-core.wasm',
              'application/wasm',
              reporter(base, '正在下载内核', 10, PHASE.LOAD_END - 10)
            );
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

  function loadFFmpegInstance(onStatus) {
    if (location.protocol === 'file:') {
      var fatal = new Error(
        '当前以 file:// 方式打开，浏览器禁止在本地文件页面创建 Web Worker，视频/音频转换内核无法启动。请用本地服务器打开：在本项目目录执行 python3 -m http.server 8000，然后访问 http://127.0.0.1:8000'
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
      if (onStatus) onStatus({ detail: '正在加载转换模块（' + new URL(moduleURL).host + '）…' });

      return import(/* webpackIgnore: true */ moduleURL)
        .then(function (mod) {
          var FFmpegCtor = mod && mod.FFmpeg;
          if (typeof FFmpegCtor !== 'function') throw new Error('模块中未找到 FFmpeg 类');
          return createClassWorkerURL(moduleURL).then(function (classWorkerURL) {
            return loadCoreAssets(onStatus).then(function (assets) {
              if (onStatus) {
                onStatus({ stage: '初始化内核', percent: PHASE.LOAD_END - 2, detail: '正在启动转换内核…' });
              }
              var instance = new FFmpegCtor();
              return Promise.race([
                instance.load({ coreURL: assets.coreURL, wasmURL: assets.wasmURL, classWorkerURL: classWorkerURL }),
                new Promise(function (_, reject) {
                  setTimeout(function () {
                    reject(new Error('转换内核启动超时（90 秒），可能是浏览器限制或内核文件损坏'));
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
          console.warn('[转换] FFmpeg 模块候选失败：', moduleURL, err);
          return tryNext(offset + 1);
        });
    }

    return tryNext(0);
  }

  function ensureFFmpeg(onStatus) {
    if (ffmpegInstance) return Promise.resolve(ffmpegInstance);
    if (ffmpegLoading) return ffmpegLoading;
    ffmpegLoading = loadFFmpegInstance(onStatus)
      .then(function (instance) {
        ffmpegInstance = instance;
        ffmpegLoading = null;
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
  }

  /* ------------------ pdf.js / jsPDF ------------------ */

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
            console.warn('[转换] pdf.js 镜像失败：', base, err);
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

  var jspdfPromise = null;

  function loadJsPdf() {
    if (jspdfPromise) return jspdfPromise;
    jspdfPromise = new Promise(function (resolve, reject) {
      var index = 0;
      function next() {
        if (index >= JSPDF_URLS.length) {
          reject(new Error('jsPDF 加载失败（所有镜像均不可用）'));
          return;
        }
        var url = JSPDF_URLS[index++];
        var script = document.createElement('script');
        script.src = url;
        script.async = true;
        script.onload = function () {
          if (window.jspdf && window.jspdf.jsPDF) resolve(window.jspdf.jsPDF);
          else next();
        };
        script.onerror = function () {
          console.warn('[转换] jsPDF 镜像失败：', url);
          next();
        };
        document.head.appendChild(script);
      }
      next();
    });
    jspdfPromise.catch(function () {
      jspdfPromise = null;
    });
    return jspdfPromise;
  }

  /* ------------------ 子页面：DOM / 状态 ------------------ */

  var el = {};
  var pair = null;
  var state = {
    files: [],
    meta: { duration: 0, width: 0, height: 0, pages: 0, ok: false, url: '' },
    busy: false,
    cancelRequested: false,
    confirmedBig: false,
    results: [],
    outUrl: '',
  };

  function collectEl() {
    [
      'dropzone',
      'fileInput',
      'filePanel',
      'progressPanel',
      'resultPanel',
      'fileName',
      'metaSize',
      'metaDuration',
      'metaResolution',
      'metaFormat',
      'preview',
      'thumb',
      'thumbFallback',
      'clearBtn',
      'convertOptions',
      'startBtn',
      'cancelBtn',
      'againBtn',
      'stageText',
      'percentText',
      'progressFill',
      'progressDetail',
      'logLine',
      'beforeSize',
      'afterSize',
      'savedRatio',
      'downloadBtn',
      'downloadAllBtn',
      'resultList',
      'errorBox',
      'startHint',
      'protocolTip',
      'protocolTipClose',
    ].forEach(function (id) {
      el[id] = $(id);
    });
  }

  function showError(message) {
    el.errorBox.textContent = message;
    el.errorBox.classList.remove('warn');
    el.errorBox.classList.remove('hidden');
  }

  function showWarning(message) {
    el.errorBox.textContent = '提示：' + message;
    el.errorBox.classList.add('warn');
    el.errorBox.classList.remove('hidden');
  }

  function clearError() {
    el.errorBox.textContent = '';
    el.errorBox.classList.remove('warn');
    el.errorBox.classList.add('hidden');
  }

  function setProgress(opts) {
    if (typeof opts.stage === 'string') el.stageText.textContent = opts.stage;
    if (typeof opts.percent === 'number' && isFinite(opts.percent)) {
      var p = clamp(opts.percent, 0, 100);
      el.progressFill.style.width = p.toFixed(1) + '%';
      el.percentText.textContent = Math.round(p) + '%';
    }
    if (typeof opts.detail === 'string') el.progressDetail.textContent = opts.detail;
  }

  function setBusy(busy) {
    state.busy = busy;
    el.startBtn.disabled = busy;
    el.startBtn.textContent = busy ? '转换中…' : '开始转换';
    el.clearBtn.disabled = busy;
    Array.prototype.forEach.call(document.querySelectorAll('#convertOptions select, #convertOptions input'), function (n) {
      n.disabled = busy;
    });
  }

  function resetOutputs() {
    state.results.forEach(function (r) {
      if (r.url) URL.revokeObjectURL(r.url);
    });
    state.results = [];
    if (el.resultList) el.resultList.innerHTML = '';
  }

  /* ------------------ 选项渲染与读取 ------------------ */

  function renderOptions() {
    if (!el.convertOptions) return;
    el.convertOptions.innerHTML = '';
    var opts = pair.options || [];
    if (!opts.length) {
      var p = document.createElement('p');
      p.className = 'hint';
      p.textContent = '该格式对无需额外参数，直接点「开始转换」即可。';
      el.convertOptions.appendChild(p);
      return;
    }

    var grid = document.createElement('div');
    grid.className = 'opt-grid';

    opts.forEach(function (opt) {
      var item = document.createElement('div');
      item.className = 'opt-item';

      var label = document.createElement('label');
      label.textContent = opt.label;
      label.setAttribute('for', 'opt-' + opt.key);
      item.appendChild(label);

      if (opt.type === 'select') {
        var sel = document.createElement('select');
        sel.className = 'opt-select';
        sel.id = 'opt-' + opt.key;
        opt.values.forEach(function (v) {
          var o = document.createElement('option');
          o.value = v[0];
          o.textContent = v[1];
          if (v[0] === String(opt.def)) o.selected = true;
          sel.appendChild(o);
        });
        item.appendChild(sel);
      } else if (opt.type === 'range') {
        var wrap = document.createElement('div');
        wrap.className = 'opt-inline';
        var input = document.createElement('input');
        input.type = 'range';
        input.className = 'range-input opt-range';
        input.id = 'opt-' + opt.key;
        input.min = opt.min;
        input.max = opt.max;
        input.step = opt.step || 1;
        input.value = opt.def;
        var out = document.createElement('output');
        out.className = 'opt-value';
        out.textContent = opt.def + (opt.unit || '');
        input.addEventListener('input', function () {
          out.textContent = input.value + (opt.unit || '');
        });
        wrap.appendChild(input);
        wrap.appendChild(out);
        item.appendChild(wrap);
      } else if (opt.type === 'color') {
        var colorWrap = document.createElement('div');
        colorWrap.className = 'opt-inline';
        var color = document.createElement('input');
        color.type = 'color';
        color.className = 'opt-color';
        color.id = 'opt-' + opt.key;
        color.value = opt.def;
        var colorText = document.createElement('span');
        colorText.className = 'hint';
        colorText.textContent = opt.def;
        color.addEventListener('input', function () {
          colorText.textContent = color.value;
        });
        colorWrap.appendChild(color);
        colorWrap.appendChild(colorText);
        item.appendChild(colorWrap);
      } else {
        var text = document.createElement('input');
        text.type = 'text';
        text.className = 'opt-text';
        text.id = 'opt-' + opt.key;
        text.value = opt.def || '';
        text.placeholder = opt.placeholder || '';
        item.appendChild(text);
      }

      grid.appendChild(item);
    });

    el.convertOptions.appendChild(grid);
  }

  function readOptions() {
    var out = {};
    (pair.options || []).forEach(function (opt) {
      var node = $('opt-' + opt.key);
      out[opt.key] = node ? node.value : opt.def;
    });
    return out;
  }

  /* ------------------ 文件校验与读取 ------------------ */

  function extAllowed(ext) {
    return (pair.exts || []).indexOf(ext) >= 0;
  }

  function validateFiles(list) {
    var arr = Array.prototype.slice.call(list || []);
    if (!arr.length) return { ok: false, message: '' };
    if (!pair.multiple && arr.length > 1) arr = [arr[0]];

    var accepted = [];
    var rejected = [];
    var totalBytes = 0;

    arr.forEach(function (f) {
      var ext = splitName(f.name).ext;
      if (!extAllowed(ext)) {
        rejected.push('.' + (ext || '未知'));
        return;
      }
      if (f.size === 0) {
        rejected.push(f.name + '（空文件）');
        return;
      }
      totalBytes += f.size;
      accepted.push(f);
    });

    if (!accepted.length) {
      return {
        ok: false,
        message:
          '文件类型不支持：本页只处理 ' +
          (pair.exts || []).map(function (e) {
            return e.toUpperCase();
          }).join(' / ') +
          ' 文件，你选择的是 ' +
          rejected.join('、') +
          '。请换成匹配的格式，或回到首页选择对应的转换入口。',
      };
    }

    if (totalBytes > MAX_FILE_BYTES) {
      return {
        ok: false,
        message:
          '文件总大小 ' + formatBytes(totalBytes) + ' 超过单个任务上限 ' + formatBytes(MAX_FILE_BYTES) + '，请先压缩或拆分后再转换。',
      };
    }

    return { ok: true, files: accepted, rejected: rejected, totalBytes: totalBytes };
  }

  function readMediaMeta(file, isAudio) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var node = document.createElement(isAudio ? 'audio' : 'video');
      node.preload = 'metadata';
      var done = false;
      function finish(meta) {
        if (done) return;
        done = true;
        resolve(meta);
      }
      node.addEventListener('loadedmetadata', function () {
        finish({
          ok: true,
          url: url,
          duration: isFinite(node.duration) ? node.duration : 0,
          width: node.videoWidth || 0,
          height: node.videoHeight || 0,
        });
      });
      node.addEventListener('error', function () {
        finish({ ok: false, url: url, duration: 0, width: 0, height: 0 });
      });
      setTimeout(function () {
        finish({ ok: false, url: url, duration: 0, width: 0, height: 0 });
      }, 8000);
      node.src = url;
    });
  }

  function readImageMeta(file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        resolve({ ok: true, url: url, width: img.naturalWidth, height: img.naturalHeight });
      };
      img.onerror = function () {
        resolve({ ok: false, url: url, width: 0, height: 0 });
      };
      img.src = url;
    });
  }

  function readPdfMeta(file) {
    return loadPdfjs()
      .then(function (pdfjs) {
        return file.arrayBuffer().then(function (buf) {
          return pdfjs
            .getDocument({
              data: new Uint8Array(buf),
              cMapUrl: PDFJS_BASES[0] + '/cmaps/',
              cMapPacked: true,
              standardFontDataUrl: PDFJS_BASES[0] + '/standard_fonts/',
            })
            .promise.then(function (doc) {
              return { ok: true, pages: doc.numPages, width: 0, height: 0, duration: 0 };
            });
        });
      })
      .catch(function () {
        return { ok: false, pages: 0, width: 0, height: 0, duration: 0 };
      });
  }

  function handleFiles(fileList) {
    var check = validateFiles(fileList);
    if (!check.ok) {
      if (check.message) showError(check.message);
      return;
    }
    clearError();
    state.confirmedBig = false;
    resetOutputs();

    state.files = check.files;
    var first = check.files[0];
    var ext = splitName(first.name).ext;

    el.fileName.textContent =
      check.files.length > 1
        ? first.name + ' 等 ' + check.files.length + ' 个文件'
        : first.name;
    el.metaSize.textContent =
      check.files.length > 1
        ? formatBytes(check.totalBytes) + '（共 ' + check.files.length + ' 个）'
        : formatBytes(first.size);
    el.metaFormat.textContent = ext.toUpperCase();

    el.filePanel.classList.remove('hidden');
    el.progressPanel.classList.add('hidden');
    el.resultPanel.classList.add('hidden');
    el.thumb.classList.remove('has-video');
    el.metaDuration.textContent = '—';
    el.metaResolution.textContent = '—';

    if (check.rejected.length) {
      showWarning('已忽略 ' + check.rejected.length + ' 个不匹配的文件：' + check.rejected.join('、'));
    }

    var kind = pair.kind;

    if (kind === 'ffmpeg' || kind === 'image' || kind === 'images-to-pdf') {
      var isAudioPair = ['mp3', 'wav', 'flac', 'aac', 'm4a'].indexOf(pair.outExt) >= 0;
      var isAudioInput = ['mp3', 'wav', 'flac'].indexOf(ext) >= 0;
      if (check.files.length === 1) {
        if (['video', 'audio'].indexOf(pair.category) >= 0) {
          readMediaMeta(first, isAudioInput || isAudioPair).then(function (meta) {
            state.meta = meta;
            el.metaDuration.textContent = formatDuration(meta.duration);
            if (meta.width) {
              el.metaResolution.textContent = meta.width + ' × ' + meta.height;
            } else if (pair.category === 'audio') {
              el.metaResolution.textContent = '音频';
            }
            if (pair.category === 'video' && meta.url && !isAudioInput && el.preview) {
              el.preview.src = meta.url;
              el.thumb.classList.add('has-video');
            }
          });
        } else if (kind === 'image') {
          readImageMeta(first).then(function (meta) {
            state.meta = meta;
            el.metaDuration.textContent = '—';
            el.metaResolution.textContent = meta.ok ? meta.width + ' × ' + meta.height + ' px' : '—';
          });
        } else if (kind === 'images-to-pdf') {
          var nth = check.files[0];
          readImageMeta(nth).then(function (meta) {
            el.metaResolution.textContent = meta.ok ? '首张 ' + meta.width + ' × ' + meta.height + ' px' : '—';
          });
        }
      } else {
        el.metaResolution.textContent = '—';
      }
    } else if (kind === 'pdf-image' || kind === 'pdf-text') {
      el.metaSize.textContent = formatBytes(first.size);
      el.metaDuration.textContent = '—';
      el.metaResolution.textContent = '解析中…';
      readPdfMeta(first).then(function (meta) {
        state.meta = meta;
        el.metaResolution.textContent = meta.ok ? meta.pages + ' 页' : '无法解析';
        if (!meta.ok) showError('这个 PDF 无法解析（可能已加密或文件损坏），请换一个文件试试。');
      });
    }
  }

  /* ------------------ 风险提示 ------------------ */

  function riskMessage(files, totalBytes) {
    var tips = [];
    if (totalBytes > BIG_FILE_BYTES) {
      tips.push(
        '文件较大（' + formatBytes(totalBytes) + '），浏览器需要把文件读进内存，转换期间内存占用可能超过 ' +
          formatBytes(totalBytes * 2) +
          '，低配电脑或手机可能卡顿甚至崩溃。建议先拿小文件试一次。'
      );
    }
    if (state.meta && state.meta.duration > BIG_DURATION_SEC) {
      tips.push('时长 ' + formatDuration(state.meta.duration) + ' 较长，纯浏览器转码可能需要数分钟，请保持页面在前台。');
    }
    return tips.join(' ');
  }

  /* ------------------ 结果渲染 ------------------ */

  function renderResult(results, beforeBytes) {
    var afterBytes = results.reduce(function (sum, r) {
      return sum + r.blob.size;
    }, 0);

    el.beforeSize.textContent = formatBytes(beforeBytes);
    el.afterSize.textContent = formatBytes(afterBytes);

    if (beforeBytes > 0) {
      var ratio = ((afterBytes - beforeBytes) / beforeBytes) * 100;
      if (ratio <= 0) el.savedRatio.textContent = '↓' + Math.abs(ratio).toFixed(1) + '%';
      else el.savedRatio.textContent = '↑' + ratio.toFixed(1) + '%';
    } else {
      el.savedRatio.textContent = '—';
    }

    el.resultPanel.classList.remove('hidden');
    el.progressPanel.classList.add('hidden');

    results.forEach(function (r) {
      r.url = URL.createObjectURL(r.blob);
    });
    state.results = results;

    if (results.length === 1) {
      el.downloadBtn.href = results[0].url;
      el.downloadBtn.download = results[0].name;
      el.downloadBtn.textContent = '下载 ' + results[0].name;
      el.downloadBtn.classList.remove('hidden');
      if (el.downloadAllBtn) el.downloadAllBtn.classList.add('hidden');
      if (el.resultList) el.resultList.innerHTML = '';
      return;
    }

    el.downloadBtn.classList.add('hidden');
    if (el.downloadAllBtn) el.downloadAllBtn.classList.remove('hidden');
    if (el.resultList) {
      el.resultList.innerHTML = '';
      results.forEach(function (r, i) {
        var row = document.createElement('div');
        row.className = 'result-item';

        var name = document.createElement('span');
        name.className = 'ri-name';
        name.textContent = r.name;

        var size = document.createElement('span');
        size.className = 'ri-size';
        size.textContent = formatBytes(r.blob.size);

        var link = document.createElement('a');
        link.href = r.url;
        link.download = r.name;
        link.textContent = '下载';

        row.appendChild(name);
        row.appendChild(size);
        row.appendChild(link);
        el.resultList.appendChild(row);
      });
    }
  }

  /* ------------------ 转换执行：ffmpeg ------------------ */

  function runFfmpeg(files, opt) {
    var file = files[0];
    var ext = splitName(file.name).ext;
    var inName = 'input.' + ext;
    var outName = 'output.' + pair.outExt;
    var paletteName = 'palette.png';

    setProgress({ stage: '启动转换内核', percent: 2, detail: '首次转换需下载约 31MB 内核，之后复用缓存' });

    return ensureFFmpeg(function (s) {
      setProgress(s);
    }).then(function (ff) {
      if (state.cancelRequested) throw CancelError();

      var logLines = 0;
      var onLog = function (e) {
        var msg = String((e && e.message) || '');
        if (!msg) return;
        if (/Aborted\(\)|Exiting|Killed|Conversion failed|frame=\s*0/.test(msg)) return;
        logLines += 1;
        if (logLines % 3 !== 0) return;
        if (el.logLine) el.logLine.textContent = msg.slice(0, 160);
      };
      ff.on('log', onLog);

      var onProgress = function (e) {
        if (state.cancelRequested) return;
        var p = clamp(typeof e.progress === 'number' ? e.progress : 0, 0, 1);
        setProgress({
          stage: '转换中',
          percent: PHASE.LOAD_END + p * (PHASE.ENCODE_END - PHASE.LOAD_END),
          detail: '已完成 ' + Math.round(p * 100) + '%，请勿关闭页面',
        });
      };

      return file
        .arrayBuffer()
        .then(function (buf) {
          return ff.writeFile(inName, new Uint8Array(buf));
        })
        .then(function () {
          if (state.cancelRequested) throw CancelError();
          setProgress({ stage: '转换中', percent: PHASE.LOAD_END, detail: '开始处理 ' + file.name });

          if (!pair.twoPass) {
            ff.on('progress', onProgress);
            return ff
              .exec(pair.build(inName, outName, opt))
              .finally(function () {
                ff.off('progress', onProgress);
              });
          }

          // 两遍法（GIF）：第一遍生成调色板，第二遍合成
          ff.on('progress', function (e) {
            var p = clamp(typeof e.progress === 'number' ? e.progress : 0, 0, 1);
            setProgress({
              stage: '生成调色板',
              percent: PHASE.LOAD_END + p * 22,
              detail: '第一遍：分析颜色（' + Math.round(p * 100) + '%）',
            });
          });
          return ff
            .exec(pair.buildPalette(inName, opt, paletteName))
            .then(function () {
              ff.off('progress', onProgress);
              ff.on('progress', function (e) {
                var q = clamp(typeof e.progress === 'number' ? e.progress : 0, 0, 1);
                setProgress({
                  stage: '合成 GIF',
                  percent: PHASE.LOAD_END + 22 + q * 26,
                  detail: '第二遍：生成动图（' + Math.round(q * 100) + '%）',
                });
              });
              return ff.exec(pair.build(inName, outName, opt, paletteName));
            })
            .then(function () {
              ff.deleteFile(paletteName).catch(function () {});
            });
        })
        .then(function () {
          if (state.cancelRequested) throw CancelError();
          setProgress({ stage: '读取结果', percent: PHASE.ENCODE_END, detail: '正在打包输出文件…' });
          return ff.readFile(outName).then(function (data) {
            var blob = new Blob([data.buffer], { type: pair.mime });
            var base = splitName(file.name).base;
            ff.deleteFile(inName).catch(function () {});
            ff.deleteFile(outName).catch(function () {});
            ff.off('log', onLog);
            return [{ name: base + '.' + pair.outExt, blob: blob }];
          });
        });
    });
  }

  /* ------------------ 转换执行：图片 ------------------ */

  function loadBitmap(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file).catch(function () {
        return loadImageElement(file);
      });
    }
    return loadImageElement(file);
  }

  function loadImageElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('无法读取图片：' + file.name));
      };
      img.src = url;
    });
  }

  function canvasToBlob(canvas, mime, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(
        function (blob) {
          if (blob) resolve(blob);
          else reject(new Error('浏览器无法输出 ' + mime + ' 格式（可能不支持该编码）'));
        },
        mime,
        quality
      );
    });
  }

  function runImage(files, opt) {
    var file = files[0];
    setProgress({ stage: '解码图片', percent: 10, detail: '正在读取 ' + file.name });
    return loadBitmap(file).then(function (source) {
      if (state.cancelRequested) throw CancelError();
      var width = source.width || source.naturalWidth;
      var height = source.height || source.naturalHeight;
      setProgress({ stage: '转码中', percent: 45, detail: width + ' × ' + height + ' px' });

      var canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      var ctx = canvas.getContext('2d');
      if (pair.outExt === 'jpg') {
        ctx.fillStyle = opt.bg || '#ffffff';
        ctx.fillRect(0, 0, width, height);
      }
      ctx.drawImage(source, 0, 0, width, height);

      var quality = opt.quality ? Number(opt.quality) / 100 : undefined;
      setProgress({ stage: '编码中', percent: 75, detail: '正在输出 ' + pair.outExt.toUpperCase() });
      return canvasToBlob(canvas, pair.mime, quality).then(function (blob) {
        if (state.cancelRequested) throw CancelError();
        setProgress({ stage: '完成', percent: PHASE.DONE, detail: '' });
        return [{ name: splitName(file.name).base + '.' + pair.outExt, blob: blob }];
      });
    });
  }

  /* ------------------ 转换执行：多图 → PDF ------------------ */

  function runImagesToPdf(files, opt) {
    return loadJsPdf().then(function (jsPDF) {
      var margin = Number(opt.margin || 24);
      var pageSize = opt.pageSize === 'letter' ? 'letter' : 'a4';
      var doc = null;
      var results = [];
      var index = 0;

      function step() {
        if (state.cancelRequested) throw CancelError();
        if (index >= files.length) {
          var blob = doc.output('blob');
          var base = files.length === 1 ? splitName(files[0].name).base : 'images';
          return [{ name: base + '.pdf', blob: blob }];
        }

        var file = files[index];
        setProgress({
          stage: '生成 PDF',
          percent: 10 + (index / files.length) * 80,
          detail: '正在处理第 ' + (index + 1) + ' / ' + files.length + ' 张：' + file.name,
        });

        return loadBitmap(file)
          .then(function (source) {
            var iw = source.width || source.naturalWidth;
            var ih = source.height || source.naturalHeight;
            var pageW;
            var pageH;

            if (opt.pageSize === 'fit') {
              pageW = iw * 0.75 + margin * 2;
              pageH = ih * 0.75 + margin * 2;
            } else if (pageSize === 'letter') {
              pageW = 612;
              pageH = 792;
            } else {
              pageW = 595.28;
              pageH = 841.89;
            }

            if (!doc) {
              doc = new jsPDF({ unit: 'pt', format: [pageW, pageH], orientation: pageW > pageH ? 'landscape' : 'portrait' });
            } else {
              doc.addPage([pageW, pageH], pageW > pageH ? 'landscape' : 'portrait');
            }

            var availW = pageW - margin * 2;
            var availH = pageH - margin * 2;
            var scale = Math.min(availW / iw, availH / ih);
            var drawW = iw * scale;
            var drawH = ih * scale;
            var x = (pageW - drawW) / 2;
            var y = (pageH - drawH) / 2;

            var canvas = document.createElement('canvas');
            canvas.width = iw;
            canvas.height = ih;
            var ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, iw, ih);
            ctx.drawImage(source, 0, 0, iw, ih);
            var dataUrl = canvas.toDataURL('image/jpeg', 0.92);
            doc.addImage(dataUrl, 'JPEG', x, y, drawW, drawH);

            index += 1;
            return step();
          })
          .catch(function (err) {
            if (err && err.cancelled) throw err;
            // 单张失败不阻断整体，记录后继续
            console.warn('[转换] 跳过无法读取的图片：', file && file.name, err);
            index += 1;
            return step();
          });
      }

      setProgress({ stage: '准备生成 PDF', percent: 6, detail: '正在加载 PDF 生成库…' });
      return step().then(function (list) {
        setProgress({ stage: '完成', percent: PHASE.DONE, detail: '' });
        return list;
      });
    });
  }

  /* ------------------ 转换执行：PDF ------------------ */

  function parsePageRange(text, total) {
    var cleaned = String(text || '').replace(/\s+/g, '');
    if (!cleaned) {
      var all = [];
      for (var i = 1; i <= total; i += 1) all.push(i);
      return all;
    }
    var pages = [];
    cleaned.split(',').forEach(function (part) {
      if (!part) return;
      var m = part.match(/^(\d+)(?:-(\d+))?$/);
      if (!m) return;
      var start = Number(m[1]);
      var end = m[2] ? Number(m[2]) : start;
      if (start > end) {
        var tmp = start;
        start = end;
        end = tmp;
      }
      for (var p = start; p <= end; p += 1) {
        if (p >= 1 && p <= total && pages.indexOf(p) < 0) pages.push(p);
      }
    });
    return pages.length ? pages.sort(function (a, b) { return a - b; }) : null;
  }

  function openPdf(file, pdfjs) {
    return file.arrayBuffer().then(function (buf) {
      return pdfjs.getDocument({
        data: new Uint8Array(buf),
        cMapUrl: PDFJS_BASES[0] + '/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: PDFJS_BASES[0] + '/standard_fonts/',
      }).promise;
    });
  }

  function runPdfImage(files, opt) {
    var file = files[0];
    var base = splitName(file.name).base;
    setProgress({ stage: '加载 PDF 解析库', percent: 5, detail: '正在加载 pdf.js…' });

    return loadPdfjs().then(function (pdfjs) {
      return openPdf(file, pdfjs).then(function (doc) {
        var pages = parsePageRange(opt.pages, doc.numPages);
        if (!pages) {
          throw new Error('页码范围格式无效，请按 1-3,5 这样的写法填写，或留空表示全部页面。');
        }
        var scale = Number(opt.scale || 2);
        var quality = opt.quality ? Number(opt.quality) / 100 : undefined;
        var results = [];
        var index = 0;

        function step() {
          if (state.cancelRequested) throw CancelError();
          if (index >= pages.length) {
            setProgress({ stage: '完成', percent: PHASE.DONE, detail: '' });
            return results;
          }
          var pageNo = pages[index];
          setProgress({
            stage: '渲染页面',
            percent: 8 + (index / pages.length) * 86,
            detail: '第 ' + pageNo + ' 页 / 共 ' + pages.length + ' 页',
          });

          return doc.getPage(pageNo).then(function (page) {
            var viewport = page.getViewport({ scale: scale });
            var canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.floor(viewport.width));
            canvas.height = Math.max(1, Math.floor(viewport.height));
            var ctx = canvas.getContext('2d');
            if (pair.outExt === 'jpg') {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
            }
            return page
              .render({ canvasContext: ctx, viewport: viewport })
              .promise.then(function () {
                return canvasToBlob(canvas, pair.mime, quality);
              })
              .then(function (blob) {
                results.push({
                  name: base + '-p' + pageNo + '.' + pair.outExt,
                  blob: blob,
                });
                index += 1;
                return step();
              });
          });
        }

        return step();
      });
    });
  }

  function runPdfText(files, opt) {
    var file = files[0];
    var base = splitName(file.name).base;
    setProgress({ stage: '加载 PDF 解析库', percent: 5, detail: '正在加载 pdf.js…' });

    return loadPdfjs().then(function (pdfjs) {
      return openPdf(file, pdfjs).then(function (doc) {
        var pages = parsePageRange(opt.pages, doc.numPages);
        if (!pages) {
          throw new Error('页码范围格式无效，请按 1-3,5 这样的写法填写，或留空表示全部页面。');
        }
        var chunks = [];
        var index = 0;

        function step() {
          if (state.cancelRequested) throw CancelError();
          if (index >= pages.length) {
            var text = chunks.join(opt.pageBreak === '0' ? '\n' : '\n\n');
            if (!text.trim()) {
              throw new Error(
                '这个 PDF 没有可提取的文字层（多半是扫描件/图片型 PDF）。本工具不做 OCR，请换一个带文字层的 PDF。'
              );
            }
            setProgress({ stage: '完成', percent: PHASE.DONE, detail: '' });
            return [{ name: base + '.txt', blob: new Blob([text], { type: 'text/plain;charset=utf-8' }) }];
          }
          var pageNo = pages[index];
          setProgress({
            stage: '提取文字',
            percent: 8 + (index / pages.length) * 86,
            detail: '第 ' + pageNo + ' 页 / 共 ' + pages.length + ' 页',
          });

          return doc.getPage(pageNo).then(function (page) {
            return page.getTextContent().then(function (content) {
              var buffer = '';
              content.items.forEach(function (item) {
                if (typeof item.str !== 'string') return;
                buffer += item.str;
                if (item.hasEOL) buffer += '\n';
              });
              chunks.push(
                (opt.pageBreak === '0' ? '' : '===== 第 ' + pageNo + ' 页 =====\n') + buffer.trim()
              );
              index += 1;
              return step();
            });
          });
        }

        return step();
      });
    });
  }

  /* ------------------ 主流程 ------------------ */

  function startConvert() {
    if (state.busy) return;
    if (!state.files.length) {
      showError('请先选择一个文件。');
      return;
    }

    clearError();
    var totalBytes = state.files.reduce(function (s, f) { return s + f.size; }, 0);
    var risk = riskMessage(state.files, totalBytes);

    if (risk && !state.confirmedBig) {
      state.confirmedBig = true;
      showWarning(risk + ' 确认要继续的话，请再点一次「仍然开始转换」。');
      el.startBtn.textContent = '仍然开始转换';
      return;
    }

    state.cancelRequested = false;
    setBusy(true);
    resetOutputs();
    el.resultPanel.classList.add('hidden');
    el.errorBox.classList.add('hidden');
    el.progressPanel.classList.remove('hidden');
    if (el.logLine) el.logLine.textContent = '';
    setProgress({ stage: '准备中', percent: 0, detail: '正在准备…' });

    var opt = readOptions();
    var trackCtx = window.MarvisAnalytics ? window.MarvisAnalytics.jobStart({
      tool: document.body.getAttribute('data-pair') || '',
      page: 'convert',
      files: state.files,
      outExt: (pair && pair.outExt) || ''
    }) : null;
    var job;

    if (pair.kind === 'ffmpeg') job = runFfmpeg(state.files, opt);
    else if (pair.kind === 'image') job = runImage(state.files, opt);
    else if (pair.kind === 'images-to-pdf') job = runImagesToPdf(state.files, opt);
    else if (pair.kind === 'pdf-image') job = runPdfImage(state.files, opt);
    else if (pair.kind === 'pdf-text') job = runPdfText(state.files, opt);
    else job = Promise.reject(new Error('未知的转换类型'));

    job
      .then(function (results) {
        if (state.cancelRequested) throw CancelError();
        setBusy(false);
        renderResult(results, totalBytes);
        if (trackCtx) {
          var outBytes = results.reduce(function (sum, r) { return sum + (r && r.blob ? r.blob.size : 0); }, 0);
          window.MarvisAnalytics.jobEnd(trackCtx, 'success', null, { outBytes: outBytes });
        }
      })
      .catch(function (err) {
        setBusy(false);
        if (state.cancelRequested || (err && (err.cancelled || err.name === 'CancelError'))) {
          el.progressPanel.classList.add('hidden');
          el.stageText.textContent = '已取消';
          el.percentText.textContent = '0%';
          el.progressFill.style.width = '0%';
          if (el.logLine) el.logLine.textContent = '';
          if (trackCtx) window.MarvisAnalytics.jobEnd(trackCtx, 'cancel');
          return;
        }
        el.progressPanel.classList.add('hidden');
        if (trackCtx) window.MarvisAnalytics.jobEnd(trackCtx, 'fail', err);
        showError('转换失败：' + ((err && err.message) || err || '未知错误'));
      });
  }

  function cancelConvert() {
    if (!state.busy) return;
    state.cancelRequested = true;
    el.stageText.textContent = '正在取消…';
    if (pair && pair.kind === 'ffmpeg') dropFFmpeg();
    setTimeout(function () {
      if (!state.busy) return;
      setBusy(false);
      el.progressPanel.classList.add('hidden');
      el.percentText.textContent = '0%';
      el.progressFill.style.width = '0%';
      el.stageText.textContent = '已取消';
      clearError();
    }, 300);
  }

  function resetAll() {
    if (state.busy) return;
    resetOutputs();
    state.files = [];
    state.confirmedBig = false;
    state.cancelRequested = false;
    state.meta = { duration: 0, width: 0, height: 0, pages: 0, ok: false, url: '' };
    if (el.fileInput) el.fileInput.value = '';
    if (el.preview) el.preview.removeAttribute('src');
    if (el.thumb) el.thumb.classList.remove('has-video');
    el.filePanel.classList.add('hidden');
    el.progressPanel.classList.add('hidden');
    el.resultPanel.classList.add('hidden');
    clearError();
    el.startBtn.textContent = '开始转换';
    el.startBtn.disabled = false;
  }

  /* ------------------ 初始化 ------------------ */

  function initConvertPage() {
    var slug = document.body.getAttribute('data-pair');
    pair = PAIRS[slug];
    if (!pair) {
      pair = {
        kind: 'none',
        category: 'video',
        from: '未知',
        to: '未知',
        outExt: 'bin',
        mime: 'application/octet-stream',
        accept: '',
        exts: [],
        options: null,
      };
    }

    collectEl();

    if (el.protocolTip && location.protocol === 'file:') {
      el.protocolTip.classList.remove('hidden');
    }
    if (el.protocolTipClose) {
      el.protocolTipClose.addEventListener('click', function () {
        el.protocolTip.classList.add('hidden');
      });
    }

    renderOptions();

    if (el.fileInput && pair.accept) el.fileInput.setAttribute('accept', pair.accept);
    if (pair.multiple && el.fileInput) el.fileInput.setAttribute('multiple', 'multiple');

    if (el.startHint) {
      el.startHint.textContent =
        pair.kind === 'ffmpeg'
          ? '转换全程在本机浏览器内完成，首次使用需下载约 31MB 内核。'
          : pair.kind === 'image'
          ? '图片转换使用浏览器原生能力，不需要下载内核。'
          : pair.kind === 'images-to-pdf'
          ? 'PDF 在本地生成，图片不会上传。'
          : 'PDF 解析在本地完成，需要从 CDN 加载 pdf.js。';
    }

    if (el.dropzone && el.fileInput) {
      el.dropzone.addEventListener('click', function () {
        el.fileInput.click();
      });
      el.dropzone.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          el.fileInput.click();
        }
      });
      ['dragenter', 'dragover'].forEach(function (type) {
        el.dropzone.addEventListener(type, function (e) {
          e.preventDefault();
          el.dropzone.classList.add('dragover');
        });
      });
      ['dragleave', 'drop'].forEach(function (type) {
        el.dropzone.addEventListener(type, function (e) {
          e.preventDefault();
          el.dropzone.classList.remove('dragover');
        });
      });
      el.dropzone.addEventListener('drop', function (e) {
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
          handleFiles(e.dataTransfer.files);
        }
      });
      el.fileInput.addEventListener('change', function (e) {
        handleFiles(e.target.files);
      });
    }

    if (el.clearBtn) el.clearBtn.addEventListener('click', resetAll);
    if (el.startBtn) el.startBtn.addEventListener('click', startConvert);
    if (el.cancelBtn) el.cancelBtn.addEventListener('click', cancelConvert);
    if (el.againBtn) el.againBtn.addEventListener('click', resetAll);
    if (el.downloadAllBtn) {
      el.downloadAllBtn.addEventListener('click', function () {
        var list = state.results;
        list.forEach(function (r, i) {
          setTimeout(function () {
            var a = document.createElement('a');
            a.href = r.url;
            a.download = r.name;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
          }, i * 400);
        });
      });
    }

    // 运行中离开页面会中断内存里的转换，给出一次浏览器原生提示
    window.addEventListener('beforeunload', function (e) {
      if (state.busy) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  if (document.body.getAttribute('data-pair')) {
    initConvertPage();
  } else {
    initTabs();
  }
})();
