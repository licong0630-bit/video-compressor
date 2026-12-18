---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: 99791623ef83ac32ce5f94fed6a6f97c_e1f6cb71ec5d11f1961f525400f8a581
    ReservedCode1: 0gdKEEQVLbdGTPU6rI1jXUd/q7Y9uDavR26SH7+xlALlH7D6D1zdm15zkhe3dELANr9Qi/TZiYyc4VFGD0fai2Pw3MnR/TITzSqLET9J1HHOeDtMhX3WrrRE7xgoaMDbVYul6bQpo93i513nv3eXJiR55cQSf3gBYGVo9nXrUxzRFONRguAFhqGeE48=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: 99791623ef83ac32ce5f94fed6a6f97c_e1f6cb71ec5d11f1961f525400f8a581
    ReservedCode2: 0gdKEEQVLbdGTPU6rI1jXUd/q7Y9uDavR26SH7+xlALlH7D6D1zdm15zkhe3dELANr9Qi/TZiYyc4VFGD0fai2Pw3MnR/TITzSqLET9J1HHOeDtMhX3WrrRE7xgoaMDbVYul6bQpo93i513nv3eXJiR55cQSf3gBYGVo9nXrUxzRFONRguAFhqGeE48=
---



# 阿氓-便捷工具箱（在线视频压缩 + 格式转换 + 实用工具 · 纯前端 · 免费 · 无广告）

阿氓-便捷工具箱是一个完全跑在浏览器里的视频压缩、文件格式转换与实用处理工具集。页面打开即用，文件**不会上传到任何服务器**，所有计算全部在本机浏览器完成。首页用「视频压缩 / 格式转换 / 实用工具」三个视图切换，顶部标签栏另有「文件压缩」「图片放大」「英文大小写转换」三个直达入口：格式转换提供 19 个独立入口，实用工具提供 11 个独立子页（首页列出其中 9 张卡片，图片转 SVG 的卡片在格式转换板块，英文大小写转换由标签栏直达入口进入），图片放大（AI 超分）为 1 个独立子页，卡片列在格式转换的图片分组，标签栏亦有直达入口。

其中「图片放大」是唯一需要模型算力的页面：内置 6 档 AI 超分模型（Real-ESRGAN / Swin2SR / 4x-UltraSharp），优先走 WebGPU、自动回退 WASM，另有 pica 插值放大作为零依赖轻量方案。模型体积按「≤33 MiB 随仓库发布 / >33 MiB 运行时下载并缓存」分层管理。

- 纯静态站点：只有 HTML + CSS + JS，无后端、无数据库、无构建步骤
- 压缩/音视频转换引擎：`@ffmpeg/ffmpeg` 0.12.x + `@ffmpeg/core` 0.12.x（**单线程版**，非 `core-mt`）
- 图片转换：浏览器原生 Canvas；PDF 读取：`pdfjs-dist` 4.6.x；多图合成 PDF：`jsPDF` 2.5.x
- 实用工具：PDF 编辑 `pdf-lib` 1.17.x、HEIC 解码 `heic2any` 0.0.4、ZIP 打包 `jszip` 3.10.x（均走 CDN，见「依赖清单」）
- 不依赖 `SharedArrayBuffer`，**不需要**服务器配置 `COOP` / `COEP` 响应头
- 无广告、无登录、无文件大小收费门槛，可直接托管到 GitHub Pages

---

## 功能

首页顶部有三个标签：**视频压缩**（默认）、**格式转换**与**实用工具**，标签栏末位另有一个直达链接「**英文大小写转换**」（`text-case.html`）。压缩能力与最初完全一致；转换与工具是并列新增的独立板块，三者互不影响。

| 功能 | 说明 |
| --- | --- |
| 功能切换 | 顶部「视频压缩 / 格式转换 / 实用工具」标签切换，后两个板块也可用 `index.html#convert`、`index.html#tools` 直达；标签栏末位「英文大小写转换」为直达 `text-case.html` 的链接入口 |
| 选择文件 | 支持拖拽到虚线区域，或点击选择本地视频 |
| 输入格式 | MP4 / MOV / MKV / AVI / WebM（以及 M4V、FLV、WMV、TS、MPG、3GP 等） |
| 目标体积模式 | 指定希望得到的文件大小（MB），自动反推视频码率 |
| 画质档位模式 | 高（CRF 20）/ 中（CRF 25，1080p 上限）/ 低（CRF 30，720p 上限） |
| 真实进度 | 显示加载内核、读取、解析、编码各阶段的百分比 |
| 结果对比 | 展示压缩前后体积与节省比例，一键下载 `<原名>-compressed.mp4` |
| 输出格式 | 统一输出 H.264 + AAC 的 MP4，兼容性最好 |
| 隐私 | 全程本地处理，无任何网络上传（只在首次加载时从 CDN 下载压缩内核） |

---

## 格式转换（19 个独立子页）

每个格式对一个入口卡片，点击进入**独立可访问的 HTML 子页**（文件名即「源格式-to-目标格式」，便于收录与分享），子页共用同一套 `assets/style.css` + `assets/convert.js`。每个子页都包含：拖拽上传区、输出格式确认、参数选择、开始转换 / 取消、真实进度、结果下载、体积对比。

| 分类 | 格式对 | 子页 | 引擎 |
| --- | --- | --- | --- |
| 视频 | MP4 → MP3（抽音轨） | `mp4-to-mp3.html` | ffmpeg.wasm |
| 视频 | MP4 → WAV | `mp4-to-wav.html` | ffmpeg.wasm |
| 视频 | MP4 → AAC（.m4a） | `mp4-to-aac.html` | ffmpeg.wasm |
| 视频 | MKV → MP4 | `mkv-to-mp4.html` | ffmpeg.wasm |
| 视频 | AVI → MP4 | `avi-to-mp4.html` | ffmpeg.wasm |
| 视频 | MOV → MP4 | `mov-to-mp4.html` | ffmpeg.wasm |
| GIF | 视频 → GIF | `video-to-gif.html` | ffmpeg.wasm（palettegen + paletteuse 两遍法） |
| 音频 | MP3 → WAV | `mp3-to-wav.html` | ffmpeg.wasm |
| 音频 | WAV → MP3 | `wav-to-mp3.html` | ffmpeg.wasm |
| 音频 | FLAC → MP3 | `flac-to-mp3.html` | ffmpeg.wasm |
| 音频 | MP3 → FLAC | `mp3-to-flac.html` | ffmpeg.wasm |
| 图片 | PNG → JPG | `png-to-jpg.html` | Canvas |
| 图片 | JPG → PNG | `jpg-to-png.html` | Canvas |
| 图片 | JPG → WEBP | `jpg-to-webp.html` | Canvas |
| 图片 | PNG → WEBP | `png-to-webp.html` | Canvas |
| 图片 | 多图 → PDF | `images-to-pdf.html` | jsPDF |
| PDF | PDF → PNG | `pdf-to-png.html` | pdf.js 逐页渲染 |
| PDF | PDF → JPG | `pdf-to-jpg.html` | pdf.js 逐页渲染 |
| PDF | PDF → TXT | `pdf-to-txt.html` | pdf.js 文字层 |

### 交互与安全细节

- **类型限制**：每个子页的 `accept` 只放本格式对需要的类型，选错文件会直接给出明确提示（例如在 MP4→MP3 页选 PNG，会提示「本页只处理 MP4 / M4V 文件」），并且不会残留上一次的文件状态；
- **输出格式确认**：上传后先展示「源格式 → 输出格式」确认条，再选参数（音质、帧率、宽度、图片质量、PDF 页面范围等），避免选错方向；
- **可取消**：转换过程中「取消」会立即终止 ffmpeg 实例或中断 Canvas/pdf.js 任务，取消后进度条收起、按钮复位、显示「已取消」，**不会弹失败提示**，可直接换文件重来；
- **大文件提醒**：文件超过 120 MB 或视频时长超过 15 分钟时，先给出内存风险提示（浏览器需把文件读进内存，峰值约为文件体积的 2 倍），首次点击只弹提示，再点一次「仍然开始转换」才执行，避免低配设备直接崩溃；
- **多产物**：PDF 转图片、批量输出时不打包 zip，而是逐页列出下载链接，并提供「全部下载」。

### 未提供的功能与原因

**PDF 转 Word（.docx）暂未提供**：纯前端要生成结构正确的 Word 必须重新排版，浏览器侧没有可靠的 PDF 版式还原方案，表格、分栏、字体映射极易错乱，产出物无法保证可编辑可用。为保证每个入口都是真实可用的功能，站点**不做占位入口**，并在首页 PDF 分组与三个 PDF 子页顶部写明了原因；需要可编辑文字时请先用「PDF 转 TXT」提取文字层。

其他已知限制：加密 PDF 无法解析；扫描件（图片型 PDF）没有文字层，PDF→TXT 结果为空（本站不做 OCR）；音视频转换受 `@ffmpeg/core` 解码器范围限制，个别编码（如部分 HEVC、AV1）可能读取失败。

---

## 实用工具（11 个独立子页，首页 9 张卡片）

首页第三个标签「**实用工具**」（也可用 `index.html#tools` 直达）列出 **9 张工具卡片**（视频裁剪 / 提取封面 / 变速与静音 / 视频合并 / HEIC 转 JPG / 图片批量压缩 / PDF 合并 / PDF 拆分 / PDF 旋转），每个工具一张卡片（名称 + 一句话说明 + 支持格式），点击进入独立子页。另外 2 个工具（图片转 SVG、英文大小写转换）不在此标签内重复列卡：图片转 SVG 的卡片位于「格式转换」的图片组，英文大小写转换由标签栏末位的直达链接进入，避免同一功能出现两次入口。子页与格式转换共用同一套 `assets/style.css` 和相同交互骨架，逻辑集中在 `assets/tools.js`，顶部保留面包屑（首页 / 实用工具 / 当前工具）与返回首页入口。

| 分类 | 工具 | 子页 | 能力 / 输出 | 引擎 |
| --- | --- | --- | --- | --- |
| 视频 | 视频裁剪 | `video-trim.html` | 时间轴双手柄拖动 + 精确时间输入框双入口（时间轴刻度按视频真实时长自动生成）；输出 MP4；可选「保留原编码」（快、无损，但起点会对齐到关键帧）或「重新编码」（精确到设定时间） | ffmpeg.wasm |
| 视频 | 提取封面 / 视频转图片 | `video-to-image.html` | 抓指定时间点的单帧导出 JPG 或 PNG；也可按 0.5/1/2/5/10 秒间隔批量抽帧并打包 ZIP | ffmpeg.wasm + Canvas |
| 视频 | 变速与静音 | `video-speed.html` | 0.5x / 0.75x / 1.5x / 2x 快捷档 + 0.25–4x 自定义倍速（`atempo` 链式拼接，>2x 分段处理，保持音调不变）；可「移除音轨」或「仅保留音频」；输出 MP4 或对应音频 | ffmpeg.wasm |
| 视频 | 视频合并 | `video-merge.html` | 一次上传多个视频，列表可拖动排序、可单个删除或上下移动，按顺序拼接为一个 MP4；源编码/分辨率不一致时自动转为重编码并提示 | ffmpeg.wasm |
| 图片 | HEIC 转 JPG | `heic-to-jpg.html` | 批量上传 iPhone 的 `.heic/.heif` → JPG，质量可调（默认 0.88），多文件打包 ZIP 下载 | heic2any |
| 图片 | 图片批量压缩 | `image-compress.html` | 批量 JPG/PNG/WebP，质量滑杆（复用压缩页滑杆视觉）+ 可选最长边限制（320–4000 px），逐张显示压缩前后体积，打包 ZIP | Canvas |
| PDF | PDF 合并 | `pdf-merge.html` | 多文件上传、拖动排序、单个删除，按顺序合并为一个 PDF | pdf-lib |
| PDF | PDF 拆分 | `pdf-split.html` | 按页范围拆分（支持 `1-3,5,8-10` 写法），也可选「每页拆成独立文件」；多文件打包 ZIP | pdf-lib |
| PDF | PDF 旋转 | `pdf-rotate.html` | 整份或指定页旋转 90/180/270 度，写页面旋转标记而非重新渲染 | pdf-lib |
| 图片 | 图片转 SVG | `image-to-svg.html` | 位图按原图 1:1 逐像素描摹（最长边超过 3000px 才等比缩小），可调细节等级、配色数、透明背景、去背景；输出 SVG，支持 PNG / JPG / WebP / GIF / BMP | 自研 `assets/svg-trace.js` |
| 文本 | 英文大小写转换 | `text-case.html` | 全大写、全小写、首字母大写、首字母小写、句子首字母大写、标题大小写；空格 / 下划线 / 驼峰 / 中横线 / 小数点 / 换行互转与清除符号、清除空格、清除换行，共 21 项；另有自动复制、新文本框显示结果、原样输出词库三个开关。**首页实用工具标签内不再列卡**（曾与标签栏直达入口重复），仅从顶部「英文大小写转换」标签进入 | 纯 JS `assets/text-case.js` |

### 工具子页命名规则

- **格式转换子页**：`<源格式>-to-<目标格式>.html`（如 `mp4-to-mp3.html`），由 `assets/convert.js` 的 `PAIRS` 注册表统一描述；
- **实用工具子页**：`<对象>-<动作>.html`，全小写、短横线连接、不带版本号与参数（如 `video-trim.html`、`image-compress.html`、`pdf-rotate.html`），由 `assets/tools.js` 的注册表统一描述（`image-to-svg.html` 与 `text-case.html` 不在此注册表内，分别由 `assets/svg-trace.js`、`assets/text-case.js` 独立驱动）；
- 两类子页的 slug 必须与 `body[data-pair]` / `body[data-tool]` 属性一致——页面靠该属性判断自身要做什么，因此新增一个工具只需在注册表加一项 + 生成同名 HTML，无需复制粘贴逻辑；
- 所有子页均放在站点根目录（与 `index.html` 同级），保证 GitHub Pages 下可用相对路径 `./<slug>.html` 直达分享。

### 工具侧交互细节

- **统一控件**：拖拽上传区、`accept` 类型校验（选错立即给出明确提示并清空状态）、阶段文案 + 百分比进度、取消按钮、结果列表（逐个下载 + 打包下载）、处理前后体积与变化比例；
- **取消即静默**：取消会终止 ffmpeg 实例或在循环内检查取消标记后抛出 `CancelError`，界面复位为「已取消」，**不弹失败提示、不残留半个产物**，可直接换文件重来；
- **批量串行**：批量任务（抽帧、HEIC、图片压缩、拆分）一律串行处理并显示「第 N / 共 M 个」，进度条按已完成数量推进，避免并发把内存打爆；
- **内存风险提示**：文件超过 120 MB 或视频超过 15 分钟时先提示内存风险，再点一次才真正开始；
- **元信息先行**：视频类统一先用 FFmpeg 读出时长与分辨率，裁剪页的时间轴刻度、抽帧数量、变速后的预计时长都由此推导。

### 依赖清单（CDN，全部按顺序自动降级）

所有第三方库都在运行时按「**npmmirror → cdn.jsdelivr → fastly.jsdelivr → unpkg**」的顺序加载，前一个失败/超时自动换下一个，站点不打包任何 vendor 文件。

| 库 | 版本 | 用途 | 用到的工具/页面 | 引入方式 |
| --- | --- | --- | --- | --- |
| `@ffmpeg/ffmpeg` | 0.12.10 | FFmpeg 主模块 | 压缩 + 全部音视频转换/工具 | 动态 `import()`（ESM） |
| `@ffmpeg/core` | 0.12.6 | 单线程内核（约 30.6 MB wasm） | 同上 | `fetch` → Blob URL → `load()` |
| `pdf-lib` | 1.17.1 | PDF 合并 / 拆分 / 旋转 | `pdf-merge` / `pdf-split` / `pdf-rotate` | `<script>` 动态注入 UMD（`pdf-lib.min.js`） |
| `jszip` | 3.10.1 | ZIP 打包 | 抽帧批量、HEIC 批量、图片批量压缩、PDF 拆分 | 动态注入 `jszip.min.js` |
| `heic2any` | 0.0.4 | HEIC/HEIF 解码 | `heic-to-jpg` | 动态注入 `heic2any.min.js` |
| `pdfjs-dist` | 4.6.82 | PDF 渲染 / 文字层 | `pdf-to-png` / `pdf-to-jpg` / `pdf-to-txt` | 动态 `import()`（ESM） |
| `jspdf` | 2.5.1 | 多图合成 PDF | `images-to-pdf` | 动态注入 UMD |
| `onnxruntime-web` | 1.20.1 | AI 超分推理（WebGPU 优先、回退 WASM） | `image-upscale` | 自有托管 `assets/vendor/ort`；file:// 直开用内联版 `assets/vendor/ort/inline/ort-inline.js` |
| `pica` | — | 插值放大（Lanczos3 重采样） | `image-upscale` | 自有托管 `assets/vendor/pica.min.js` |

> 说明：`pdf-lib` / `jszip` / `heic2any` 都是纯 JS，不需要 Web Worker，也不需要 COOP/COEP；HEIC 解码在浏览器内完成，图片同样不上传。离线场景下这三个库若未缓存会加载失败并给出明确报错。`onnxruntime-web` 与 `pica` 不走公共 CDN，而是随仓库自托管，保证国内网络与离线场景可用。

---

## 图片放大（AI 超分，`image-upscale.html`）

站点里唯一的「模型算力型」页面：图片不上传，推理在本机完成。两种引擎可切换——

- **AI 超分**：`onnxruntime-web` 1.20.1 + ONNX 模型本地推理，按块（tile）推理后拼接，优先 WebGPU（Metal 后端），不支持时自动回退 WASM；用于重建细节纹理；
- **插值放大**：`pica` 的 Lanczos3 重采样，纯几何插值，不需要模型文件，秒级完成，不会生成原本不存在的细节。

通用能力：放大到 **2x / 3x / 4x**（默认 3x）或任意目标尺寸；输出 PNG / JPEG / WEBP；支持 JPG / PNG / WEBP / BMP，最多 30 张、单张建议 ≤30 MB；带原图与结果对比、逐张耗时与尺寸变化、单张下载与批量 ZIP 打包。

### 六档模型库（5 个分组）

| 分组 | 档位 | 模型 | 体积 | 获取方式 | 适用场景 |
| --- | --- | --- | --- | --- | --- |
| 照片（通用） | 轻量通用 | `realesr-general-x4v3` | 2.3 MiB | 随仓库发布 | 风景 / 日常照片，速度最快，file:// 直开唯一可用档 |
| 噪点 / 老照片 | 噪点老照片 | `realesr-general-wdn-x4v3` | 4.6 MiB | 随仓库发布 | 高 ISO 噪点、扫描件、老照片去噪 |
| 插画线条 | 插画线条 | `RealESRGAN_x4plus_anime_6B` | 8.6 MiB | 随仓库发布 | 二次元插画、线稿、纯色块 |
| 人像 / 产品 | 人像产品 | `4x-UltraSharpV2-Lite` | 28.4 MiB | 随仓库发布 | 人脸与商品主体，锐度与边缘更强 |
| 保真优先 | 保真优先 | `Swin2SR realworld x4 fp16` | 27.0 MiB | 随仓库发布 | 老文档、文字、票据，尽量少虚构纹理（速度最慢） |
| 照片（通用） | 高质照片 | `RealESRGAN_x4plus` | 32.2 MiB | 不入库，运行时下载并缓存 | 追求最高画质，首次使用需联网 |

清单与策略登记在 `assets/models/models-manifest.json`（含每档 id、体积、来源 URL、是否随仓库发布、是否支持 file:// 直开），各档实测与取舍记录在 `docs/MODELS.md`。

### 模型体积分层规则

GitHub 对单文件有硬限制，因此模型按体积分三档处理，规则写进 manifest 的 `policy`：

| 分层 | 规则 | 处理方式 |
| --- | --- | --- |
| small | ≤ 33 MiB | 直接提交到 `assets/models/`，随仓库与站点发布 |
| large | > 33 MiB 且 ≤ 100 MiB | 不入库；运行时按 `urls` 顺序下载（HuggingFace 直链 → hf-mirror 镜像），成功后缓存进 IndexedDB（库名 `ai-upscale-models`），仓库只保留清单 |
| forbidden | > 100 MiB | 禁止提交，只能走外部对象存储或 GitHub Releases |

当前 6 档中 5 档入库、1 档（32.2 MiB 高质档）走运行时下载，仓库内没有任何超过 50 MiB 的文件，未使用 Git LFS。

### file:// 直开与 http 双入口

浏览器在 `file://` 协议下禁止 `fetch` 本地文件，因此模型与 ORT 运行时要改成内联脚本才能双击打开：

- 内联产物：`assets/models/inline/model-realesr-general-x4v3.js`（3.1 MB，挂载 `window.__MODEL_INLINE__`）与 `assets/vendor/ort/inline/ort-inline.js`（15.0 MB，内含 11.2 MB wasm，`import.meta.url` 已重写为 `file:///inline-ort/`）；重新生成用 `python3 tools/build-inline.py`（见 `docs/MODELS.md` 第 4 节）；
- **直开模式只允许「轻量通用」档**，其余档在 UI 上明确禁用并给出原因（缺内联模型）；
- 需要完整档位或 GPU 加速时，双击根目录 `启动本地服务.command`：自动挑空闲端口起 `python3 -m http.server`，并打开 `http://127.0.0.1:<端口>/image-upscale.html`。

### 线上实测（GitHub Pages）

- 页面渲染正常，引擎默认选中「AI 超分」，5 个分组 6 个档位均正确显示体积与「本地内置 / 首次需联网下载」标识；
- 首屏 14 个网络请求全部 200，无 CORS 失败、无 JS 异常；
- 轻量通用档真实推理：3024×1964 → 9072×5892（3x），输出 23.6 MB，分 247 块，耗时 64.64 s，后端 WebGPU；
- 保真优先档（Swin2SR）单张 642×963 约 2 分钟，属该档正常算力开销；
- HuggingFace 直链跨源已确认放行（CDN 返回 `access-control-allow-origin: *`），国内网络失败时自动切 hf-mirror。

### 实现要点与已知限制

- **通道步长必须按输出尺寸算**：分块结果写回时 `plane` 应为输出块的 `h × w`，曾误用输入尺寸导致 4x 时相差 16 倍，表现为灰度化、水平条纹、块错位与彩色噪点；
- **输入值域按档切换**：Swin2SR 吃 0..255，Real-ESRGAN / UltraSharp 吃 0..1，用 `in255` 标记区分，否则整图灰白；
- 分块 padding 提高到 16 px（`x4plus` 档 12 px），减少接缝；
- 插值放大不创造细节，倍率越高越容易发软、边缘轻微振铃，追求观感请用 AI 超分；
- 选择图片前，参数面板保持隐藏（只显示拖拽上传区），这是页面原有交互，不是部署缺陷。

---

## 目录结构

```
video-compressor/
├── index.html          # 首页：压缩 + 转换 19 张卡片 + 实用工具 9 张卡片（三个标签 + 顶部直达链接）
├── mp4-to-mp3.html     # 各格式转换子页（共 19 个）
├── ...                 # mkv-to-mp4 / wav-to-mp3 / png-to-jpg / pdf-to-txt ...
├── video-trim.html     # 实用工具子页（共 11 个）
├── ...                 # video-to-image / video-speed / video-merge / heic-to-jpg
│                       # image-compress / pdf-merge / pdf-split / pdf-rotate
│                       # image-to-svg / text-case
├── image-upscale.html  # 图片放大 / AI 超分（单独子页，卡片在格式转换图片组）
├── assets/
│   ├── style.css       # 样式（压缩 + 转换 + 工具共用）
│   ├── app.js          # 压缩交互 + FFmpeg 压缩逻辑
│   ├── convert.js      # 格式转换逻辑（ffmpeg / Canvas / pdf.js / jsPDF）
│   ├── tools.js        # 实用工具逻辑（9 个工具注册表 + 子页渲染）
│   ├── svg-trace.js    # 图片转 SVG 位图描摹（image-to-svg.html 专用）
│   ├── text-case.js    # 英文大小写与命名格式转换（text-case.html 专用）
│   ├── ai-upscale.js   # AI 超分逻辑（六档模型、分块推理、双引擎切换）
│   ├── models/
│   │   ├── models-manifest.json   # 六档模型清单 + 体积分层策略
│   │   ├── *.onnx                 # 随仓库发布的 5 档模型（≤33 MiB）
│   │   └── inline/                # file:// 直开用的内联模型（生成物，已 gitignore）
│   └── vendor/
│       ├── pica.min.js            # 插值放大
│       ├── ort/                   # onnxruntime-web 运行时（含 inline/ 内联产物）
│       └── imagetracer_v1.2.6.min.js
├── docs/
│   ├── MODELS.md       # 模型来源、实测数据、内联生成方式
├── tools/
│   └── build-inline.py # 生成 file:// 直开所需内联资源
├── 启动本地服务.command # 一键起本地 http 服务并打开图片放大页
├── vendor/
│   └── ffmpeg-core/    #（可选）自托管压缩内核，见下文"离线 / 自托管内核"
├── .nojekyll           # 让 GitHub Pages 跳过 Jekyll 处理
└── README.md
```

所有资源均使用**相对路径**引用（`./assets/style.css`、`./assets/app.js`），因此可以放在任意子目录下访问。

---

## 本地启动

浏览器出于安全限制，`file://` 直接双击打开时 ES Module 与 WebAssembly 可能无法正常工作，请用一个本地静态服务器打开。

任选一种方式（在 `video-compressor` 目录下执行）：

```bash
# 方式一：Python 3（macOS / Linux 自带）
python3 -m http.server 8000

# 方式二：Node.js
npx serve .

# 方式三：PHP
php -S localhost:8000
```

然后浏览器访问：<http://localhost:8000>

> 不需要额外配置任何响应头（不需要 COOP/COEP）。

### 直接双击打开（file://）会怎样

页面本身**可以正常打开和使用**：脚本用普通 `<script defer>` 引入（而非 `type="module"`），因此 `file://` 下不会被浏览器拦掉，页面顶部会出现一条可关闭的提示横幅，界面按钮、模式切换、拖拽区都正常响应。

但**压缩功能无法在 `file://` 下运行**，这是浏览器限制而非站点缺陷：

- FFmpeg 内核必须运行在 Web Worker 中，而 `file://` 页面的 origin 为 `null`，Chrome 等浏览器会拒绝加载跨域的模块 Worker（控制台报 `Refused to cross-origin redirects of the top-level worker script`）；
- WebAssembly 在 `file://` 下的加载行为在各浏览器也不一致。

站点已做针对性处理：`file://` 下点击「开始压缩」会**立即**（实测 0.5 秒）给出明确提示——说明是浏览器限制了 Worker，并给出 `python3 -m http.server 8000` + `http://127.0.0.1:8000` 的解决步骤，不会静默卡在「正在启动压缩内核」。同时会在下载 31 MB 内核**之前**就完成这项探测，不浪费流量。

结论：想看完整效果（真能压缩出文件）请用本地服务器或部署到 GitHub Pages 后访问；只想确认页面能打开、按钮能点，直接双击 `index.html` 也可以。

**例外**：`image-upscale.html`（图片放大）在 `file://` 下可以真正跑出结果——模型与 ORT 运行时已内联成普通脚本，双击即可用「轻量通用」档做 AI 超分，或用 pica 插值放大；其余五档因缺内联模型而禁用，页面对此有明确提示与改用本地服务的引导。

### 使用步骤

1. 拖入或点击选择一个视频文件；
2. 选择压缩方式：
   - **按目标体积**：拖动滑杆选择体积（最小 1 MB，上限取原文件大小向上取整的 MB 数，原文件小于 10 MB 时上限按 10 MB 计，步长 1 MB），也可点选 5 / 10 / 20 / 50 / 100 MB 快捷按钮；滑杆支持鼠标拖动、键盘左右方向键与移动端触摸，右侧实时显示当前值并同步体积提示；
   - **按画质档位**：选高 / 中 / 低；
3. 点「开始压缩」，等待进度条走完（首次使用需先下载约 31 MB 的压缩内核，耗时取决于网速）；
4. 完成后点「下载」保存结果，点「再压一个」处理下一个文件。结果区会额外给出「下次建议大小」（按本次输出体积 × 0.85 取整到 MB，最小 1 MB），点「应用建议」会自动切回目标体积模式并把滑杆移到该值，方便直接再压一次。

格式转换的使用步骤：

1. 首页点顶部「格式转换」标签（或直接访问 `index.html#convert`），按分类找到目标格式对；
2. 点卡片进入对应子页，拖入或点击选择文件（只接受本页声明的类型）；
3. 确认「源格式 → 输出格式」，按需调整参数（音质、GIF 帧率与宽度、图片质量、PDF 页面范围与每页图片数等）；
4. 点「开始转换」，视频/音频首次需下载约 31 MB 内核，图片与 PDF 不需要；
5. 完成后逐项下载结果，页面同时给出转换前后体积与变化比例。

实用工具的使用步骤：

1. 首页点顶部「实用工具」标签（或直接访问 `index.html#tools`），按分类找到目标工具并点卡片进入子页；
2. 拖入或点击选择文件（视频类支持 MP4/MOV/MKV/AVI/WebM，图片类按页面声明，PDF 类只收 `.pdf`）；
3. 按需设置参数：裁剪起止时间（拖手柄或直接输入 `12.5` / `01:12.5`）、抽帧时间点或间隔、倍速与音轨策略、HEIC/JPG 质量、最长边限制、页范围与旋转角度；
4. 点开始；视频类首次需下载约 31 MB 内核，图片/PDF 类不依赖内核；
5. 完成后逐个下载或点「打包下载 ZIP」，页面同时给出处理前后体积与变化比例。

---

## 部署到 GitHub Pages

### 前置条件

- GitHub 账号；
- 仓库可见性为 **Public**（免费账号的 Pages 仅支持公开仓库；私有仓库需 GitHub Pro/Team）。

### 步骤

1. 新建仓库，例如 `video-compressor`，不要勾选自动生成 README。

2. 在本地把本目录的文件推上去（在 `video-compressor` 目录内执行）：

   ```bash
   git init
   git add index.html *.html assets README.md .nojekyll
   # 如有自托管内核，把 vendor 也加进来：git add vendor
   git commit -m "feat: 纯前端在线视频压缩工具"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/video-compressor.git
   git push -u origin main
   ```

3. 打开仓库 → **Settings** → 左侧 **Pages**。

4. **Build and deployment** → Source 选 **Deploy from a branch**；
   Branch 选 **`main`**，目录选 **`/ (root)`**，点 **Save**。

5. 等待 1–2 分钟，页面顶部会出现访问地址，形如：

   ```
   https://<你的用户名>.github.io/video-compressor/
   ```

   之后每次 `git push` 到 `main` 都会自动重新发布。

### 目录型仓库（/docs 方式）

若不想把站点放在仓库根目录，可把整个 `video-compressor` 目录内容放到仓库的 `docs/` 下，然后在 Pages 设置里把目录改为 **`/docs`**，访问地址不变。

### 部署注意事项

- **不要**给仓库配置任何 COOP/COEP 响应头，本项目不需要；GitHub Pages 也无法自定义响应头，本项目正好不受影响。
- 首次访问需要从 CDN 下载压缩内核，国内网络可能较慢。如果希望完全离线/加速，请按下节改为自托管。
- 站点是纯静态的，`git push` 后浏览器可能有缓存，强制刷新（`Cmd+Shift+R`）即可看到更新。

---

## 离线 / 自托管压缩内核（可选，推荐国内使用）

默认情况下，压缩内核从以下 CDN 就近拉取（代码内已按顺序自动降级，前一个失败自动换下一个）：

1. `https://registry.npmmirror.com/@ffmpeg/core/0.12.6/files/dist/esm/`（国内最快，实测约 15–20 MB/s）
2. `https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm/`
3. `https://fastly.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm/`
4. `https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm/`（国内较慢，仅作兜底）

FFmpeg 主模块（`@ffmpeg/ffmpeg`）使用同一套镜像顺序。

如要完全自托管，把内核文件放到本项目里：

```bash
# 在 video-compressor 目录下执行
mkdir -p vendor/ffmpeg-core
curl -L -o vendor/ffmpeg-core/ffmpeg-core.js \
  https://registry.npmmirror.com/@ffmpeg/core/0.12.6/files/dist/esm/ffmpeg-core.js
curl -L -o vendor/ffmpeg-core/ffmpeg-core.wasm \
  https://registry.npmmirror.com/@ffmpeg/core/0.12.6/files/dist/esm/ffmpeg-core.wasm
```

然后编辑 `assets/app.js` 顶部配置：

```js
const PREFER_LOCAL_CORE = true; // 改为 true，优先使用 ./vendor/ffmpeg-core
```

> 注意：`@ffmpeg/core` 单线程版的 `ffmpeg-core.js` 依赖同目录下的 `ffmpeg-core.wasm`，两个文件必须放在一起。
> `vendor/` 目录下的 `.wasm` 文件较大（约 31 MB，30.6 MiB），GitHub 单文件限制 100 MB，没问题；但若改用 Git LFS，需确认 Pages 能正常读取。另请注意 **不要** 使用 `@ffmpeg/core-mt`，那是多线程版，必须开启 COOP/COEP 才能工作。

---

## 常见问题

**1. 一直卡在"加载压缩内核"**
说明 CDN 访问不通。请检查网络，或按上一节把内核下载到 `vendor/ffmpeg-core/` 并开启 `PREFER_LOCAL_CORE`。

**2. 提示"无法读取视频时长"**
文件可能已损坏，或是 `@ffmpeg/core` 未包含解码器的少见编码（如部分 HEVC 变体、AV1 编码）。建议先用系统工具转成 H.264 MP4 再压缩。

**3. 大文件压缩失败 / 页面卡死**
浏览器内压缩会占用大量内存（约为文件大小的 2–3 倍）。建议单个文件控制在 500 MB 以内；超过 1.5 GB 页面会给出提示。压缩期间请勿关闭标签页。

**4. 选择"目标体积"后仍比目标大**
码率有下限（150 kbps），目标体积过小时无法达标，页面会给出提示；可改用画质档位模式，或缩短视频时长。

**5. 会不会消耗服务器流量 / 需要后端吗**
不需要。压缩在浏览器里完成，服务器（GitHub Pages）只负责下发静态文件。视频本身从不离开你的电脑。

**6. 手机上能用吗**
可以打开，但大文件压缩/转换在移动端内存吃紧，建议用桌面浏览器。

**7. 转换时提示"内核启动失败"**
与压缩同因：`file://` 下浏览器禁止跨域模块 Worker。请用 `python3 -m http.server 8000` 后访问 `http://127.0.0.1:8000`。图片转换与 PDF 相关功能不依赖 Worker，`file://` 下多数情况仍可用。

**8. PDF 转出来的文字是空的**
说明该 PDF 是扫描件（整页是图片，没有文字层）。本站不做 OCR，请先用 OCR 工具处理。加密 PDF 同样无法解析。

**9. 转换后文件为什么变大了**
无损或高码率格式（PNG、WAV、FLAC、PDF 逐页位图）本身比有损格式大，例如 JPG→PNG、MP3→WAV 必然变大。页面会显示实际变化比例，不会隐藏。

**10. 压缩、格式转换、实用工具三个板块有什么区别**
压缩固定在首页「视频压缩」标签，输出统一为 H.264 MP4；格式转换是 19 个独立子页，每个子页只做一个格式对；实用工具是 11 个带参数编辑能力的独立子页（裁剪、抽帧、变速、合并、HEIC、图片压缩、PDF 合并/拆分/旋转、图片转 SVG、英文大小写转换）。三者互不影响，任一板块出问题都不会波及其他板块。

**11. HEIC 转 JPG 后文件反而变大了**
正常现象。HEIC 用 HEVC 帧内编码，同等画质下体积通常只有 JPG 的 1/3–1/2，转成 JPG 必然变大。页面会如实显示 `↑` 百分比，需要更小体积可把质量滑杆调低（如 0.7–0.8）。

**12. ZIP 里的文件名为什么带 `_min` / `_frame001` 后缀**
避免与同名文件冲突、也便于区分来源：图片批量压缩输出 `<原名>_min.<原扩展名>`，抽帧输出 `<原名>_frame001.jpg` 递增，PDF 拆分输出 `<原名>_<页范围>.pdf`。打包名统一为 `images_compressed.zip` / `<原名>_frames.zip` / `heic_to_jpg.zip`。

**13. 视频合并为什么有时很慢**
源文件编码或分辨率不一致时无法直拼，站点会自动改为统一重编码，耗时明显长于直拼，并在页面上给出提示。想快就把要合并的文件先转成同一编码/分辨率再合并。

**14. 裁剪出来的片段比设定时长长一点**
「保留原编码」模式为了不动画面数据，起点只能落在关键帧上（通常每 1–3 秒一个），所以实际长度可能比设定略长，页面会显示真实截取时长。需要精确到设定时间请选「重新编码」。

---

## 本地实测记录

在本机 macOS + Chrome（headless）里用真实视频跑过端到端验证，结论如下（同一套代码，未做任何特殊配置）：

| 用例 | 输入 | 设置 | 结果 |
| --- | --- | --- | --- |
| WebM → MP4 | 108 KB / 3 秒 / 640×360 / 无音轨 | 目标体积 2 MB | 成功，输出 35.1 KB（↓67.6%），进度 50→61→73→89→100 |
| WebM → MP4 | 167 KB / 2 秒 / 1280×960 / 含音轨 | 画质=低（CRF 30，720p 上限） | 成功，输出 53.9 KB（↓67.8%），输出为合法 MP4（`ftyp isom` + `moov`），进度 11→45→50→53→62→71→83→100 |

- 冷启动（首次加载约 31 MB 内核）到压缩完成总耗时约 4 秒（本机千兆网络，走 npmmirror）；
- 全程无 `SharedArrayBuffer`、无 COOP/COEP 头、无控制台报错。

### 格式转换实测（19/19 通过）

用无头 Chrome（CDP 驱动）对 19 个子页逐一跑真实样本，成功后把浏览器内生成的 Blob 取回本地，用 ffmpeg / Pillow / 文件头校验产物是否合法。样本为 3 秒 640×360 H.264+AAC 视频、4 秒正弦波音频、900×600 图片、2 页带文字层 PDF。

| 格式对 | 输入 → 输出 | 耗时 | 产物校验 |
| --- | --- | --- | --- |
| MP4 → MP3 | 304 KB → 72.4 KB（↓76.2%） | 8.6 s（含内核冷启动） | MP3 44100 Hz / 192 kbps，合法 |
| MP4 → WAV | 304 KB → 283 KB（↓6.8%） | 0.3 s | PCM s16le 48 kHz mono |
| MP4 → AAC | 304 KB → 45.9 KB（↓84.9%） | 0.3 s | AAC LC（.m4a） |
| MKV → MP4 | 302 KB → 269 KB（↓10.9%） | 1.0 s | H.264 yuv420p 640×360 |
| AVI → MP4 | 546 KB → 275 KB（↓49.7%） | 1.0 s | H.264 yuv420p |
| MOV → MP4 | 304 KB → 269 KB（↓11.3%） | 1.0 s | H.264 yuv420p |
| 视频 → GIF | 304 KB → 509 KB（↑67.5%） | 0.8 s | GIF 480×270 / 12.5 fps |
| WAV → MP3 | 345 KB → 95.6 KB（↓72.3%） | 0.3 s | MP3 192 kbps |
| MP3 → WAV | 95.6 KB → 345 KB（↑260.7%） | 0.3 s | PCM s16le 44.1 kHz |
| FLAC → MP3 | 55.4 KB → 95.6 KB（↑72.5%） | 0.3 s | MP3，合法 |
| MP3 → FLAC | 95.6 KB → 209 KB（↑118.5%） | 0.3 s | FLAC 44.1 kHz |
| PNG → JPG | 12.0 KB → 29.9 KB | 0.3 s | JPEG 900×600 |
| JPG → PNG | 47.5 KB → 89.7 KB | 0.3 s | PNG 1200×800 |
| JPG → WEBP | 47.5 KB → 9.2 KB（↓80.7%） | 0.3 s | WEBP 1200×800 |
| PNG → WEBP | 12.0 KB → 12.2 KB | 0.3 s | WEBP 900×600 |
| 多图 → PDF | 90.9 KB → 49.9 KB（↓45.1%） | 1.3 s | PDF 3 页（3 张图） |
| PDF → PNG | 95.1 KB → 161 KB（2 张） | 1.8 s | 1224×1584 PNG ×2 |
| PDF → JPG | 95.1 KB → 28.1 KB（2 张） | 0.3 s | 612×792 JPEG ×2 |
| PDF → TXT | 95.1 KB → 368 B | 0.3 s | 216 字符，含原文标记 |

说明：PNG→JPG、JPG→PNG、MP3→WAV 这类「已经压缩格式 → 无损格式」输出变大是必然的，页面会如实显示 `↑` 百分比。以上全部用例控制台 0 报错。

### 实用工具实测（9 项全部通过）

同样用无头 Chrome + CDP 驱动真实点击，把浏览器内生成的 Blob 抓回本地，用 ffmpeg / pypdf / ZIP / 文件头逐项校验产物。

| 用例 | 输入 | 设置 | 结果与产物校验 |
| --- | --- | --- | --- |
| 视频裁剪（重编码） | `sample.mp4` 304 KB / 3.00 s / 640×360 | 起止 `0.5 → 2.5`，模式「重新编码」 | 1.6 s 完成，304 KB → 182 KB；输出时长 **2.00 s**（精确命中），H.264 640×360 + AAC，ffmpeg 解码校验通过 |
| 视频裁剪（保留原编码） | 同上 | 起止 `0.5 → 2.5`，模式「保留原编码」 | 1.1 s 完成，304 KB → 260 KB；输出 2.62 s——起点会对齐到最近关键帧，页面如实提示实际截取时长，不谎报为 2.00 s |
| 提取封面（单帧） | 同上 | 时间点 1.5 s，格式 JPG | 0.5 s 完成，304 KB → 23.3 KB；640×360 JPEG，可正常打开 |
| 抽帧（批量 ZIP） | 同上 | 间隔 1 s，JPG | 0.5 s 完成，304 KB → 60.9 KB；ZIP 内 `sample_frame001~003.jpg`（22.2 / 23.0 / 23.8 KB）共 **3 帧**，ZIP 完整性校验通过 |
| 变速 2x | 同上 | 2x，音轨保留 | 1.6 s 完成，304 KB → 160 KB；时长 3.00 s → **1.6 s**（约 1/2，剩余为容器收尾），AAC 音轨无解码报错 |
| 变速 + 移除音轨 | 同上 | 2x，模式「移除音轨」 | 1.1 s 完成，304 KB → 134 KB；ffprobe 显示**无 audio stream**，时长 1.6 s |
| 视频合并 | `sample.mp4` + `sample.mov` + `sample.mkv`（各 3 s） | 默认顺序（编码一致走直拼） | 2.6 s 完成，910 KB → 802 KB；输出 **9.09 s ≈ 3+3+3**，H.264 640×360 + AAC，可播放 |
| HEIC → JPG | `iphone_1.heic` + `iphone_2.heic` | 质量 0.88 | 2.5 s 完成，7.6 KB → 29.6 KB（↑290%，HEIC 本身压缩率极高，转 JPG 变大属正常）；ZIP 内 `iphone_1.jpg` 15269 B、`iphone_2.jpg` 15022 B，JPEG 头 `ffd8ffe0` |
| 图片批量压缩（质量 0.7） | 4 张 JPG + 1 张 PNG，共 150 KB | 质量 70%，不限制最长边 | 0.5 s 完成，150 KB → **82.6 KB（↓45.1%）**；ZIP 内 5 项：`page1_min.jpg` 13531 / `page2_min.jpg` 13263 / `page3_min.jpg` 13490 / `sample_min.jpg` 16406 / `sample_min.png` 27888 B |
| 图片批量压缩（质量 0.5） | 同上 | 质量 50% | 0.5 s 完成，150 KB → **75.5 KB（↓49.8%）**；5 项分别为 12727 / 12634 / 12898 / 11124 / 27888 B |
| PDF 合并 | `pdfA.pdf`(1 页) + `pdfB.pdf`(2 页) + `pdfC.pdf`(3 页) | 默认顺序 | 0.5 s 完成，输出 `merged.pdf` **6 页**（pypdf 校验），页尺寸仍为 612×792 |
| PDF 拆分 | 2 页样本 PDF | 页范围 `1-2` | 0.5 s 完成，输出 `sample_1-2.pdf` **2 页**（pypdf 校验） |
| PDF 旋转 | 2 页样本 PDF | 整份旋转 90° | 0.5 s 完成，输出 `sample_rot90.pdf`；两页均写入 `/Rotate 90`，MediaBox 保持 612×792 → **显示尺寸对调为 792×612** |

补充：9 个工具子页的加载巡检（标题、`accept`、关键控件、面包屑、`body[data-tool]`）全部通过，控制台 **0 报错**；移动端 390 px 下逐页检查 `scrollWidth === clientWidth`，均**无横向溢出**。

### 稳定性与回归实测

| 用例 | 结果 |
| --- | --- |
| 首页标签切换 / `#convert` 直达 / 无 hash 回到压缩 | 通过，可见性正确 |
| 压缩回归：滑杆（鼠标 / 键盘 / 触摸）、上限联动、隐藏值同步 | 通过 |
| 压缩回归：体积模式、画质档位、建议大小、应用建议、下载 | 通过，4.4 MB → 3.9 MB，建议 3 MB |
| 压缩中取消 → 再压一次 | 通过，取消后无失败提示、无残留 |
| 转换中取消（MKV→MP4）→ 换文件重跑 | 通过，取消后可直接重来 |
| 转换页选错类型 | 通过，提示明确且不残留状态 |
| 大文件（130 MB）风险提示 + 二次确认 | 通过，按钮变「仍然开始转换」 |
| 19 个子页加载巡检（标题 / accept / 选项 / 面包屑） | 通过，控制台 0 报错 |
| 三标签切换（视频压缩 / 格式转换 / 实用工具）、`#convert` 与 `#tools` 直达、无 hash 回到压缩 | 通过，可见性正确、hash 同步 |
| 压缩页回归（新增工具后）：滑杆上限联动、体积模式、建议大小、下载 | 通过，74 KB → 65.5 KB（↓11.5%），建议 1 MB，输出 `ftyp`+`moov` 合法 |
| 压缩页回归：画质档位、压缩中取消 | 通过，取消后无失败提示、可重压 |
| 格式转换抽样 5 个（MP4→MP3、视频→GIF、PNG→JPG、多图→PDF、PDF→TXT） | **5/5 通过**，产物均合法，控制台 0 报错 |
| 实用工具子页加载巡检（9 个）+ 移动端 390 px 溢出检查 | 通过，`booted=True`、0 报错、无横向溢出 |
| 新增「英文大小写转换」逻辑测试（Node + 最小 DOM stub 驱动真实 `assets/text-case.js`，37 项断言） | **37/37 通过**：6 种大小写、15 种符号/格式转换、剪切与清空、自动复制、新文本框显示结果及关闭后回填、原样输出词库、超过 5000 字截断、空输入提示 |
| 新增页与首页入口渲染巡检（无头 Chrome，1440 / 500 px 视口） | 通过：`text-case.html`、`assets/text-case.js`、`assets/style.css` 均 200；选项开关与结果面板显隐正确；首页顶部 4 个入口同高居中、无截断换行；控制台 0 报错 |

---

## 技术说明

- FFmpeg 主模块通过动态 `import()` 从 CDN 加载（多 CDN 顺序降级）；
- `worker.js` 跨域无法直接作为 `Worker` 地址使用，因此代码会下载其源码、把相对 `import` 改写成绝对 URL，再用同源 `Blob URL` 创建 Worker；
- `ffmpeg-core.js` 与 `ffmpeg-core.wasm` 通过 `fetch` 下载为 `Blob` 后以 `toBlobURL()` 交给 FFmpeg 的 `load()`，从而绕开 WASM 的同源/CORS 限制；
- 编码参数：`libx264` + `aac`，`-movflags +faststart`（便于网页边下边播），按目标体积模式额外限制 `-maxrate` / `-bufsize` 避免超调；
- 进度条百分比来自 FFmpeg 自身解析的编码进度（`exec` 的 `progress` 事件），加载阶段为真实下载字节进度。

格式转换（`assets/convert.js`）的额外实现：

- 全站一套 `PAIRS` 注册表描述 19 个格式对（类型、扩展名、`accept`、参数、输出 MIME），首页卡片与子页都由它渲染/校验，子页通过 `body[data-pair]` 知道自己该干什么，因此新增格式对只需改一处；
- 音视频沿用上面同一套 CDN 镜像顺序与 `toBlobURL` 加载链路，内核实例在页面内复用（转换完不销毁，可连续转换多个文件）；
- GIF 用两遍法：`palettegen` 先统计调色板，`paletteuse` 再合成，比直接 `-vf gif` 观感好、体积小；帧率与宽度可在子页调整；
- 图片转换走 `canvas.drawImage` + `toBlob`，不启动 ffmpeg，也不需要下载内核；PNG→JPG 可选透明底色，质量用自带滑杆控制；
- PDF→图片用 `pdfjs-dist` 逐页 `render` 到 canvas 再导出，可指定页面范围与渲染倍率；PDF→文本用 `getTextContent()` 拼接文字层，保留换行；
- 多图→PDF 用 `jsPDF`，按文件名排序、每页一张图、等比缩放居中，可选页面朝向与是否加页边距；
- 取消机制：ffmpeg 场景 `terminate()` 掉实例，Canvas/pdf.js 场景在每页循环中检查取消标记后 `throw` 自定义 `CancelError`，统一在 catch 里静默处理，所以取消不会弹失败。

实用工具（`assets/tools.js`）的额外实现：

- 与转换页同一套 `PAIRS` 思路：`TOOLS` 注册表描述 9 个工具的 slug、`accept`、支持格式、参数控件与执行函数，首页 `#tools` 卡片与子页共用该注册表；子页靠 `body[data-tool]` 取 slug，因此 9 个 HTML 结构完全一致，只差标题与专属参数控件块；
- 复用了 `assets/convert.js` 暴露的 FFmpeg 加载链路（同样 `withFallback` 多镜像、`toBlobURL` 绕开 CORS、`type:"module"` Blob Worker），内核在页面内复用，不在每个工具里重新下载；
- 裁剪：`-ss / -to` 放在 `-i` 之前（输入侧）做快速定位，`copy` 模式直拼、`reencode` 模式走 `libx264 + aac`；`copy` 模式起点必须对齐关键帧，因此实测 2.00 s 的区间会拿到 2.62 s，页面把实际时长如实显示；
- 抽帧：单帧走 ffmpeg 输出 `-frames:v 1`，批量走 `-vf fps=1/间隔` 一次出多帧再进 ZIP，避免逐帧重启内核；
- 变速：`atempo` 单次只接受 0.5–2.0，>2x 时拆成链式（如 4x = `atempo=2.0,atempo=2.0`），所以音调不变；「移除音轨」加 `-an`，「仅保留音频」加 `-vn`；
- 合并：所有输入编码/分辨率/帧率一致时走 `concat` 直拼（不重编码），否则统一重编码并提示；文件名从 `File.name` 推导，因此输出固定为 `merged.mp4`；
- 图片压缩与 HEIC 转换都在 Canvas 内完成：`drawImage` → `toBlob(质量)`，PNG 保留无损 PNG 通道（压缩率来自最长边缩放），其余输出 JPEG；
- 所有批量任务串行 `for` 循环 + `await`，循环内每步检查取消标记，取消即抛 `CancelError` 静默退出。

## 使用情况埋点（隐私安全 · 默认关闭）

站点内置 `assets/analytics.js`，只采集**元数据**：用了哪个工具、输入文件类型（扩展名）、大小区间、合并成单值的处理结果（成功 / 失败 / 取消及归类后的错误原因）、处理耗时区间。

明确不采集：文件内容、文件名、绝对路径、页面完整 URL、任何文件上传。

默认**完全静默**——未在「统计设置」里填入统计服务 ID 前，不发起任何网络请求。启用入口在每个页面页脚底部的「统计设置」按钮，支持自定义接收端与 Google Analytics 4 两种模式；配置仅存本地 `localStorage`（键 `marvis.analytics.config`）。

完整说明（采集字段表、启用步骤、上报协议、自建接收端示例、验证与卸载方式）见 [`ANALYTICS.md`](./ANALYTICS.md)。

接入点：`assets/app.js`（压缩）、`assets/convert.js`（19 个格式转换页）、`assets/tools.js`（9 个实用工具页）、`assets/svg-trace.js` 与 `assets/text-case.js` 各在任务起手创建句柄、在成功 / 取消 / 失败三个出口各落一次记录；31 个 HTML 页面均在 `</body>` 前引用 `assets/analytics.js?v=20261202c`。`window.MarvisAnalytics` 缺失时所有调用点均跳过，不影响业务。

## 许可

仅用于个人学习与自用；FFmpeg 及相关包遵循其各自许可（LGPL/GPL），请自行确认分发合规性。
*（内容由AI生成，仅供参考）*
*（内容由AI生成，仅供参考）*
