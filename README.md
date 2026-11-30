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



# 在线视频压缩（纯前端 · 免费 · 无广告）

一个完全跑在浏览器里的视频压缩工具。页面打开即用，视频**不会上传到任何服务器**，压缩计算全部在本机浏览器完成。

- 纯静态站点：只有 `index.html` + CSS + JS，无后端、无数据库、无构建步骤
- 压缩引擎：`@ffmpeg/ffmpeg` 0.12.x + `@ffmpeg/core` 0.12.x（**单线程版**，非 `core-mt`）
- 不依赖 `SharedArrayBuffer`，**不需要**服务器配置 `COOP` / `COEP` 响应头
- 无广告、无登录、无文件大小收费门槛，可直接托管到 GitHub Pages

---

## 功能

| 功能 | 说明 |
| --- | --- |
| 选择文件 | 支持拖拽到虚线区域，或点击选择本地视频 |
| 输入格式 | MP4 / MOV / MKV / AVI / WebM（以及 M4V、FLV、WMV、TS、MPG、3GP 等） |
| 目标体积模式 | 指定希望得到的文件大小（MB），自动反推视频码率 |
| 画质档位模式 | 高（CRF 20）/ 中（CRF 25，1080p 上限）/ 低（CRF 30，720p 上限） |
| 真实进度 | 显示加载内核、读取、解析、编码各阶段的百分比 |
| 结果对比 | 展示压缩前后体积与节省比例，一键下载 `<原名>-compressed.mp4` |
| 输出格式 | 统一输出 H.264 + AAC 的 MP4，兼容性最好 |
| 隐私 | 全程本地处理，无任何网络上传（只在首次加载时从 CDN 下载压缩内核） |

---

## 目录结构

```
video-compressor/
├── index.html          # 页面结构
├── assets/
│   ├── style.css       # 样式
│   └── app.js          # 交互 + FFmpeg 压缩逻辑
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

### 使用步骤

1. 拖入或点击选择一个视频文件；
2. 选择压缩方式：
   - **按目标体积**：拖动滑杆选择体积（最小 1 MB，上限取原文件大小向上取整的 MB 数，原文件小于 10 MB 时上限按 10 MB 计，步长 1 MB），也可点选 5 / 10 / 20 / 50 / 100 MB 快捷按钮；滑杆支持鼠标拖动、键盘左右方向键与移动端触摸，右侧实时显示当前值并同步体积提示；
   - **按画质档位**：选高 / 中 / 低；
3. 点「开始压缩」，等待进度条走完（首次使用需先下载约 31 MB 的压缩内核，耗时取决于网速）；
4. 完成后点「下载」保存结果，点「再压一个」处理下一个文件。结果区会额外给出「下次建议大小」（按本次输出体积 × 0.85 取整到 MB，最小 1 MB），点「应用建议」会自动切回目标体积模式并把滑杆移到该值，方便直接再压一次。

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
   git add index.html assets README.md .nojekyll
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
可以打开，但大文件压缩在移动端内存吃紧，建议用桌面浏览器。

---

## 本地实测记录

在本机 macOS + Chrome（headless）里用真实视频跑过端到端验证，结论如下（同一套代码，未做任何特殊配置）：

| 用例 | 输入 | 设置 | 结果 |
| --- | --- | --- | --- |
| WebM → MP4 | 108 KB / 3 秒 / 640×360 / 无音轨 | 目标体积 2 MB | 成功，输出 35.1 KB（↓67.6%），进度 50→61→73→89→100 |
| WebM → MP4 | 167 KB / 2 秒 / 1280×960 / 含音轨 | 画质=低（CRF 30，720p 上限） | 成功，输出 53.9 KB（↓67.8%），输出为合法 MP4（`ftyp isom` + `moov`），进度 11→45→50→53→62→71→83→100 |

- 冷启动（首次加载约 31 MB 内核）到压缩完成总耗时约 4 秒（本机千兆网络，走 npmmirror）；
- 全程无 `SharedArrayBuffer`、无 COOP/COEP 头、无控制台报错。

---

## 技术说明

- FFmpeg 主模块通过动态 `import()` 从 CDN 加载（多 CDN 顺序降级）；
- `worker.js` 跨域无法直接作为 `Worker` 地址使用，因此代码会下载其源码、把相对 `import` 改写成绝对 URL，再用同源 `Blob URL` 创建 Worker；
- `ffmpeg-core.js` 与 `ffmpeg-core.wasm` 通过 `fetch` 下载为 `Blob` 后以 `toBlobURL()` 交给 FFmpeg 的 `load()`，从而绕开 WASM 的同源/CORS 限制；
- 编码参数：`libx264` + `aac`，`-movflags +faststart`（便于网页边下边播），按目标体积模式额外限制 `-maxrate` / `-bufsize` 避免超调；
- 进度条百分比来自 FFmpeg 自身解析的编码进度（`exec` 的 `progress` 事件），加载阶段为真实下载字节进度。

## 许可

仅用于个人学习与自用；FFmpeg 及相关包遵循其各自许可（LGPL/GPL），请自行确认分发合规性。
*（内容由AI生成，仅供参考）*
*（内容由AI生成，仅供参考）*
