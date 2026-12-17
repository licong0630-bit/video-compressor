/**
 * AI 超分引擎（Real-ESRGAN / ONNX Runtime Web）
 * ------------------------------------------------------------
 * 运行时：onnxruntime-web 1.20.1（本地 assets/vendor/ort/，不依赖 CDN）
 * 模型库：6 档 ONNX 权重，小模型随仓库入库，>33MB 的运行时下载并缓存 IndexedDB
 *   - light     : realesr-general-x4v3.onnx（通用轻量，2.3MB，入库）
 *   - x4plus    : RealESRGAN_x4plus.onnx（高质照片，32.2MiB，不入库，首次联网下载）
 *   - ultrasharp: 4x-UltraSharpV2-Lite.onnx（人像/产品，28.4MiB，入库）
 *   - wdn       : realesr-general-wdn-x4v3.onnx（噪点/老照片，4.6MiB，入库）
 *   - anime     : RealESRGAN_x4plus_anime_6B.onnx（插画线条，8.6MiB，入库）
 *   - faithful  : swin2sr-realworld-x4-fp16.onnx（保真优先，27.0MiB，入库）
 * 推理：WebGPU 优先，失败回退 WASM；全部在浏览器本地完成，图片不上传。
 * 管线：分块（tile）+ 镜像 padding，避免块间接缝；大图按块推进并回报进度。
 */
(function () {
  'use strict';

  var ORT_DIR = 'assets/vendor/ort/';
  var MODEL_BASE = 'assets/models/';
  var ORT_SCRIPT = ORT_DIR + 'ort.webgpu.min.js';
  var IDB_NAME = 'ai-upscale-models';
  var IDB_STORE = 'models';

  // file:// 直开模式：脚本注入不触发 CORS，用来替代 fetch
  var FILE_MODE = (typeof location !== 'undefined') && location.protocol === 'file:';
  var INLINE_ORT_JS = ORT_DIR + 'inline/ort-inline.js';
  var INLINE_MODEL_JS = 'assets/models/inline/model-realesr-general-x4v3.js';
  var inlineOrtReady = null;
  var inlineModelReady = {};

  // 适用场景分组（UI 选择器按此分组展示）
  var GROUPS = [
    { id: 'photo', label: '照片（通用）', hint: '风景 / 日常照片，重建纹理提升清晰度' },
    { id: 'portrait', label: '人像 / 产品', hint: '人脸与商品主体，锐度与边缘更强' },
    { id: 'denoise', label: '噪点 / 老照片', hint: '高 ISO 噪点、扫描件与老照片去噪' },
    { id: 'anime', label: '插画线条', hint: '二次元插画、线稿、纯色块' },
    { id: 'faithful', label: '保真优先', hint: '老文档、文字、票据，尽量少虚构纹理' }
  ];

  /**
   * 模型库（唯一数据源；assets/models/models-manifest.json 与之保持一致，供部署与体积审计）
   * repo: 'git'    体积较小，随仓库提交（assets/models/ 下）
   * repo: 'remote' 超过 33MB 不入库，运行时从 urls 依次尝试下载并缓存到 IndexedDB
   * align: 输入宽高需对齐的倍数（Swin2SR 的窗口划分要求 8 的整数倍）
   */
  var TIERS = {
    light: {
      id: 'light', group: 'photo', label: '轻量通用',
      model: 'Real-ESRGAN general x4v3', fileName: 'realesr-general-x4v3.onnx',
      bytes: 2452487, repo: 'git', local: true,
      tile: 160, pad: 16, align: 1, scale: 4, backend: 'gan',
      scene: '通用 4x，体积最小、速度最快，纹理重建偏保守',
      note: 'GAN 类重建，可能产生塑料感与纹理幻觉，人脸与文字请放大后人工核对。'
    },
    x4plus: {
      id: 'x4plus', group: 'photo', label: '高质照片',
      model: 'RealESRGAN x4plus (full)', fileName: 'RealESRGAN_x4plus.onnx',
      bytes: 33732421, repo: 'remote', local: false,
      tile: 96, pad: 12, align: 1, scale: 4, backend: 'gan',
      scene: '完整版 RealESRGAN，细节与锐度最强，速度最慢；>33MB 不入库，首次使用联网下载',
      note: 'GAN 类重建，纹理幻觉最明显（人脸五官、文字笔画可能被改写），务必人工核对。',
      urls: [
        'https://huggingface.co/julienkay/Real-ESRGAN-onnx/resolve/main/onnx/RealESRGAN_x4plus.onnx',
        'https://hf-mirror.com/julienkay/Real-ESRGAN-onnx/resolve/main/onnx/RealESRGAN_x4plus.onnx'
      ]
    },
    ultrasharp: {
      id: 'ultrasharp', group: 'portrait', label: '人像 / 产品',
      model: '4x-UltraSharpV2 Lite', fileName: '4x-UltraSharpV2-Lite.onnx',
      bytes: 29734088, repo: 'git', local: true,
      tile: 128, pad: 12, align: 1, scale: 4, backend: 'gan',
      scene: '偏人像与商品主体，边缘锐利；原始 4x-UltraSharp 无公开 ONNX，此处用同系列 V2 Lite 权重',
      note: 'GAN 类重建，皮肤与发丝易出现塑料感，五官细节请人工核对（本档为 V2 Lite，非原始 4x-UltraSharp）。'
    },
    wdn: {
      id: 'wdn', group: 'denoise', label: '噪点 / 老照片',
      model: 'Real-ESRGAN general wdn x4v3', fileName: 'realesr-general-wdn-x4v3.onnx',
      bytes: 4858445, repo: 'git', local: true,
      tile: 160, pad: 16, align: 1, scale: 4, backend: 'gan',
      scene: '带去噪倾向的通用权重，适合高 ISO 噪点照与扫描老照片',
      note: '会抹平部分颗粒与噪点，细节可能被一并平滑；文字与细线条请核对。'
    },
    anime: {
      id: 'anime', group: 'anime', label: '插画线条',
      model: 'RealESRGAN x4plus anime 6B', fileName: 'RealESRGAN_x4plus_anime_6B.onnx',
      bytes: 9024810, repo: 'git', local: true,
      tile: 128, pad: 16, align: 1, scale: 4, backend: 'gan',
      scene: '二次元插画、动画截图、线稿，线条干净、色块平整',
      note: '针对线条与色块优化，用在真实照片上会出现明显涂抹感。'
    },
    faithful: {
      id: 'faithful', group: 'faithful', label: '保真优先',
      model: 'Swin2SR realworld x4 (fp16)', fileName: 'swin2sr-realworld-x4-fp16.onnx',
      bytes: 28281426, repo: 'git', local: true,
      tile: 160, pad: 8, align: 8, scale: 4, backend: 'transformer', in255: true,
      scene: 'Swin2SR 真实场景 4x（FP16），更忠实原图、幻觉少，锐度低于 GAN 类；速度较慢',
      note: '忠实度优先，边缘锐度较低，不会凭空造纹理；适合文档、文字、票据、需要保真的素材。'
    }
  };

  var ortReady = null;
  var envInfo = { ep: '', epLabel: '未初始化', adapter: '', threads: 1, isolated: false };
  var sessions = {};
  // 输入/输出值域：Real-ESRGAN 系导出模型吃 0..1 浮点；Swin2SR（onnx-community）吃 0..255 浮点
  // 因此按档位的 in255 标记动态切换，避免把 0..255 模型喂成 0..1 导致输出灰白/过曝
  var tileInDiv = 255;
  var tileOutDiv = 1;

  /* ------------------------------------------------------------- 基础工具 */

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('加载 ' + src + ' 失败')); };
      document.head.appendChild(s);
    });
  }

  function pickAdapterInfo(adapter) {
    if (!adapter) return '';
    var info = adapter.info || {};
    var parts = [];
    if (info.vendor) parts.push(info.vendor);
    if (info.architecture) parts.push(info.architecture);
    if (info.description) parts.push(info.description);
    if (info.device) parts.push(info.device);
    return parts.join(' ');
  }

  async function detectGpu() {
    if (!navigator.gpu) return { ok: false, adapter: '' };
    try {
      var adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return { ok: false, adapter: '' };
      return { ok: true, adapter: pickAdapterInfo(adapter) };
    } catch (e) {
      return { ok: false, adapter: '' };
    }
  }

  function ensureOrt() {
    if (ortReady) return ortReady;
    ortReady = (async function () {
      if (!window.ort) {
        await loadScript(new URL(ORT_SCRIPT, document.baseURI).href);
      }
      if (!window.ort) throw new Error('onnxruntime-web 加载失败（assets/vendor/ort/ 缺失？）');
      var base = new URL(ORT_DIR, document.baseURI).href;
      envInfo.isolated = (typeof crossOriginIsolated !== 'undefined') ? !!crossOriginIsolated : false;
      var cores = navigator.hardwareConcurrency || 1;
      // 多线程 wasm 需要页面处于 cross-origin isolation 环境，否则 ORT 无法创建线程池
      envInfo.threads = envInfo.isolated ? Math.max(1, Math.min(4, cores - 1)) : 1;
      if (FILE_MODE) {
        await applyInlineOrtAssets();
      } else {
        window.ort.env.wasm.wasmPaths = base;
      }
      window.ort.env.wasm.numThreads = envInfo.threads;
      window.ort.env.wasm.simd = true;
      return window.ort;
    })();
    return ortReady;
  }

  /* --------------------------------------------------------- IndexedDB 缓存 */

  function idbOpen() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('当前浏览器不支持 IndexedDB')); return; }
      var req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB 打开失败')); };
    });
  }

  function idbGet(key) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, 'readonly');
        var req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    }).catch(function () { return null; });
  }

  function idbPut(key, value) {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(value, key);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    }).catch(function () { return false; });
  }

  /* ------------------------------------------------------------ 模型拉取 */

  function modelFetchError(url) {
    var e;
    if (location.protocol === 'file:') {
      e = new Error('当前以 file:// 方式打开，且内联资源未能加载（通常说明 assets/vendor/ort/inline/ 或 assets/models/inline/ 缺失）。请确认这两个目录完整后刷新重试，或双击站点根目录的「启动本地服务.command」改用 http 入口。');
      e.code = 'PROTOCOL';
      return e;
    }
    e = new Error('网络不可达：连接不到模型地址（' + url + '）。请检查网络或代理后重试；轻量档为本地内置模型，不需要联网。');
    e.code = 'NETWORK';
    return e;
  }

  function httpModelError(url, status) {
    var e;
    if (status === 404) {
      e = new Error('模型文件不存在（HTTP 404）：' + url + '。请确认站点 assets/models 目录完整（轻量档 realesr-general-x4v3.onnx 约 2.3MB）。');
      e.code = 'NOT_FOUND';
    } else if (status === 403) {
      e = new Error('模型文件被拒绝访问（HTTP 403）：' + url + '。请不要用 file:// 打开，改用本地服务入口。');
      e.code = 'FORBIDDEN';
    } else {
      e = new Error('模型请求失败（HTTP ' + status + '）：' + url + '。请确认本地服务仍在运行，或稍后重试；也可先用插值放大。');
      e.code = 'HTTP';
    }
    return e;
  }

  function fetchModel(url, onProgress) {
    return fetch(url, { cache: 'force-cache' }).catch(function () {
      throw modelFetchError(url);
    }).then(function (res) {
      if (!res.ok) throw httpModelError(url, res.status);
      var total = parseInt(res.headers.get('content-length') || '0', 10) || 0;
      if (!res.body || !res.body.getReader) return res.arrayBuffer();
      var reader = res.body.getReader();
      var chunks = [];
      var received = 0;
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) {
            var buf = new Uint8Array(received);
            var off = 0;
            chunks.forEach(function (c) { buf.set(c, off); off += c.length; });
            return buf.buffer;
          }
          chunks.push(r.value);
          received += r.value.length;
          if (onProgress) onProgress(received, total);
          return pump();
        });
      }
      return pump();
    });
  }

  async function loadModelBuffer(tier, onStatus) {
    if (FILE_MODE) return loadInlineModelBuffer(tier, onStatus);
    if (tier.local) {
      onStatus({ phase: 'model', percent: 0, text: '读取本地模型 ' + tier.fileName });
      var buf = await fetchModel(new URL(MODEL_BASE + tier.fileName, document.baseURI).href, function (got, total) {
        var pct = total ? Math.min(99, got / total * 100) : 0;
        onStatus({ phase: 'model', percent: pct, text: '读取本地模型 ' + tier.fileName + ' · ' + fmtMB(got) + (total ? ' / ' + fmtMB(total) : '') });
      });
      onStatus({ phase: 'model', percent: 100, text: '本地模型已就绪 · ' + fmtMB(buf.byteLength) });
      return buf;
    }
    // 非本地模型：先查 IndexedDB，再联网下载
    var cached = await idbGet(tier.fileName);
    if (cached && cached.byteLength > 1000000) {
      onStatus({ phase: 'model', percent: 100, text: '命中 IndexedDB 缓存 · ' + fmtMB(cached.byteLength) });
      return cached;
    }
    var lastErr = null;
    for (var i = 0; i < tier.urls.length; i++) {
      try {
        onStatus({ phase: 'model', percent: 0, text: '首次使用需下载模型（约 ' + fmtMB(tier.bytes) + '）' });
        var buf2 = await fetchModel(tier.urls[i], function (got, total) {
          var pct = total ? Math.min(99, got / total * 100) : 0;
          onStatus({ phase: 'model', percent: pct, text: '下载模型 · ' + fmtMB(got) + (total ? ' / ' + fmtMB(total) : '') });
        });
        idbPut(tier.fileName, buf2);
        onStatus({ phase: 'model', percent: 100, text: '模型下载完成 · ' + fmtMB(buf2.byteLength) + '（已缓存到 IndexedDB）' });
        return buf2;
      } catch (e) {
        lastErr = e;
      }
    }
    var dlErr = new Error('模型下载失败：' + ((lastErr && lastErr.message) || '网络不可达'));
    dlErr.code = (lastErr && lastErr.code) || 'NETWORK';
    throw dlErr;
  }

  function fmtMB(n) {
    if (!n) return '0 MB';
    return (n / 1048576).toFixed(2) + ' MB';
  }

  /* ------------------------------------------------ file:// 内联资源通道 */

  function b64ToBytes(b64) {
    var bin = atob(b64);
    var len = bin.length;
    var out = new Uint8Array(len);
    for (var i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function loadInlineModelBuffer(tier, onStatus) {
    var cb = onStatus || function () {};
    var fileName = tier.fileName;
    if (fileName !== 'realesr-general-x4v3.onnx') {
      var e0 = new Error('文件直开模式下仅内置「轻量」档模型（realesr-general-x4v3）。其余档位（高质 / 人像产品 / 噪点老照片 / 插画线条 / 保真优先）请改用本地 http 服务或线上站点访问。');
      e0.code = 'INLINE_UNSUPPORTED';
      throw e0;
    }
    if (inlineModelReady[fileName]) {
      cb({ phase: 'model', percent: 100, text: '内联模型已就绪 · ' + fmtMB(inlineModelReady[fileName].byteLength) });
      return Promise.resolve(inlineModelReady[fileName].buffer);
    }
    cb({ phase: 'model', percent: 0, text: '加载内联模型（首次约 3.1MB）…' });
    var src = new URL(INLINE_MODEL_JS, document.baseURI).href;
    return loadScript(src).then(function () {
      var b64 = window.__MODEL_INLINE__ && window.__MODEL_INLINE__[fileName];
      if (!b64) throw new Error('内联模型资源缺失：' + INLINE_MODEL_JS);
      var bytes = b64ToBytes(b64);
      inlineModelReady[fileName] = bytes;
      cb({ phase: 'model', percent: 100, text: '内联模型已就绪 · ' + fmtMB(bytes.byteLength) });
      return bytes.buffer;
    });
  }

  function applyInlineOrtAssets() {
    if (inlineOrtReady) return inlineOrtReady;
    inlineOrtReady = loadScript(new URL(INLINE_ORT_JS, document.baseURI).href).then(function () {
      var pack = window.__ORT_INLINE__;
      if (!pack || !pack.wasm || !pack.mjs) throw new Error('内联 ORT 资源缺失：' + INLINE_ORT_JS);
      var wasmBytes = b64ToBytes(pack.wasm);
      var mjsBytes = b64ToBytes(pack.mjs);
      var mjsUrl = URL.createObjectURL(new Blob([mjsBytes], { type: 'text/javascript' }));
      window.ort.env.wasm.wasmBinary = wasmBytes;
      window.ort.env.wasm.wasmPaths = { mjs: mjsUrl };
      window.ort.env.wasm.numThreads = 1;
      window.ort.env.wasm.simd = true;
      envInfo.threads = 1;
      envInfo.isolated = false;
      return true;
    });
    return inlineOrtReady;
  }

  /* -------------------------------------------------------------- 会话管理 */

  async function createSession(tier, buffer, onStatus) {
    var ort = await ensureOrt();
    var gpu = await detectGpu();
    var order = (FILE_MODE || !gpu.ok) ? ['wasm'] : ['webgpu', 'wasm'];
    var lastErr = null;
    for (var i = 0; i < order.length; i++) {
      var ep = order[i];
      try {
        onStatus({ phase: 'session', percent: 0, text: '初始化推理会话（' + (ep === 'webgpu' ? 'WebGPU' : 'WASM') + '）…' });
        var t0 = performance.now();
        var sess = await ort.InferenceSession.create(new Uint8Array(buffer), {
          executionProviders: [ep],
          graphOptimizationLevel: 'all'
        });
        var ms = Math.round(performance.now() - t0);
        envInfo.ep = ep;
        envInfo.epLabel = ep === 'webgpu' ? 'WebGPU' : 'WASM';
        envInfo.adapter = gpu.adapter;
        onStatus({ phase: 'session', percent: 100, text: '会话就绪 · 后端 ' + envInfo.epLabel + ' · ' + ms + ' ms' });
        return sess;
      } catch (e) {
        lastErr = e;
      }
    }
    var sessErr = new Error('推理会话创建失败：' + ((lastErr && lastErr.message) || '未知错误') + '。建议：刷新页面重试；若持续失败，改用「插值放大（pica）」，或换用 Chrome / Edge 最新版本（需支持 WebGPU 或 WebAssembly SIMD）。');
    sessErr.code = 'SESSION';
    throw sessErr;
  }

  /**
   * 准备模型与会话（幂等，同一档位复用）
   * @param {string} tierId
   * @param {function} onStatus ({phase, percent, text})
   */
  async function prepare(tierId, onStatus) {
    var tier = TIERS[tierId] || TIERS.light;
    var cb = onStatus || function () {};
    var key = tier.id + '|' + envInfo.ep;
    if (sessions[tier.id] && sessions[tier.id].ep === (envInfo.ep || 'unknown')) {
      cb({ phase: 'ready', percent: 100, text: '模型已加载 · 后端 ' + envInfo.epLabel });
      return { session: sessions[tier.id].session, tier: tier, env: envInfo };
    }
    var buffer = await loadModelBuffer(tier, cb);
    var session = await createSession(tier, buffer, cb);
    sessions[tier.id] = { session: session, ep: envInfo.ep };
    return { session: session, tier: tier, env: envInfo };
  }

  function env() {
    return {
      ep: envInfo.ep,
      epLabel: envInfo.epLabel,
      adapter: envInfo.adapter,
      threads: envInfo.threads,
      isolated: envInfo.isolated
    };
  }

  /** 档位在当前入口是否可用：file:// 直开模式只内置轻量档 */
  function available(tierId) {
    if (!FILE_MODE) return true;
    return tierId === 'light';
  }

  function groups() { return GROUPS; }

  function tiers() { return TIERS; }

  /* ---------------------------------------------------------- 分块推理管线 */

  function makeCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  /**
   * 单块推理：输入为带镜像 padding 的 RGBA 区域
   * @returns {Promise<{data: Float32Array, w:number, h:number, scale:number}>}
   */
  async function runTile(session, srcData, sw, sh) {
    var ort = window.ort;
    var n = 3 * sw * sh;
    var input = new Float32Array(n);
    var rIdx = 0, gIdx = sw * sh, bIdx = 2 * sw * sh;
    for (var i = 0, p = 0; i < sw * sh; i++, p += 4) {
      var r = srcData[p] / tileInDiv, g = srcData[p + 1] / tileInDiv, b = srcData[p + 2] / tileInDiv;
      input[rIdx + i] = r;
      input[gIdx + i] = g;
      input[bIdx + i] = b;
    }
    var feeds = {};
    // 不同导出工具的输入/输出名不一致（input/output、pixel_values/reconstruction 等），按 session 元信息取
    var inName = (session.inputNames && session.inputNames[0]) || 'input';
    var outName = (session.outputNames && session.outputNames[0]) || 'output';
    var feeds = {};
    feeds[inName] = new ort.Tensor('float32', input, [1, 3, sh, sw]);
    var out = await session.run(feeds);
    var o = out[outName] || out[Object.keys(out)[0]];
    var dims = o.dims; // [1,3,H,W]
    return { data: o.data, w: dims[3], h: dims[2], scale: dims[3] / sw };
  }

  function mirrorCoord(v, max) {
    if (v < 0) return Math.min(max - 1, -v);
    if (v >= max) return Math.max(0, 2 * max - 2 - v);
    return v;
  }

  /**
   * AI 超分主流程
   * @param {HTMLImageElement|HTMLCanvasElement} source
   * @param {object} opts { outW, outH, keepAlpha, mime, quality }
   * @param {object} hooks { onProgress(done,total,text), shouldCancel() }
   */
  async function upscale(source, opts, hooks) {
    var h = hooks || {};
    var tier = opts.tier || TIERS.light;
    var prep = opts.prepared || await prepare(tier.id);
    var session = prep.session;
    tier = prep.tier || tier;
    // 按档位切换输入/输出值域（0..1 或 0..255）
    tileInDiv = tier.in255 ? 1 : 255;
    tileOutDiv = tier.in255 ? 255 : 1;

    var srcW = source.naturalWidth || source.width;
    var srcH = source.naturalHeight || source.height;
    if (!srcW || !srcH) throw new Error('图片解码失败');

    // 源图统一转 RGBA
    var srcCanvas = makeCanvas(srcW, srcH);
    var srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
    srcCtx.imageSmoothingEnabled = true;
    srcCtx.drawImage(source, 0, 0);
    var srcImage = srcCtx.getImageData(0, 0, srcW, srcH);

    var tileSize = tier.tile;
    var pad = tier.pad;
    var tilesX = Math.ceil(srcW / tileSize);
    var tilesY = Math.ceil(srcH / tileSize);
    var totalTiles = tilesX * tilesY;

    // 4x 中间画布（模型输出倍率由首个块实际测量校正）
    var midScale = 4;
    var midCanvas = makeCanvas(srcW * midScale, srcH * midScale);
    var midCtx = midCanvas.getContext('2d');
    var midImage = midCtx.createImageData(srcW * midScale, srcH * midScale);
    var outDims = { w: midCanvas.width, h: midCanvas.height };

    var done = 0;
    for (var ty = 0; ty < tilesY; ty++) {
      for (var tx = 0; tx < tilesX; tx++) {
        if (h.shouldCancel && h.shouldCancel()) throw new Error('已取消');
        var sx0 = tx * tileSize;
        var sy0 = ty * tileSize;
        var sx1 = Math.min(srcW, sx0 + tileSize);
        var sy1 = Math.min(srcH, sy0 + tileSize);

        // 镜像 padding 区域（避免块边界出现接缝）
        var px0 = Math.max(0, sx0 - pad);
        var py0 = Math.max(0, sy0 - pad);
        var px1 = Math.min(srcW, sx1 + pad);
        var py1 = Math.min(srcH, sy1 + pad);

        // Swin2SR 等模型要求输入宽高为 align 的整数倍：向右/向下补足，补出的像素由 mirrorCoord 镜像取得，
        // 块内坐标换算仍以 px0/py0 为原点，因此不影响拼接位置
        var alignN = tier.align || 1;
        if (alignN > 1) {
          px1 += (alignN - (px1 - px0) % alignN) % alignN;
          py1 += (alignN - (py1 - py0) % alignN) % alignN;
        }
        var pw = px1 - px0;
        var ph = py1 - py0;
        var patch = new Uint8ClampedArray(pw * ph * 4);

        for (var yy = 0; yy < ph; yy++) {
          var sy = mirrorCoord(py0 + yy, srcH);
          for (var xx = 0; xx < pw; xx++) {
            var sx = mirrorCoord(px0 + xx, srcW);
            var sIdx = (sy * srcW + sx) * 4;
            var dIdx = (yy * pw + xx) * 4;
            patch[dIdx] = srcImage.data[sIdx];
            patch[dIdx + 1] = srcImage.data[sIdx + 1];
            patch[dIdx + 2] = srcImage.data[sIdx + 2];
            patch[dIdx + 3] = srcImage.data[sIdx + 3];
          }
        }

        var res = await runTile(session, patch, pw, ph);
        var s = res.scale || 4;
        if (done === 0 && s !== midScale) {
          // 模型实际倍率与预估不同时重建中间画布
          midScale = s;
          midCanvas = makeCanvas(Math.round(srcW * midScale), Math.round(srcH * midScale));
          midCtx = midCanvas.getContext('2d');
          midImage = midCtx.createImageData(midCanvas.width, midCanvas.height);
          outDims = { w: midCanvas.width, h: midCanvas.height };
        }

        var cropX = Math.round((sx0 - px0) * s);
        var cropY = Math.round((sy0 - py0) * s);
        var copyW = Math.round((sx1 - sx0) * s);
        var copyH = Math.round((sy1 - sy0) * s);
        var dstX = Math.round(sx0 * s);
        var dstY = Math.round(sy0 * s);
        // 输出张量为 NCHW [1,3,res.h,res.w]，通道平面跨度必须是 res.h*res.w，
        // 而不能用输入块的 pw*ph（差 scale^2 倍），否则 G/B 通道取错位置导致错色、条纹与灰度化
        var plane = res.h * res.w;
        var srcPlaneW = res.w;

        for (var cy = 0; cy < copyH; cy++) {
          var srcRow = (cropY + cy) * srcPlaneW;
          var dstRowBase = (dstY + cy) * midCanvas.width;
          for (var cx = 0; cx < copyW; cx++) {
            var si = srcRow + cropX + cx;
            var di = (dstRowBase + dstX + cx) * 4;
            var rv = res.data[si] / tileOutDiv;
            var gv = res.data[plane + si] / tileOutDiv;
            var bv = res.data[2 * plane + si] / tileOutDiv;
            midImage.data[di] = rv <= 0 ? 0 : rv >= 1 ? 255 : rv * 255;
            midImage.data[di + 1] = gv <= 0 ? 0 : gv >= 1 ? 255 : gv * 255;
            midImage.data[di + 2] = bv <= 0 ? 0 : bv >= 1 ? 255 : bv * 255;
            midImage.data[di + 3] = 255;
          }
        }

        done++;
        if (h.onProgress) h.onProgress(done, totalTiles, '分块推理 ' + done + '/' + totalTiles);
        // 让出主线程，保持进度条与取消按钮可响应
        if (done % 2 === 0) await new Promise(function (r) { setTimeout(r, 0); });
      }
    }

    midCtx.putImageData(midImage, 0, 0);

    var outW = Math.max(1, Math.round(opts.outW || midCanvas.width));
    var outH = Math.max(1, Math.round(opts.outH || midCanvas.height));
    var finalCanvas = makeCanvas(outW, outH);
    var finalCtx = finalCanvas.getContext('2d');
    finalCtx.imageSmoothingEnabled = true;
    finalCtx.imageSmoothingQuality = 'high';
    finalCtx.drawImage(midCanvas, 0, 0, midCanvas.width, midCanvas.height, 0, 0, outW, outH);

    // 透明通道：按目标尺寸平滑缩放源图 alpha 后回填（模型只处理 RGB）
    if (opts.keepAlpha && (opts.mime === 'image/png' || opts.mime === 'image/webp')) {
      var alphaCanvas = makeCanvas(outW, outH);
      var alphaCtx = alphaCanvas.getContext('2d');
      alphaCtx.imageSmoothingEnabled = true;
      alphaCtx.imageSmoothingQuality = 'high';
      alphaCtx.drawImage(source, 0, 0, outW, outH);
      var alphaData = alphaCtx.getImageData(0, 0, outW, outH);
      var finalData = finalCtx.getImageData(0, 0, outW, outH);
      for (var i2 = 0; i2 < outW * outH; i2++) {
        finalData.data[i2 * 4 + 3] = alphaData.data[i2 * 4 + 3];
      }
      finalCtx.putImageData(finalData, 0, 0);
    }

    var blob = await new Promise(function (resolve, reject) {
      finalCanvas.toBlob(function (b) {
        if (b) resolve(b); else reject(new Error('图片编码失败'));
      }, opts.mime || 'image/png', opts.quality);
    });

    // 释放大画布
    midCanvas.width = 1; midCanvas.height = 1;
    srcCanvas.width = 1; srcCanvas.height = 1;

    return {
      blob: blob,
      canvas: finalCanvas,
      outW: outW,
      outH: outH,
      modelScale: midScale,
      tiles: totalTiles,
      backend: envInfo.epLabel,
      ep: envInfo.ep
    };
  }

  window.AIUpscaler = {
    tiers: tiers,
    prepare: prepare,
    upscale: upscale,
    env: env,
    detectGpu: detectGpu,
    fileMode: FILE_MODE,
    groups: groups,
    available: available
  };
})();
