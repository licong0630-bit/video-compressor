/* =========================================================
 * 阿氓-便捷工具箱 · 纯前端本地处理
 * 引擎：@ffmpeg/ffmpeg 0.12.x + @ffmpeg/core 0.12.x（单线程版，非 core-mt）
 * 特性：无后端 / 无构建步骤 / 不依赖 SharedArrayBuffer / 不需要 COOP+COEP
 * ========================================================= */

/* ------------------ 配置 ------------------ */

const FFMPEG_VERSION = '0.12.10';
const CORE_VERSION = '0.12.6';

/**
 * FFmpeg 主模块 CDN 候选（按顺序尝试，第一个可用即用）。
 * 使用动态 import，避免某个 CDN 不可用时整个页面失效。
 */
const FFMPEG_MODULE_URLS = [
  // 国内优先走 npmmirror（会自动回显 Origin，CORS 可用）
  `https://registry.npmmirror.com/@ffmpeg/ffmpeg/${FFMPEG_VERSION}/files/dist/esm/index.js`,
  `https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@${FFMPEG_VERSION}/dist/esm/index.js`,
  `https://fastly.jsdelivr.net/npm/@ffmpeg/ffmpeg@${FFMPEG_VERSION}/dist/esm/index.js`,
  `https://unpkg.com/@ffmpeg/ffmpeg@${FFMPEG_VERSION}/dist/esm/index.js`,
];

/** 本地自托管内核目录（把 ffmpeg-core.js / ffmpeg-core.wasm 放进去即可离线使用） */
const LOCAL_CORE_BASE = './vendor/ffmpeg-core';
/** 若已把内核放到 vendor/ffmpeg-core/ 并希望完全离线，把这里改成 true */
const PREFER_LOCAL_CORE = false;

/** ffmpeg-core（单线程）CDN 候选 */
const CORE_BASE_URLS = (PREFER_LOCAL_CORE
  ? [LOCAL_CORE_BASE]
  : [
      `https://registry.npmmirror.com/@ffmpeg/core/${CORE_VERSION}/files/dist/esm`,
      `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
      `https://fastly.jsdelivr.net/npm/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
      `https://unpkg.com/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
    ]
).concat(PREFER_LOCAL_CORE ? [] : [LOCAL_CORE_BASE]);

/** 建议的单文件上限（超过后浏览器内存压力较大） */
const MAX_FILE_BYTES = 1.5 * 1024 * 1024 * 1024;

/** 画质档位：CRF 越小画质越好、体积越大 */
const QUALITY_PRESETS = {
  high: { crf: 20, preset: 'faster', audioKbps: 128, maxHeight: 0, label: '高画质' },
  medium: { crf: 25, preset: 'veryfast', audioKbps: 96, maxHeight: 1080, label: '中画质' },
  low: { crf: 30, preset: 'veryfast', audioKbps: 64, maxHeight: 720, label: '低画质' },
};

/** 进度分段：内核加载 → 读取/解析 → 编码 → 收尾 */
const PHASE = { LOAD_END: 45, PREP_END: 50, ENCODE_END: 95, DONE: 100 };

/* ------------------ DOM ------------------ */

const $ = (id) => document.getElementById(id);

const el = {
  dropzone: $('dropzone'),
  fileInput: $('fileInput'),
  filePanel: $('filePanel'),
  progressPanel: $('progressPanel'),
  resultPanel: $('resultPanel'),
  fileName: $('fileName'),
  metaSize: $('metaSize'),
  metaDuration: $('metaDuration'),
  metaResolution: $('metaResolution'),
  metaFormat: $('metaFormat'),
  preview: $('preview'),
  thumb: document.querySelector('.thumb'),
  thumbFallback: $('thumbFallback'),
  clearBtn: $('clearBtn'),
  targetSize: $('targetSize'),
  targetRange: $('targetRange'),
  sizeValueLabel: $('sizeValueLabel'),
  rangeMaxText: $('rangeMaxText'),
  sizeHint: $('sizeHint'),
  quickSizes: $('quickSizes'),
  sizeMode: $('sizeMode'),
  qualityMode: $('qualityMode'),
  startBtn: $('startBtn'),
  cancelBtn: $('cancelBtn'),
  againBtn: $('againBtn'),
  stageText: $('stageText'),
  percentText: $('percentText'),
  progressFill: $('progressFill'),
  progressDetail: $('progressDetail'),
  logLine: $('logLine'),
  beforeSize: $('beforeSize'),
  afterSize: $('afterSize'),
  savedRatio: $('savedRatio'),
  downloadBtn: $('downloadBtn'),
  suggestBox: $('suggestBox'),
  suggestValue: $('suggestValue'),
  applySuggestBtn: $('applySuggestBtn'),
  errorBox: $('errorBox'),
};

/* ------------------ 状态 ------------------ */

const state = {
  file: null,
  base: '',
  ext: 'mp4',
  mode: 'size',
  quality: 'medium',
  meta: { duration: 0, width: 0, height: 0, ok: false, url: '' },
  probe: null,
  busy: false,
  cancelRequested: false,
  result: null,
};

/* ------------------ 工具函数 ------------------ */

class CancelError extends Error {
  constructor() {
    super('用户已取消');
    this.name = 'CancelError';
  }
}

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function formatBytes(bytes, digits = 1) {
  if (typeof bytes !== 'number' || !isFinite(bytes)) return '—';
  if (bytes < 1024) return bytes + ' B';
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let i = -1;
  do {
    value /= 1024;
    i += 1;
  } while (value >= 1024 && i < units.length - 1);
  return (value >= 100 ? value.toFixed(0) : value.toFixed(digits)) + ' ' + units[i];
}

function formatDuration(seconds) {
  if (!seconds || !isFinite(seconds) || seconds <= 0) return '—';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return (h > 0 ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}

function splitName(name) {
  const i = name.lastIndexOf('.');
  if (i <= 0 || i === name.length - 1) return { base: name, ext: 'mp4' };
  return { base: name.slice(0, i), ext: name.slice(i + 1).toLowerCase() };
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

function showPanel(name) {
  el.filePanel.classList.toggle('hidden', name !== 'file');
  el.progressPanel.classList.toggle('hidden', name !== 'progress');
  el.resultPanel.classList.toggle('hidden', name !== 'result');
}
/** 让填写区与进度/结果同时可见 */
function showFilePanel(alsoProgress) {
  el.filePanel.classList.remove('hidden');
  el.progressPanel.classList.toggle('hidden', !alsoProgress);
  el.resultPanel.classList.add('hidden');
}

function setProgress({ stage, percent, detail }) {
  if (typeof stage === 'string') el.stageText.textContent = stage;
  if (typeof percent === 'number' && isFinite(percent)) {
    const p = clamp(percent, 0, 100);
    el.progressFill.style.width = p.toFixed(1) + '%';
    el.percentText.textContent = Math.round(p) + '%';
  }
  if (typeof detail === 'string') el.progressDetail.textContent = detail;
}

function setBusy(busy) {
  state.busy = busy;
  el.startBtn.disabled = busy;
  el.startBtn.textContent = busy ? '压缩中…' : '开始压缩';
  el.clearBtn.disabled = busy;
  el.targetSize.disabled = busy;
  el.targetRange.disabled = busy;
}

/* ------------------ CDN 加载体（带兜底与进度） ------------------ */

/**
 * 把远端/本地资源下载为 Blob URL。
 * @param {string} url 资源地址
 * @param {string} mimeType MIME
 * @param {(loaded:number,total:number)=>void} [onProgress]
 */
/** 单次下载允许的“无新数据”时长，超过即中断本次候选并切下一个镜像 */
const NET_STALL_MS = 30000;

async function toBlobURL(url, mimeType, onProgress) {
  const controller = new AbortController();
  let stalled = false;
  let stallTimer = 0;

  const armStallTimer = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      stalled = true;
      try {
        controller.abort();
      } catch (err) {
        /* ignore */
      }
    }, NET_STALL_MS);
  };
  armStallTimer();

  try {
    const res = await fetch(url, {
      mode: 'cors',
      credentials: 'omit',
      cache: 'force-cache',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length')) || 0;

    if (!res.body || typeof onProgress !== 'function') {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = 0;
      const buffer = await res.arrayBuffer();
      if (!buffer.byteLength) throw new Error('资源内容为空');
      return URL.createObjectURL(new Blob([buffer], { type: mimeType }));
    }

    const reader = res.body.getReader();
    const chunks = [];
    let loaded = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      armStallTimer(); // 每收到一块数据就重置超时
      chunks.push(value);
      loaded += value.length;
      onProgress(loaded, total);
    }
    if (!loaded) throw new Error('资源内容为空');
    return URL.createObjectURL(new Blob(chunks, { type: mimeType }));
  } catch (err) {
    if (stalled) {
      throw new Error(`${Math.round(NET_STALL_MS / 1000)} 秒没有收到任何数据（网络不通或被拦截）`);
    }
    throw err;
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
  }
}

/** 依次尝试候选地址，全部失败才抛错 */
async function withFallback(candidates, task, label) {
  let lastError = null;
  for (const item of candidates) {
    try {
      return await task(item);
    } catch (err) {
      lastError = err;
      console.warn(`[ffmpeg] ${label} 加载失败：${item}`, err);
    }
  }
  const reason = lastError && lastError.message ? lastError.message : '未知错误';
  throw new Error(`${label} 加载失败（${reason}），请检查网络后重试`);
}

/**
 * 构造 FFmpeg 的 worker 脚本。
 * 直接把 CDN 上的 worker.js 作为 Worker 地址会触发跨域限制，
 * 因此下载源码 → 把相对 import 改写成绝对地址 → 生成同源 Blob URL。
 */
async function createClassWorkerURL(moduleURL) {
  const workerURL = moduleURL.slice(0, moduleURL.lastIndexOf('/') + 1) + 'worker.js';
  const res = await fetch(workerURL, { mode: 'cors', credentials: 'omit' });
  if (!res.ok) throw new Error(`worker.js HTTP ${res.status}`);
  let source = await res.text();
  if (!source || source.length < 100) throw new Error('worker.js 内容异常');
  source = source.replace(
    /(\bfrom\s*|\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"]+)\2/g,
    (_match, prefix, quote, spec) => `${prefix}${quote}${new URL(spec, workerURL).href}${quote}`
  );
  return URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
}

/** 下载 ffmpeg-core（单线程版）并返回两个 Blob URL */
async function loadCoreAssets(onStatus) {
  let lastChangeAt = Date.now();

  // 慢速/停滞时的兜底提示：每 3 秒检查一次，若长时间无新数据就明说，避免用户以为卡死
  const slowTimer = setInterval(() => {
    const idleSec = Math.round((Date.now() - lastChangeAt) / 1000);
    if (idleSec >= 12) {
      onStatus({
        stage: '加载压缩内核',
        detail:
          `网络较慢：已 ${idleSec} 秒没有新的下载数据，仍在等待` +
          `（连续 ${Math.round(NET_STALL_MS / 1000)} 秒无数据会自动切换到下一个镜像）…`,
      });
    }
  }, 3000);

  const reporter = (base, label, basePercent, span) => (loaded, total) => {
    lastChangeAt = Date.now();
    onStatus({
      stage: '加载压缩内核',
      // 部分镜像用 gzip 传输，content-length 是压缩后长度，需把比例夹在 0~1
      percent: total ? basePercent + Math.min(loaded / total, 1) * span : undefined,
      detail: `${label} ${formatBytes(loaded)}${total ? ' / ' + formatBytes(total) : ''} · 镜像 ${new URL(base).host}`,
    });
  };

  try {
    const coreURL = await withFallback(
      CORE_BASE_URLS,
      (base) =>
        toBlobURL(`${base}/ffmpeg-core.js`, 'text/javascript', reporter(base, '正在下载内核脚本', 0, 10)),
      'ffmpeg-core.js'
    );

    lastChangeAt = Date.now();
    const wasmURL = await withFallback(
      CORE_BASE_URLS,
      (base) =>
        toBlobURL(
          `${base}/ffmpeg-core.wasm`,
          'application/wasm',
          reporter(base, '正在下载内核', 10, PHASE.LOAD_END - 10)
        ),
      'ffmpeg-core.wasm'
    );

    return { coreURL, wasmURL };
  } finally {
    clearInterval(slowTimer);
  }
}

let instancePromise = null;
let activeInstance = null;

/**
 * file:// 场景预检：Chrome 等浏览器禁止 file:// 页面创建 Web Worker，
 * 而 FFmpeg 内核必须在 Worker 中运行。这里先做一次极轻量的探测，
 * 明确失败就立即给出可操作提示，避免用户卡在“正在启动压缩内核”没有任何反馈。
 * http(s) 下直接跳过，不产生额外开销。
 */
/** file:// 下预检上层 Worker 能否加载（http(s) 下直接跳过） */
function skipProbeOutsideFileMode() {
  return location.protocol === 'file:';
}

/**
 * 用真实的 Worker 脚本做一次探测：file:// 页面里浏览器常会拒绝加载
 * 跨域模块 Worker，库内部只在 Worker 里报错、不会让 load() reject，
 * 用户就会一直卡在“正在启动压缩内核”。这里提前拿到失败原因。
 * @param {string} classWorkerURL 已生成的 Worker Blob URL
 * @returns {Promise<string|null>} 失败原因，可用则为 null
 */
function probeWorkerInFileMode(classWorkerURL) {
  return new Promise((resolve) => {
    if (!skipProbeOutsideFileMode()) {
      resolve(null);
      return;
    }
    let worker = null;
    try {
      worker = new Worker(classWorkerURL, { type: 'module' });
    } catch (err) {
      resolve((err && err.message) || '浏览器禁止创建 Web Worker');
      return;
    }

    let settled = false;
    const finish = (problem) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        worker.terminate();
      } catch (err) {
        /* ignore */
      }
      resolve(problem);
    };
    // 没有 error 事件即认为 Worker 可用
    const timer = setTimeout(() => finish(null), 6000);
    worker.addEventListener('error', (e) => {
      const detail = (e && e.message) || '浏览器拒绝加载 Worker 脚本（跨域模块被拦截）';
      finish(detail);
    });
  });
}

async function loadFFmpegInstance(onStatus) {
  let lastError = null;

  for (const moduleURL of FFMPEG_MODULE_URLS) {
    try {
      onStatus({ detail: `正在加载 FFmpeg 模块（${new URL(moduleURL).host}）…` });
      const mod = await import(/* webpackIgnore: true */ moduleURL);
      const FFmpegCtor = mod && mod.FFmpeg;
      if (typeof FFmpegCtor !== 'function') throw new Error('模块中未找到 FFmpeg 类');

      const classWorkerURL = await createClassWorkerURL(moduleURL);

      // file:// 下先确认 Worker 能起来，再决定要不要下载 30MB 内核
      const workerProblem = await probeWorkerInFileMode(classWorkerURL);
      if (workerProblem) {
        const fatal = new Error(
          '当前以 file:// 方式打开，浏览器阻止了压缩内核的 Worker 脚本（' +
            workerProblem +
            '），压缩功能无法使用。请改用本地服务器打开：在本项目目录执行 ' +
            'python3 -m http.server 8000，然后访问 http://127.0.0.1:8000'
        );
        fatal.fatal = true; // 环境限制，换镜像没有意义
        throw fatal;
      }

      const { coreURL, wasmURL } = await loadCoreAssets(onStatus);

      onStatus({ stage: '初始化内核', percent: PHASE.LOAD_END - 2, detail: '正在启动压缩内核…' });
      const instance = new FFmpegCtor();
      // 启动阶段也加超时：个别环境内核可能既不成功也不报错，不允许静默等待
      await Promise.race([
        instance.load({ coreURL, wasmURL, classWorkerURL }),
        new Promise((_, reject) =>
          setTimeout(
            () => reject(new Error('压缩内核启动超时（90 秒），可能是浏览器限制或内核文件损坏')),
            90000
          )
        ),
      ]);
      activeInstance = instance;
      return instance;
    } catch (err) {
      lastError = err;
      // 环境性限制（如 file:// 禁止 Worker）换镜像也没用，直接抛给用户
      if (err && err.fatal) throw err;
      console.warn('[ffmpeg] 主模块加载失败：' + moduleURL, err);
    }
  }

  throw new Error(
    '压缩内核加载失败（' + (lastError && lastError.message ? lastError.message : '未知错误') +
      '）。请检查网络能否访问 CDN，或参考 README 将内核自托管到 vendor/ffmpeg-core/。'
  );
}

function ensureFFmpeg(onStatus) {
  if (!instancePromise) {
    instancePromise = loadFFmpegInstance(onStatus).catch((err) => {
      instancePromise = null;
      activeInstance = null;
      throw err;
    });
  }
  return instancePromise;
}

/* ------------------ 读取视频基本信息 ------------------ */

/** 用 <video> 快速取时长/分辨率（MKV/AVI 等浏览器不支持的格式会失败） */
function readVideoMeta(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const probeEl = document.createElement('video');
    let settled = false;

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok,
        url,
        duration: ok && isFinite(probeEl.duration) ? probeEl.duration : 0,
        width: ok ? probeEl.videoWidth || 0 : 0,
        height: ok ? probeEl.videoHeight || 0 : 0,
      });
    };

    const timer = setTimeout(() => finish(false), 5000);
    probeEl.onloadedmetadata = () => finish(true);
    probeEl.onerror = () => finish(false);
    probeEl.preload = 'metadata';
    probeEl.muted = true;
    probeEl.src = url;
  });
}

/** 用 ffmpeg 日志解析时长、分辨率、编码（兼容所有输入格式） */
async function probeWithFFmpeg(instance, inputName) {
  const logs = [];
  const onLog = ({ message }) => {
    if (typeof message === 'string') logs.push(message);
  };

  instance.on('log', onLog);
  try {
    // 仅探测：没有输出文件，ffmpeg 会以非 0 退出并把信息打到日志里
    await instance.exec(['-hide_banner', '-i', inputName]);
  } catch (err) {
    /* 预期的非 0 返回，忽略 */
  }
  instance.off('log', onLog);

  const text = logs.join('\n');
  const info = { duration: 0, width: 0, height: 0, videoCodec: '', hasAudio: false, raw: text };

  const dm = text.match(/Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (dm) {
    info.duration = Number(dm[1]) * 3600 + Number(dm[2]) * 60 + parseFloat(dm[3]);
  }

  const vm = text.match(/Stream #\d+:\d+[^\n]*?:\s*Video:\s*([^\n]+)/);
  if (vm) {
    const line = vm[1];
    info.videoCodec = (line.split(/[,\s]/)[0] || '').toLowerCase();
    const rm = line.match(/(\d{2,5})x(\d{2,5})/);
    if (rm) {
      info.width = Number(rm[1]);
      info.height = Number(rm[2]);
    }
  }

  info.hasAudio = /Stream #\d+:\d+[^\n]*?:\s*Audio:/.test(text);
  return info;
}

/* ------------------ 目标体积滑杆 ------------------ */

const SIZE_MIN_MB = 1;
const SIZE_DEFAULT_MB = 20;
const SIZE_MIN_MAX_MB = 10;      // 小文件时滑杆上限至少 10MB
const SIZE_FALLBACK_MAX_MB = 100; // 未选择文件时的默认上限

/**
 * 滑杆上限：原文件大小换算 MB 向上取整，小于 10MB 时按 10MB
 */
function rangeMaxMB() {
  const bytes = state.file && state.file.size ? state.file.size : 0;
  if (!bytes) return SIZE_FALLBACK_MAX_MB;
  return Math.max(SIZE_MIN_MAX_MB, Math.ceil(bytes / (1024 * 1024)));
}

/** 绘制滑杆已填充比例 */
function paintRange(mb, max) {
  const span = Math.max(max - SIZE_MIN_MB, 1);
  const pct = clamp(((mb - SIZE_MIN_MB) / span) * 100, 0, 100);
  el.targetRange.style.setProperty('--range-pct', pct.toFixed(2) + '%');
}

/**
 * 设置目标体积：同步滑杆、数值显示与隐藏字段
 * @returns {number} 实际生效的 MB
 */
function setTargetMB(mb, options) {
  const silent = !!(options && options.silent);
  const max = rangeMaxMB();
  const value = clamp(Math.round(Number(mb) || SIZE_DEFAULT_MB), SIZE_MIN_MB, max);

  el.targetRange.max = String(max);
  el.targetRange.value = String(value);
  el.targetRange.setAttribute('aria-valuetext', value + ' MB');
  el.targetSize.value = String(value);
  el.sizeValueLabel.textContent = value + ' MB';
  if (el.rangeMaxText) el.rangeMaxText.textContent = max + ' MB';
  paintRange(value, max);

  if (!silent) updateSizeHint();
  return value;
}

/** 让快捷按钮的选中态与当前值保持一致 */
function syncQuickActive() {
  const mb = getTargetMB();
  el.quickSizes.querySelectorAll('button[data-size]').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.size) === mb);
  });
}

/** 文件变化后按新的上限重设一次滑杆（不触发提示刷新） */
function refreshSizeRange() {
  setTargetMB(getTargetMB(), { silent: true });
}

function getTargetMB() {
  const fromRange = parseFloat(el.targetRange.value);
  const raw = isFinite(fromRange) ? fromRange : parseFloat(el.targetSize.value);
  return clamp(isFinite(raw) ? raw : SIZE_DEFAULT_MB, SIZE_MIN_MB, rangeMaxMB());
}

/**
 * 依据模式生成 ffmpeg 参数
 * @returns {{args:string[], videoKbps:number, crf:number|null, audioKbps:number, filter:string, warning:string, desc:string}}
 */
function buildPlan(probe, fileSize, inputName) {
  const duration = probe.duration;
  const srcTotalKbps = duration > 0 ? (fileSize * 8) / duration / 1000 : 0;
  const preset = QUALITY_PRESETS[state.quality] || QUALITY_PRESETS.medium;

  let videoKbps = 0;
  let crf = null;
  let audioKbps = 96;
  let maxHeight = 0;
  let warning = '';

  if (state.mode === 'size') {
    const targetMB = getTargetMB();
    const targetTotalKbps = (targetMB * 1024 * 1024 * 8) / duration / 1000;
    audioKbps = targetTotalKbps > 1400 ? 128 : targetTotalKbps > 700 ? 96 : 64;
    videoKbps = Math.floor((targetTotalKbps - audioKbps) * 0.96);

    const srcVideoKbps = Math.max(srcTotalKbps - audioKbps, 1);
    if (videoKbps >= srcVideoKbps * 0.98) {
      videoKbps = Math.floor(srcVideoKbps * 0.85);
      warning = '目标体积不小于源文件，已按源码率约 85% 重新编码，压缩幅度有限。';
    }
    if (videoKbps < 150) {
      videoKbps = 150;
      warning = '目标体积过小，已使用最低可用码率 150 kbps，实际输出可能略大于目标体积。';
    }
    videoKbps = Math.round(videoKbps / 10) * 10;

    if (videoKbps < 450) maxHeight = 480;
    else if (videoKbps < 1100) maxHeight = 720;
    else if (videoKbps < 2600) maxHeight = 1080;
    else maxHeight = 0;
  } else {
    crf = preset.crf;
    audioKbps = preset.audioKbps;
    maxHeight = preset.maxHeight;
  }

  const filter = maxHeight && probe.height && probe.height > maxHeight ? `scale=-2:${maxHeight}` : '';

  const args = [
    '-i', inputName,
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-sn',
    '-dn',
    '-c:v', 'libx264',
    '-preset', state.mode === 'size' ? 'veryfast' : preset.preset,
    '-pix_fmt', 'yuv420p',
  ];

  if (crf !== null) {
    args.push('-crf', String(crf));
  } else {
    args.push(
      '-b:v', `${videoKbps}k`,
      '-maxrate', `${Math.round(videoKbps * 1.5)}k`,
      '-bufsize', `${Math.round(videoKbps * 2)}k`
    );
  }

  if (filter) args.push('-vf', filter);

  args.push(
    '-c:a', 'aac',
    '-b:a', `${audioKbps}k`,
    '-ac', '2',
    '-movflags', '+faststart',
    '-y', 'output.mp4'
  );

  const desc = crf !== null
    ? `${preset.label}（CRF ${crf}${filter ? '，' + maxHeight + 'p 上限' : ''}）`
    : `视频码率 ${videoKbps} kbps${filter ? '，' + maxHeight + 'p 上限' : ''}`;

  return { args, videoKbps, crf, audioKbps, filter, warning, desc };
}

/* ------------------ 主流程 ------------------ */

async function startCompress() {
  if (!state.file || state.busy) return;

  // 隐私埋点：仅记录工具名、扩展名、大小区间、结果与耗时，不涉及文件名或内容
  const trackJob = window.MarvisAnalytics
    ? window.MarvisAnalytics.jobStart({ tool: 'video-compress', page: 'compress', files: [state.file], outExt: 'mp4' })
    : null;

  clearError();
  state.cancelRequested = false;
  state.result = null;
  setBusy(true);
  el.logLine.textContent = '';
  showFilePanel(true);
  setProgress({ stage: '准备中', percent: 0, detail: '正在初始化压缩内核…' });

  const inputName = 'input.' + state.ext;
  const outputName = 'output.mp4';
  let instance = null;
  let onProgress = null;
  let onLog = null;

  try {
    instance = await ensureFFmpeg((s) => setProgress(s));
    if (state.cancelRequested) throw new CancelError();

    setProgress({ stage: '读取视频', percent: PHASE.LOAD_END, detail: '正在把视频读入浏览器内存…' });
    const buffer = await state.file.arrayBuffer();
    if (state.cancelRequested) throw new CancelError();
    await instance.writeFile(inputName, new Uint8Array(buffer));

    setProgress({ stage: '解析视频', percent: PHASE.PREP_END - 1, detail: '正在读取时长、分辨率与编码信息…' });
    const probe = await probeWithFFmpeg(instance, inputName);
    state.probe = probe;

    if (!probe.duration || !isFinite(probe.duration) || probe.duration <= 0.05) {
      throw new Error('无法读取视频时长，文件可能已损坏或编码不受支持。');
    }

    const plan = buildPlan(probe, state.file.size, inputName);
    if (plan.warning) showWarning(plan.warning);

    onProgress = ({ progress }) => {
      const p = typeof progress === 'number' && isFinite(progress) ? progress : 0;
      const percent = PHASE.PREP_END + clamp(p, 0, 1) * (PHASE.ENCODE_END - PHASE.PREP_END);
      setProgress({ percent });
    };
    onLog = ({ message }) => {
      if (typeof message !== 'string') return;
      const line = message.trim();
      // 只显示有信息量的编码进度行，过滤 ffmpeg 退出时的噪声日志
      if (!line || /^Aborted\(\)$/.test(line) || /^(Exiting|Killed|Conversion failed)/.test(line)) return;
      el.logLine.textContent = line.slice(0, 160);
    };

    instance.on('progress', onProgress);
    instance.on('log', onLog);

    setProgress({
      stage: '压缩中',
      percent: PHASE.PREP_END,
      detail: `正在编码（${plan.desc}），请勿关闭页面…`,
    });

    const code = await instance.exec(plan.args);

    instance.off('progress', onProgress);
    instance.off('log', onLog);
    onProgress = null;
    onLog = null;

    if (state.cancelRequested) throw new CancelError();
    if (code !== 0) {
      throw new Error('编码失败（ffmpeg 返回码 ' + code + '）。可尝试改用其他画质档位，或确认视频编码是否为 H.264/H.265/VP9 等常见格式。');
    }

    setProgress({ stage: '生成文件', percent: PHASE.ENCODE_END + 3, detail: '正在准备下载文件…' });
    const data = await instance.readFile(outputName);
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (!bytes.length) throw new Error('输出文件为空，编码可能失败。');

    const blob = new Blob([bytes], { type: 'video/mp4' });

    await instance.deleteFile(inputName).catch(() => {});
    await instance.deleteFile(outputName).catch(() => {});

    if (state.result && state.result.url) URL.revokeObjectURL(state.result.url);
    const url = URL.createObjectURL(blob);
    const outName = `${state.base}-compressed.mp4`;
    state.result = { url, blob, name: outName };

    setProgress({ stage: '完成', percent: PHASE.DONE, detail: '压缩完成' });
    renderResult({ before: state.file.size, after: blob.size, url, name: outName });
    showPanel('result');
    if (trackJob) window.MarvisAnalytics.jobEnd(trackJob, 'success', null, { outBytes: blob.size });
  } catch (err) {
    if (instance) {
      if (onProgress) {
        try { instance.off('progress', onProgress); } catch (e) { /* ignore */ }
      }
      if (onLog) {
        try { instance.off('log', onLog); } catch (e) { /* ignore */ }
      }
    }
    // 用户主动取消时 terminate() 会让 exec 抛出普通 Error，这里统一静默处理
    if (state.cancelRequested || err instanceof CancelError) {
      el.progressPanel.classList.add('hidden');
      el.filePanel.classList.remove('hidden');
      clearError();
      if (trackJob) window.MarvisAnalytics.jobEnd(trackJob, 'cancel');
      return;
    }
    console.error('[compress] 失败', err);
    el.progressPanel.classList.add('hidden');
    el.filePanel.classList.remove('hidden');
    if (trackJob) window.MarvisAnalytics.jobEnd(trackJob, 'fail', err);
    showError('压缩失败：' + (err && err.message ? err.message : String(err)));
  } finally {
    setBusy(false);
  }
}

function renderResult({ before, after, url, name }) {
  el.beforeSize.textContent = formatBytes(before);
  el.afterSize.textContent = formatBytes(after);

  const ratio = before > 0 ? (1 - after / before) * 100 : 0;
  if (ratio >= 0) {
    el.savedRatio.textContent = '↓ ' + ratio.toFixed(1) + '%';
    el.savedRatio.classList.remove('negative');
  } else {
    el.savedRatio.textContent = '↑ ' + Math.abs(ratio).toFixed(1) + '%';
    el.savedRatio.classList.add('negative');
  }

  const dl = el.downloadBtn;
  dl.href = url;
  dl.download = name;
  dl.textContent = `下载 ${name}（${formatBytes(after)}）`;

  renderSuggestion(after);
}

/* ------------------ 下次建议大小 ------------------ */

/** 建议值 = max(1, round(本次输出体积 MB × 0.85)) */
function computeSuggestedMB(afterBytes) {
  const outMB = (Number(afterBytes) || 0) / (1024 * 1024);
  return Math.max(1, Math.round(outMB * 0.85));
}

function renderSuggestion(afterBytes) {
  const mb = computeSuggestedMB(afterBytes);
  el.suggestBox.dataset.suggested = String(mb);
  el.suggestValue.textContent = `建议 ${mb} MB`;
  el.suggestBox.classList.remove('hidden');
}

/* ------------------ 文件选择与界面交互 ------------------ */

async function handleFile(file) {
  if (!file) return;
  if (state.busy) return;

  const isVideo = (file.type && file.type.startsWith('video/')) ||
    /\.(mp4|mov|mkv|avi|webm|m4v|flv|wmv|ts|mpg|mpeg|3gp|ogv)$/i.test(file.name);

  if (!isVideo) {
    showError('请选择视频文件（MP4 / MOV / MKV / AVI / WebM 等）。');
    return;
  }

  if (file.size === 0) {
    showError('文件为空，请重新选择。');
    return;
  }

  clearError();
  if (state.result && state.result.url) {
    URL.revokeObjectURL(state.result.url);
    state.result = null;
  }
  if (state.meta.url) URL.revokeObjectURL(state.meta.url);

  const { base, ext } = splitName(file.name);
  state.file = file;
  state.base = base;
  state.ext = ext;
  state.probe = null;
  state.meta = { duration: 0, width: 0, height: 0, ok: false, url: '' };

  el.fileName.textContent = file.name;
  el.fileName.title = file.name;
  el.metaSize.textContent = formatBytes(file.size);
  el.metaFormat.textContent = ext.toUpperCase();
  el.metaDuration.textContent = '读取中…';
  el.metaResolution.textContent = '读取中…';
  el.thumb.classList.remove('has-video');
  el.preview.removeAttribute('src');

  showFilePanel(false);
  refreshSizeRange();
  syncQuickActive();
  updateSizeHint();

  if (file.size > MAX_FILE_BYTES) {
    showError(`文件较大（${formatBytes(file.size)}），浏览器内存可能吃紧，压缩耗时也会明显变长，建议先切成小段再压缩。`);
  }

  const meta = await readVideoMeta(file);
  if (state.file !== file) {
    URL.revokeObjectURL(meta.url);
    return;
  }
  state.meta = meta;

  if (meta.ok) {
    el.metaDuration.textContent = formatDuration(meta.duration);
    el.metaResolution.textContent = meta.width && meta.height ? `${meta.width}×${meta.height}` : '—';
    el.preview.src = meta.url;
    el.thumb.classList.add('has-video');
  } else {
    el.metaDuration.textContent = '压缩时解析';
    el.metaResolution.textContent = '压缩时解析';
  }
  updateSizeHint();
}

function updateSizeHint() {
  if (!state.file) {
    el.sizeHint.textContent = '体积越小，画质损失越明显；建议先用 20MB 试一次。';
    return;
  }
  const mb = getTargetMB();
  const duration = state.meta.duration || (state.probe && state.probe.duration) || 0;

  if (!duration) {
    el.sizeHint.textContent = `目标体积 ${mb} MB，视频时长将在开始压缩时自动解析。`;
    return;
  }

  const targetTotalKbps = Math.round((mb * 1024 * 1024 * 8) / duration / 1000);
  const ratio = (mb * 1024 * 1024) / state.file.size;
  let text = `目标约 ${mb} MB · 需要约 ${targetTotalKbps} kbps 总码率`;

  if (ratio < 1) {
    text += `（约为原体积的 ${(ratio * 100).toFixed(0)}%）`;
  } else {
    text += '（已大于原文件，可能无法继续压缩）';
  }
  if (targetTotalKbps < 200) {
    text += '。码率偏低，画质会有明显损失';
  }
  el.sizeHint.textContent = text + '。';
}

function resetAll() {
  if (state.result && state.result.url) URL.revokeObjectURL(state.result.url);
  if (state.meta.url) URL.revokeObjectURL(state.meta.url);
  state.file = null;
  state.base = '';
  state.ext = 'mp4';
  state.meta = { duration: 0, width: 0, height: 0, ok: false, url: '' };
  state.probe = null;
  state.result = null;
  clearError();
  el.fileInput.value = '';
  el.preview.removeAttribute('src');
  el.thumb.classList.remove('has-video');
  el.logLine.textContent = '';
  el.progressFill.style.width = '0%';
  el.percentText.textContent = '0%';
  showPanel('none');
  el.suggestBox.classList.add('hidden');
  el.suggestBox.removeAttribute('data-suggested');
  setTargetMB(SIZE_DEFAULT_MB, { silent: true });
  syncQuickActive();
  setBusy(false);
}

function cancelCompress() {
  state.cancelRequested = true;
  if (activeInstance) {
    try {
      activeInstance.terminate();
    } catch (err) {
      console.warn('[ffmpeg] terminate 失败', err);
    }
  }
  activeInstance = null;
  instancePromise = null;
  state.result = null;
  setBusy(false);
  el.progressPanel.classList.add('hidden');
  el.filePanel.classList.remove('hidden');
  setProgress({ stage: '已取消', percent: 0, detail: '已取消本次压缩，可以调整参数后重试。' });
}

/* ------------------ 事件绑定 ------------------ */

el.dropzone.addEventListener('click', (e) => {
  if (e.target === el.fileInput) return;
  if (state.busy) return;
  el.fileInput.click();
});

el.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    if (!state.busy) el.fileInput.click();
  }
});

el.fileInput.addEventListener('change', () => {
  const file = el.fileInput.files && el.fileInput.files[0];
  if (file) handleFile(file);
});

['dragenter', 'dragover'].forEach((type) => {
  el.dropzone.addEventListener(type, (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!state.busy) el.dropzone.classList.add('dragover');
  });
});

['dragleave', 'drop'].forEach((type) => {
  el.dropzone.addEventListener(type, (e) => {
    e.preventDefault();
    e.stopPropagation();
    el.dropzone.classList.remove('dragover');
  });
});

el.dropzone.addEventListener('drop', (e) => {
  if (state.busy) return;
  const dt = e.dataTransfer;
  const file = dt && dt.files && dt.files[0];
  if (file) handleFile(file);
});

// 防止误拖到页面其它区域时浏览器直接打开视频
['dragover', 'drop'].forEach((type) => {
  window.addEventListener(type, (e) => {
    if (!el.dropzone.contains(e.target)) e.preventDefault();
  });
});

document.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (state.busy) return;
    document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.mode = btn.dataset.mode;
    const isSize = state.mode === 'size';
    el.sizeMode.classList.toggle('hidden', !isSize);
    el.qualityMode.classList.toggle('hidden', isSize);
    updateSizeHint();
  });
});

document.querySelectorAll('.quality-card').forEach((card) => {
  card.addEventListener('click', () => {
    if (state.busy) return;
    document.querySelectorAll('.quality-card').forEach((c) => c.classList.remove('active'));
    card.classList.add('active');
    const input = card.querySelector('input[type="radio"]');
    if (input) input.checked = true;
    state.quality = card.dataset.quality;
  });
});

el.quickSizes.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-size]');
  if (!btn || state.busy) return;
  setTargetMB(Number(btn.dataset.size));
  syncQuickActive();
});

el.targetRange.addEventListener('input', () => {
  if (state.busy) return;
  setTargetMB(parseFloat(el.targetRange.value));
  syncQuickActive();
});

el.applySuggestBtn.addEventListener('click', () => {
  if (state.busy) return;
  const mb = Number(el.suggestBox.dataset.suggested) || SIZE_DEFAULT_MB;

  // 切回「按目标体积」模式
  document.querySelectorAll('.seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === 'size');
  });
  state.mode = 'size';
  el.sizeMode.classList.remove('hidden');
  el.qualityMode.classList.add('hidden');

  // 把滑杆移到建议值（自动按原文件上限夹取）
  setTargetMB(mb);
  syncQuickActive();

  // 让填写区重新可见，便于直接再压一次（结果区保留以便下载本次文件）
  el.filePanel.classList.remove('hidden');
  el.sizeMode.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

el.startBtn.addEventListener('click', startCompress);
el.cancelBtn.addEventListener('click', cancelCompress);
el.clearBtn.addEventListener('click', () => {
  if (state.busy) return;
  resetAll();
});
el.againBtn.addEventListener('click', () => {
  resetAll();
});

window.addEventListener('beforeunload', () => {
  if (state.result && state.result.url) URL.revokeObjectURL(state.result.url);
});

/* ------------------ 初始化 ------------------ */

(function init() {
  setTargetMB(SIZE_DEFAULT_MB, { silent: true });
  syncQuickActive();
  setProgress({ stage: '准备中', percent: 0, detail: '' });
  el.logLine.textContent = '';

  // 以 file:// 直接双击打开时，浏览器会限制部分能力，给出可关闭的提示
  if (location.protocol === 'file:') {
    const tip = $('protocolTip');
    const close = $('protocolTipClose');
    if (tip) {
      tip.classList.remove('hidden');
      if (close) {
        close.addEventListener('click', () => tip.classList.add('hidden'));
      }
    }
  }
})();
