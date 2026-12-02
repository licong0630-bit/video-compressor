/* =========================================================
 * 阿氓-便捷工具箱 · 隐私安全使用情况埋点（analytics.js）
 * ---------------------------------------------------------
 * 设计原则：
 *   1. 只采集「元数据」：用了哪个工具、输入文件类型（扩展名）、
 *      大小区间、处理结果（成功/失败/取消/中断）、耗时区间、
 *      以及归类后的错误原因代码。
 *   2. 绝不采集：文件内容、文件名、绝对路径、任何可识别
 *      用户或个人设备的信息。
 *   3. 默认静默：未在「统计设置」里填入统计服务 ID 时，
 *      不发起任何网络请求，事件只留在内存队列里。
 *   4. 无 Cookie、无第三方 SDK、无指纹，会话 ID 为每次加载随机生成。
 * ========================================================= */
(function () {
  'use strict';

  var VERSION = '1.0.0';
  var CFG_KEY = 'marvis.analytics.config';
  var MAX_QUEUE = 200;

  var DEFAULTS = {
    enabled: false,
    provider: 'custom', // 'custom' | 'ga4'
    serviceId: '',      // 统计服务 ID（GA4 为 measurement_id）
    apiSecret: '',      // GA4 Measurement Protocol api_secret
    endpoint: ''        // 自定义上报地址
  };

  /* ------------------ 会话与队列 ------------------ */

  var sessionId = (function () {
    try {
      var buf = new Uint8Array(8);
      (window.crypto || window.msCrypto).getRandomValues(buf);
      return Array.prototype.map.call(buf, function (n) {
        return ('0' + n.toString(16)).slice(-2);
      }).join('');
    } catch (e) {
      return String(Date.now()).slice(-8) + String(Math.random()).slice(2, 6);
    }
  })();

  var queue = [];
  var pending = [];
  var debugEvents = [];

  function now() {
    return Date.now();
  }

  /* ------------------ 配置读写 ------------------ */

  function cloneConfig(base, patch) {
    var out = {};
    for (var k in base) {
      if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = base[k];
    }
    if (patch) {
      for (var p in patch) {
        if (Object.prototype.hasOwnProperty.call(patch, p)) out[p] = patch[p];
      }
    }
    return out;
  }

  function loadConfig() {
    try {
      var raw = window.localStorage.getItem(CFG_KEY);
      if (!raw) return cloneConfig(DEFAULTS);
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return cloneConfig(DEFAULTS);
      var cfg = cloneConfig(DEFAULTS);
      if (typeof parsed.enabled === 'boolean') cfg.enabled = parsed.enabled;
      if (parsed.provider === 'ga4' || parsed.provider === 'custom') cfg.provider = parsed.provider;
      ['serviceId', 'apiSecret', 'endpoint'].forEach(function (k) {
        if (typeof parsed[k] === 'string') cfg[k] = parsed[k].trim();
      });
      return cfg;
    } catch (e) {
      return cloneConfig(DEFAULTS);
    }
  }

  function saveConfig(patch) {
    var next = cloneConfig(loadConfig(), patch);
    try {
      window.localStorage.setItem(CFG_KEY, JSON.stringify(next));
    } catch (e) {
      /* 隐私模式下可能写入失败，忽略即可 */
    }
    return next;
  }

  function clearConfig() {
    try {
      window.localStorage.removeItem(CFG_KEY);
    } catch (e) { /* ignore */ }
    queue = [];
    debugEvents = [];
    return cloneConfig(DEFAULTS);
  }

  function resolveEndpoint(cfg) {
    var id = (cfg.serviceId || '').trim();
    if (!id) return '';
    if (cfg.provider === 'ga4') {
      if (!(cfg.apiSecret || '').trim()) return '';
      return 'https://www.google-analytics.com/mp/collect?measurement_id=' +
        encodeURIComponent(id) + '&api_secret=' + encodeURIComponent((cfg.apiSecret || '').trim());
    }
    return (cfg.endpoint || '').trim();
  }

  function isEnabled() {
    var cfg = loadConfig();
    return !!(cfg.enabled && resolveEndpoint(cfg));
  }

  /* ------------------ 元数据归一化 ------------------ */

  var EXT_RE = /^[a-z0-9]{1,6}$/;

  // 只保留扩展名，绝不保留文件名或路径
  function extOf(file) {
    try {
      if (!file) return 'none';
      var name = typeof file === 'string' ? file : file.name || '';
      var dot = name.lastIndexOf('.');
      if (dot < 0 || dot === name.length - 1) return 'none';
      var ext = name.slice(dot + 1).toLowerCase();
      return EXT_RE.test(ext) ? ext : 'other';
    } catch (e) {
      return 'none';
    }
  }

  function sizeBucket(bytes) {
    var n = Number(bytes) || 0;
    var MB = 1024 * 1024;
    if (n <= 0) return '0';
    if (n < 1 * MB) return 'lt_1MB';
    if (n < 10 * MB) return '1_10MB';
    if (n < 50 * MB) return '10_50MB';
    if (n < 200 * MB) return '50_200MB';
    if (n < 1024 * MB) return '200MB_1GB';
    return 'gt_1GB';
  }

  function durationBucket(ms) {
    var s = (Number(ms) || 0) / 1000;
    if (s < 1) return 'lt_1s';
    if (s < 5) return '1_5s';
    if (s < 30) return '5_30s';
    if (s < 120) return '30_120s';
    if (s < 600) return '2_10min';
    return 'gt_10min';
  }

  function countBucket(n) {
    var c = Number(n) || 0;
    if (c <= 1) return '1';
    if (c <= 3) return '2_3';
    if (c <= 10) return '4_10';
    if (c <= 30) return '11_30';
    return 'gt_30';
  }

  // 把错误对象映射为固定的原因代码，绝不回传原始报错文本
  function errorKind(err) {
    if (!err) return 'unknown';
    if (err.name === 'CancelError' || err.cancelled) return 'cancelled';
    var msg = String((err && err.message) || err);
    if (/取消|abort/i.test(msg)) return 'cancelled';
    if (/内存|out of memory|OOM/i.test(msg)) return 'out_of_memory';
    if (/内核|CDN|加载超时|加载失败|worker/i.test(msg)) return 'core_load_failed';
    if (/返回码|编码失败|Conversion failed/i.test(msg)) return 'ffmpeg_exit';
    if (/输出文件为空|输出为空/i.test(msg)) return 'empty_output';
    if (/加密|损坏|无法解析|无法读取/i.test(msg)) return 'bad_input';
    if (/不支持/i.test(msg)) return 'unsupported';
    if (/网络|Failed to fetch|NetworkError|timeout/i.test(msg)) return 'network';
    if (/空间|quota/i.test(msg)) return 'storage';
    return 'unknown';
  }

  /* ------------------ 事件构造与入队 ------------------ */

  function baseEvent(name) {
    return {
      event: name,
      v: VERSION,
      sid: sessionId,
      ts: now(),
      path: (window.location.pathname || '').split('/').pop() || 'index.html',
      page_lang: (navigator.language || '').slice(0, 5),
      online: navigator.onLine === false ? 'off' : 'on'
    };
  }

  function enqueue(ev) {
    queue.push(ev);
    if (queue.length > MAX_QUEUE) queue = queue.slice(queue.length - MAX_QUEUE);
    debugEvents.push(ev);
    if (debugEvents.length > 50) debugEvents = debugEvents.slice(debugEvents.length - 50);
    if (isEnabled()) flush();
  }

  /**
   * 开始一次处理任务，返回上下文句柄。
   * @param {{tool:string, page:string, files?:Array, outExt?:string}} desc
   */
  function jobStart(desc) {
    var d = desc || {};
    var files = d.files || [];
    var totalBytes = 0;
    for (var i = 0; i < files.length; i++) {
      totalBytes += Number((files[i] && files[i].size) || 0);
    }
    var ctx = {
      tool: String(d.tool || 'unknown').slice(0, 40),
      page: String(d.page || '').slice(0, 16),
      inputType: extOf(files[0]),
      inputCount: files.length,
      sizeBucket: sizeBucket(totalBytes),
      outExt: String(d.outExt || '').toLowerCase().slice(0, 6),
      startedAt: now(),
      ended: false
    };
    pending.push(ctx);
    return ctx;
  }

  /**
   * 结束一次处理任务。
   * @param {object} ctx jobStart 返回的句柄
   * @param {'success'|'fail'|'cancel'|'abandoned'} status
   * @param {*} [err]
   * @param {{outBytes?:number}} [extra]
   */
  function jobEnd(ctx, status, err, extra) {
    if (!ctx || ctx.ended) return;
    ctx.ended = true;
    var idx = pending.indexOf(ctx);
    if (idx >= 0) pending.splice(idx, 1);

    var elapsed = Math.max(0, now() - ctx.startedAt);
    var ev = baseEvent('tool_job');
    ev.tool = ctx.tool;
    ev.page = ctx.page;
    ev.input_type = ctx.inputType;
    ev.input_count = countBucket(ctx.inputCount);
    ev.size_bucket = ctx.sizeBucket;
    ev.out_ext = ctx.outExt || 'none';
    ev.status = status || 'unknown';
    ev.error_kind = status === 'fail' ? errorKind(err) : 'none';
    ev.duration_bucket = durationBucket(elapsed);
    ev.duration_ms = elapsed;
    if (extra && typeof extra.outBytes === 'number') {
      ev.out_size_bucket = sizeBucket(extra.outBytes);
    }
    enqueue(ev);
  }

  /* ------------------ 上报 ------------------ */

  function buildPayload(events) {
    var cfg = loadConfig();
    var clientId = 'mbx.' + sessionId;
    if (cfg.provider === 'ga4') {
      return {
        client_id: clientId,
        non_personalized_ads: true,
        events: events.map(function (ev) {
          var params = {};
          for (var k in ev) {
            if (!Object.prototype.hasOwnProperty.call(ev, k)) continue;
            if (k === 'event') continue;
            params[k] = ev[k];
          }
          return { name: ev.event, params: params };
        })
      };
    }
    return {
      client_id: clientId,
      sdk: 'marvis-toolbox/' + VERSION,
      events: events
    };
  }

  function flush() {
    if (!queue.length) return;
    var cfg = loadConfig();
    var url = resolveEndpoint(cfg);
    if (!cfg.enabled || !url) return;

    var batch = queue.slice(0, 50);
    queue = queue.slice(batch.length);
    var body = JSON.stringify(buildPayload(batch));

    try {
      if (typeof navigator.sendBeacon === 'function') {
        var blob = new Blob([body], { type: 'application/json' });
        if (navigator.sendBeacon(url, blob)) return;
      }
    } catch (e) { /* 落到 fetch 分支 */ }

    try {
      window.fetch(url, {
        method: 'POST',
        body: body,
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        mode: 'cors'
      }).catch(function () { /* 上报失败静默丢弃，不影响功能 */ });
    } catch (e) {
      /* 静默 */
    }
  }

  // 页面即将关闭时，把进行中的任务记为 abandoned，并冲刷队列
  window.addEventListener('pagehide', function () {
    pending.slice().forEach(function (ctx) {
      jobEnd(ctx, 'abandoned');
    });
    flush();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flush();
  });

  /* ------------------ 设置面板 ------------------ */

  var PANEL_ID = 'marvisStatPanel';

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function buildPanel() {
    var cfg = loadConfig();
    var wrap = el('div', 'stat-mask hidden');
    wrap.id = PANEL_ID;

    var box = el('div', 'stat-box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', '统计设置');

    var head = el('div', 'stat-head');
    head.appendChild(el('h3', null, '统计设置'));
    var close = el('button', 'stat-x', '×');
    close.type = 'button';
    close.setAttribute('aria-label', '关闭');
    head.appendChild(close);
    box.appendChild(head);

    box.appendChild(el('p', 'stat-intro',
      '本工具默认不发送任何数据。只有在下面填入统计服务 ID 并勾选启用后，才会向该服务发送匿名的使用元数据：' +
      '所用工具、输入文件的类型（扩展名）与大小区间、处理结果与耗时区间、归类后的失败原因代码。' +
      '不上传文件本身，不采集文件名、文件内容、路径或任何可识别个人身份的信息。'));

    function field(labelText, node, hint) {
      var row = el('label', 'stat-field');
      row.appendChild(el('span', 'stat-label', labelText));
      row.appendChild(node);
      if (hint) row.appendChild(el('span', 'stat-hint', hint));
      return row;
    }

    var provider = el('select', 'stat-input');
    [['custom', '自定义上报地址（通用 JSON）'], ['ga4', 'Google Analytics 4（Measurement Protocol）']].forEach(function (pair) {
      var opt = el('option', null, pair[1]);
      opt.value = pair[0];
      if (cfg.provider === pair[0]) opt.selected = true;
      provider.appendChild(opt);
    });

    var serviceId = el('input', 'stat-input');
    serviceId.type = 'text';
    serviceId.placeholder = '例如 G-XXXXXXX 或你的统计服务 ID';
    serviceId.value = cfg.serviceId || '';

    var apiSecret = el('input', 'stat-input');
    apiSecret.type = 'password';
    apiSecret.placeholder = 'GA4 Measurement Protocol api_secret';
    apiSecret.value = cfg.apiSecret || '';

    var endpoint = el('input', 'stat-input');
    endpoint.type = 'url';
    endpoint.placeholder = 'https://example.com/collect';
    endpoint.value = cfg.endpoint || '';

    var enabled = el('input', 'stat-check');
    enabled.type = 'checkbox';
    enabled.checked = !!cfg.enabled;

    var ga4Row = field('API Secret（GA4 专用）', apiSecret, '仅在 GA4 模式下需要。');
    var epRow = field('自定义上报地址', endpoint, '接收 POST JSON 的服务地址，仅在自定义模式下需要。');

    function syncMode() {
      var ga4 = provider.value === 'ga4';
      ga4Row.classList.toggle('hidden', !ga4);
      epRow.classList.toggle('hidden', ga4);
    }
    provider.addEventListener('change', syncMode);

    box.appendChild(field('统计服务类型', provider));
    box.appendChild(field('统计服务 ID', serviceId, '留空或关闭开关时，埋点保持静默，不发送任何请求。'));
    box.appendChild(ga4Row);
    box.appendChild(epRow);

    var toggleRow = el('label', 'stat-field stat-field-inline');
    toggleRow.appendChild(el('span', 'stat-label', '启用上报'));
    toggleRow.appendChild(enabled);
    box.appendChild(toggleRow);

    var status = el('p', 'stat-status', '');
    box.appendChild(status);

    function refreshStatus() {
      var live = loadConfig();
      var url = resolveEndpoint(live);
      if (!live.enabled) {
        status.textContent = '当前状态：静默（未启用上报），事件仅保留在本地内存。';
      } else if (!url) {
        status.textContent = '当前状态：缺少统计服务 ID 或上报地址，仍保持静默。';
      } else {
        status.textContent = '当前状态：已启用，上报至 ' + (live.provider === 'ga4' ? 'Google Analytics 4' : url);
      }
      status.dataset.state = live.enabled && url ? 'on' : 'off';
    }

    var actions = el('div', 'stat-actions');
    var save = el('button', 'stat-btn stat-btn-primary', '保存设置');
    save.type = 'button';
    var wipe = el('button', 'stat-btn', '清除配置');
    wipe.type = 'button';
    var debugBtn = el('button', 'stat-btn', '查看本地队列');
    debugBtn.type = 'button';
    actions.appendChild(save);
    actions.appendChild(debugBtn);
    actions.appendChild(wipe);
    box.appendChild(actions);

    save.addEventListener('click', function () {
      var next = saveConfig({
        provider: provider.value,
        serviceId: serviceId.value.trim(),
        apiSecret: apiSecret.value.trim(),
        endpoint: endpoint.value.trim(),
        enabled: !!enabled.checked
      });
      refreshStatus();
      if (next.enabled && resolveEndpoint(next)) flush();
    });
    wipe.addEventListener('click', function () {
      clearConfig();
      provider.value = 'custom';
      serviceId.value = '';
      apiSecret.value = '';
      endpoint.value = '';
      enabled.checked = false;
      syncMode();
      refreshStatus();
    });
    debugBtn.addEventListener('click', function () {
      status.textContent = debugSummary();
    });

    close.addEventListener('click', function () {
      wrap.classList.add('hidden');
    });
    wrap.addEventListener('click', function (event) {
      if (event.target === wrap) wrap.classList.add('hidden');
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !wrap.classList.contains('hidden')) wrap.classList.add('hidden');
    });

    wrap.appendChild(box);
    document.body.appendChild(wrap);

    return {
      open: function () {
        refreshStatus();
        syncMode();
        wrap.classList.remove('hidden');
      }
    };
  }

  function debugSummary() {
    var cfg = loadConfig();
    var tail = debugEvents.slice(-3).map(function (ev) {
      return ev.tool + ' / ' + ev.status + ' / ' + ev.input_type + ' / ' + ev.size_bucket;
    });
    return '本地队列：待发送 ' + queue.length + ' 条，本次已记录 ' + debugEvents.length + ' 条。' +
      (tail.length ? ' 最近：' + tail.join('；') : '') +
      '（配置：' + (cfg.provider === 'ga4' ? 'GA4' : '自定义') + '，启用=' + (cfg.enabled ? '是' : '否') + '）';
  }

  function mountSettingsEntry() {
    var footer = document.querySelector('.site-footer');
    var host = footer || document.body;
    var holder = el('div', 'stat-entry');
    var btn = el('button', 'stat-link', '统计设置');
    btn.type = 'button';
    btn.id = 'marvisStatBtn';
    holder.appendChild(btn);
    holder.appendChild(el('span', 'stat-entry-tip', '默认不发送任何数据'));
    host.appendChild(holder);

    var panel = buildPanel();
    btn.addEventListener('click', function () {
      panel.open();
    });
    if ((window.location.hash || '').toLowerCase() === '#analytics') panel.open();
  }

  /* ------------------ 对外接口 ------------------ */

  window.MarvisAnalytics = {
    version: VERSION,
    isEnabled: isEnabled,
    jobStart: jobStart,
    jobEnd: jobEnd,
    flush: flush,
    getConfig: loadConfig,
    saveConfig: saveConfig,
    clearConfig: clearConfig,
    pendingCount: function () { return queue.length; },
    recorded: function () { return debugEvents.slice(); },
    summary: debugSummary,
    errorKind: errorKind,
    buckets: {
      size: sizeBucket,
      duration: durationBucket,
      count: countBucket,
      ext: extOf
    }
  };

  function init() {
    try {
      mountSettingsEntry();
    } catch (e) {
      /* 设置入口注入失败不影响主功能 */
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
