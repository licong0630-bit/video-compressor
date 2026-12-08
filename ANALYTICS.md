---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: 99791623ef83ac32ce5f94fed6a6f97c_85978bdeee1d11f1961f525400f8a581
    ReservedCode1: d9b3jows9NksbCONa7g6sJgklrFrjtjqh9qm5vTKCZbDnDGZZF7qpHGLZ2NLu+rfo9oEf6g3rTM2jNVcrPPETU0DQA54zmnZzBZKfINkix4n9TfPWD3nbSFy66SOvpejLuu0X3uTRL7qKKHE5srp6ntv4Yk862IOVpmrIb+0QO3Ia0uONLOaBgjumvU=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: 99791623ef83ac32ce5f94fed6a6f97c_85978bdeee1d11f1961f525400f8a581
    ReservedCode2: d9b3jows9NksbCONa7g6sJgklrFrjtjqh9qm5vTKCZbDnDGZZF7qpHGLZ2NLu+rfo9oEf6g3rTM2jNVcrPPETU0DQA54zmnZzBZKfINkix4n9TfPWD3nbSFy66SOvpejLuu0X3uTRL7qKKHE5srp6ntv4Yk862IOVpmrIb+0QO3Ia0uONLOaBgjumvU=
---

# 使用情况埋点 · 接入与启用说明

本站所有页面已内置一套**隐私安全的元数据埋点**。默认状态下**完全静默**：不发起任何网络请求、不上报任何数据。
只有站点使用者在「统计设置」里填入统计服务 ID 并显式勾选「启用上报」后，埋点才会真正发送数据。

- 埋点脚本：`assets/analytics.js`（561 行，无第三方依赖、无 Cookie、无 SDK）
- 接入方式：29 个 HTML 页面各加一行 `<script src="assets/analytics.js?v=20261202c" defer></script>`
- 配置存储：浏览器 `localStorage`，键名 `marvis.analytics.config`

---

## 一、隐私边界

### 采集（只有元数据）

| 字段 | 说明 | 取值示例 |
| --- | --- | --- |
| `tool` | 使用的工具 | `video-compress`、`mp4-to-mp3`、`pdf-merge`、`image-to-svg` |
| `page` | 工具所属模块 | `compress` / `convert` / `tools` |
| `input_type` | 输入文件的**扩展名**（仅首个文件） | `mp4`、`png`、`pdf`、`none` |
| `input_count` | 文件数量**区间** | `1`、`2_3`、`4_10`、`11_30`、`gt_30` |
| `size_bucket` | 输入总大小**区间** | `lt_1MB`、`1_10MB`、`10_50MB`、`50_200MB`、`200MB_1GB`、`gt_1GB` |
| `out_ext` | 输出格式 | `mp4`、`jpg`、`zip` |
| `out_size_bucket` | 输出大小**区间**（成功时才有） | 同上 |
| `status` | 合并成单值的处理结果 | `success` / `fail` / `cancel` / `abandoned` |
| `error_kind` | 失败原因**归类代码** | `ffmpeg_exit`、`core_load_failed`、`bad_input`、`out_of_memory`、`unsupported`、`network`、`storage`、`empty_output`、`unknown` |
| `duration_ms` / `duration_bucket` | 处理耗时与耗时区间 | `806` / `lt_1s`、`1_5s`、`5_30s`、`30_120s`、`2_10min`、`gt_10min` |
| `path` | **当前页面文件名**（不含目录） | `mp4-to-mp3.html` |
| `page_lang`、`online` | 浏览器语言前 5 位、在线状态 | `zh-CN`、`on` |
| `sid`、`ts`、`v` | 每次加载随机生成的会话 ID、时间戳、埋点版本 | `45bfb2dae3e1e4a7` |

### 绝不采集

- 文件内容（一个字节都不读、不上传）
- 文件名（只截取扩展名，文件名其余部分在进入埋点前即被丢弃）
- 绝对路径、目录结构、`file://` 本地路径
- 系统用户名、设备指纹、IP 之外的任何标识（接收端自然会看到请求 IP，属服务端常规日志，本站不做额外收集）
- 页面完整的 `location.href` 与查询串（只取末段文件名）
- 表单内容、输入框文本、剪贴板

### 其他保护措施

- 上报使用 `credential: 'omit'`、`referrerPolicy: 'no-referrer'`，不携带 Cookie 与 Referer
- 会话 ID 随机生成、不持久化，无法跨会话串联同一用户
- 事件队列上限 200 条，超出自动丢弃最旧的
- 上报失败一律静默丢弃，不影响任何工具的正常使用

---

## 二、启用步骤（面向站点使用者）

### 方式 A：页面内配置（无需改代码）

1. 打开站点任意页面，滚动到页脚；
2. 点击页脚底部的「统计设置」按钮（该按钮旁标注「默认不发送任何数据」）；
3. 选择统计服务类型：
   - **自定义上报地址**：填你的接收端 URL，例如 `https://stats.example.com/collect`；
   - **Google Analytics 4**：填 `measurement_id`（如 `G-XXXXXXX`）与 `api_secret`；
4. 填「统计服务 ID」，勾选「启用上报」，点「保存设置」；
5. 面板底部状态变为「已启用，上报至 …」即生效，立即冲刷一次本地队列。

想回到完全静默：取消勾选「启用上报」并保存，或点「清除配置」。

面板上的「查看本地队列」可即时查看待发送条数与最近 3 条事件的概要（仅在本地展示，不发送）。

### 方式 B：代码内配置（部署时预置）

在任意页面的 `analytics.js` 之后追加一段脚本即可：

```html
<script>
  window.MarvisAnalytics && window.MarvisAnalytics.saveConfig({
    enabled: true,
    provider: 'custom',                          // 'custom' 或 'ga4'
    serviceId: 'site-abc123',                    // 统计服务 ID
    endpoint: 'https://stats.example.com/collect' // custom 模式必填
  });
</script>
```

GA4 模式：

```js
window.MarvisAnalytics.saveConfig({
  enabled: true,
  provider: 'ga4',
  serviceId: 'G-XXXXXXX',
  apiSecret: 'xxxxxxxxxxxxxxxxxxxx'
});
```

注意：`saveConfig` 只写入当前浏览器的 `localStorage`，不会同步到其他访客。
若希望**所有访客默认开启**，请把上面的配置写进站点的一次性初始化脚本（即访客首次加载时执行一次），这与「等用户填入 ID 后才上报」的产品约束保持一致——ID 由站点部署者在部署环节填入。

---

## 三、上报协议

### 自定义模式（provider = `custom`）

`POST <endpoint>`，`Content-Type: application/json`，请求体：

```json
{
  "client_id": "mbx.45bfb2dae3e1e4a7",
  "sdk": "marvis-toolbox/1.0.0",
  "events": [
    {
      "event": "tool_job",
      "v": "1.0.0",
      "sid": "45bfb2dae3e1e4a7",
      "ts": 1796194237805,
      "path": "png-to-jpg.html",
      "page_lang": "zh-CN",
      "online": "on",
      "tool": "png-to-jpg",
      "page": "convert",
      "input_type": "png",
      "input_count": "1",
      "size_bucket": "lt_1MB",
      "out_ext": "jpg",
      "status": "success",
      "error_kind": "none",
      "duration_bucket": "lt_1s",
      "duration_ms": 17,
      "out_size_bucket": "lt_1MB"
    }
  ]
}
```

- 单次最多批量 50 条；页面隐藏或关闭时优先用 `navigator.sendBeacon` 冲刷，失败回落 `fetch(keepalive)`。
- 生命周期事件统一为 `tool_job`：一次处理任务一条记录，任务开始时创建句柄、结束时落库，`status` 已合并为单值。

### GA4 模式（provider = `ga4`）

`POST https://www.google-analytics.com/mp/collect?measurement_id=<id>&api_secret=<secret>`：

```json
{
  "client_id": "mbx.45bfb2dae3e1e4a7",
  "non_personalized_ads": true,
  "events": [
    { "name": "tool_job", "params": { "tool": "png-to-jpg", "status": "success", "duration_bucket": "lt_1s" } }
  ]
}
```

---

## 四、接入点清单（已全部完成）

| 模块 | 文件 | 埋点位置 | 工具标识来源 |
| --- | --- | --- | --- |
| 视频压缩（首页） | `assets/app.js` | `startCompress()` 起手创建句柄；成功 / 取消 / 失败三个出口分别 `jobEnd` | 固定 `video-compress` |
| 格式转换（19 子页） | `assets/convert.js` | `startConvert()` 起手创建句柄；`.then` 成功、`.catch` 取消、`.catch` 失败三处 `jobEnd` | `document.body.dataset.pair` |
| 图片转 SVG（1 子页） | `assets/svg-trace.js` | `startTrace()` 起手创建句柄；`.then` 成功、`.catch` 取消、`.catch` 失败三处 `jobEnd` | `document.body.dataset.pair`（固定 `image-to-svg`） |
| 实用工具（9 子页） | `assets/tools.js` | `startRun()` 起手创建句柄；成功 / 取消 / 失败三处 `jobEnd` | `document.body.dataset.tool` |
| 全部页面 | 30 个 `*.html` | `</body>` 前一行注入 `analytics.js?v=20261202c` | — |

三处调用的写法统一为：

```js
var ctx = window.MarvisAnalytics
  ? window.MarvisAnalytics.jobStart({ tool: 'xxx', page: 'tools', files: S.files, outExt: 'pdf' })
  : null;
// …业务执行…
if (ctx) window.MarvisAnalytics.jobEnd(ctx, 'success', null, { outBytes: S.statAfter });
```

当 `analytics.js` 缺失或被拦截时，`window.MarvisAnalytics` 为 `undefined`，业务逻辑完全不受影响（所有调用点都有 `typeof` 守卫）。

---

## 五、自建接收端示例

### Node.js（Express）

```js
const express = require('express');
const app = express();
app.use(express.json({ limit: '256kb' }));
app.post('/collect', (req, res) => {
  for (const ev of req.body.events || []) {
    console.log(new Date().toISOString(), ev.tool, ev.status, ev.input_type, ev.size_bucket, ev.duration_bucket);
  }
  res.status(204).end();
});
app.listen(8787);
```

### Python（Flask）

```python
from flask import Flask, request
app = Flask(__name__)

@app.post("/collect")
def collect():
    data = request.get_json(silent=True) or {}
    for ev in data.get("events", []):
        print(ev.get("tool"), ev.get("status"), ev.get("input_type"),
              ev.get("size_bucket"), ev.get("duration_bucket"))
    return ("", 204)
```

跨域时记得允许来源：

```python
@app.after_request
def cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    return resp
```

---

## 六、验证与排查

浏览器控制台（任意页面）：

```js
MarvisAnalytics.version                       // "1.0.0"
MarvisAnalytics.isEnabled()                   // 默认 false
MarvisAnalytics.getConfig()                   // 当前配置
MarvisAnalytics.pendingCount()                // 待发送条数
MarvisAnalytics.recorded()                    // 本次会话已记录的事件（本地）
MarvisAnalytics.summary()                     // 一行摘要
```

预期行为：

- 未配置服务 ID：`isEnabled()` 返回 `false`，`recorded()` 有数据，但 Network 面板**零请求**；
- 配置后：`isEnabled()` 返回 `true`，下一次任务结束时立刻出现一条 `POST`；
- 关闭开关：回到零请求，已排队的记录保留在内存中直到页面关闭。

本次交付的自动化验证结论：

- 首页 / 格式转换页 / 工具页 / PDF 页均成功加载 `analytics.js`，无控制台报错；
- 默认状态拦截 `fetch` 与 `sendBeacon`：调用 0 次；
- 模拟 `secret-name-2024.mp4`（3MB）与 `e2e-a-secret.png` 等文件名，上报体中不含文件名字符串、不含 `/Users/` 路径；
- 真实任务：`png-to-jpg` 成功事件（`input_type=png`、`status=success`、`duration_bucket=lt_1s`）、`image-compress` 双文件成功事件（`input_count=2_3`）、首页压缩失败事件（`error_kind=bad_input`）。

---

## 七、卸载

1. 删除 29 个 HTML 中的 `<script src="assets/analytics.js?v=20261202c" defer></script>` 一行；
2. 删除 `assets/analytics.js`；
3. 可选：删除 `assets/style.css` 末尾「统计设置（隐私埋点配置面板）」样式块（211 行）；
4. 可选：注册三处调用点残留的 `trackCtx` / `trackJob` 变量是无害的（有 `&&` 守卫），可一并清理。

卸载后站点行为与接入前完全一致。
*（内容由AI生成，仅供参考）*
