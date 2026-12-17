# 图片放大模型库（ONNX / 浏览器内推理）

本页说明 `image-upscale.html` 的 AI 超分模型库：有哪些档位、每个档位适合什么图、文件怎么分层存放、以及体积红线如何守住。

- 页面入口：`image-upscale.html`
- 推理脚本：`assets/ai-upscale.js`（onnxruntime-web，优先 WebGPU，回退 WASM）
- 机器可读清单：`assets/models/models-manifest.json`
- 模型目录：`assets/models/`

## 1. 档位与场景

| 档位 id | 界面名称 | 模型文件 | 体积 | 存放方式 | 适合 |
| --- | --- | --- | --- | --- | --- |
| light | 轻量通用 | `realesr-general-x4v3.onnx` | 2.34 MiB | 随仓库（git） | 通用 4x，最快最省，纹理重建偏保守 |
| x4plus | 高质照片 | `RealESRGAN_x4plus.onnx` | 32.17 MiB | **不入库**，首次联网下载并缓存 IndexedDB | 细节与锐度最强，速度最慢 |
| ultrasharp | 人像 / 产品 | `4x-UltraSharpV2-Lite.onnx` | 28.36 MiB | 随仓库（git） | 人物皮肤、商品主体，边缘更锐 |
| wdn | 噪点 / 老照片 | `realesr-general-wdn-x4v3.onnx` | 4.63 MiB | 随仓库（git） | 高 ISO 噪点照、扫描老照片 |
| anime | 插画线条 | `RealESRGAN_x4plus_anime_6B.onnx` | 8.61 MiB | 随仓库（git） | 二次元插画、动画截图、线稿 |
| faithful | 保真优先 | `swin2sr-realworld-x4-fp16.onnx` | 26.97 MiB | 随仓库（git） | 文档、文字、票据，幻觉最少，但很慢 |

说明：

- 6 个档位都是真实可跑的 4 倍超分模型，选中即可推理，没有占位空壳。
- `x4plus` 是唯一需要联网首次下载的档位，下载源在 `models-manifest.json` 的 `urls` 里（huggingface 主源 + hf-mirror 镜像），缓存写入 IndexedDB，之后离线可用。
- `faithful`（Swin2SR）输入值域是 0..255 而非 0..1，代码里用 `in255: true` 标记并按档位切换输入/输出缩放，避免整图灰白或过曝。

## 2. 体积分层规则（GitHub 红线）

GitHub 的口径：单文件 > 50 MiB 报警告、> 100 MiB 直接拒绝推送；仓库体积建议 < 1 GB。据此把模型分三层：

| 层 | 体积区间 | 策略 | 当前档位 |
| --- | --- | --- | --- |
| small | ≤ 33 MiB | 直接入库 `assets/models/` | light、wdn、anime、ultrasharp、faithful |
| large | > 33 MiB 且 ≤ 100 MiB | 不入库，运行时按 manifest `urls` 下载 + IndexedDB 缓存，仓库只留清单与说明 | x4plus |
| forbidden | > 100 MiB | 禁止提交，也不做运行时加载 | 无 |

仓库里不存放的内容（见 `.gitignore`）：

- `assets/models/RealESRGAN_x4plus.onnx`（32.17 MiB，走运行时下载）
- `assets/models/*.pth`、`assets/models/*.bin`、`assets/models/_downloads/`
- `assets/models/inline/`、`assets/vendor/ort/inline/`（见第 4 节，可由脚本重新生成）
- `*.bak*`（编辑过程中的脚本临时备份）

## 3. 实测数据

测试条件：同一张真实彩色照片 642×963（`photo642.jpg`），4 倍输出 2568×3852；`http://127.0.0.1:8123/image-upscale.html`，Chrome headless + WebGPU，onnxruntime-web。

| 档位 | 分块数 | 推理耗时 | PSNR vs 双线性基线 | 平均饱和度 | 彩色像素占比 | 接缝比 |
| --- | --- | --- | --- | --- | --- | --- |
| 原图（基线参考） | — | — | — | 22.13 | 0.5234 | — |
| light | 35 | 12.7 s | 30.01 dB | 22.32 | 0.5191 | 0.999 |
| wdn | 35 | 5.4 s | 30.71 dB | 23.53 | 0.5206 | 1.000 |
| anime | 48 | 10.0 s | 29.60 dB | 21.82 | 0.5170 | 1.000 |
| ultrasharp | 48 | 46.2 s | 28.23 dB | 22.62 | 0.5184 | 1.000 |
| x4plus | 77 | 71.7 s | 29.76 dB | 22.43 | 0.5188 | 1.000 |
| faithful | 35 | 132.7 s | 28.08 dB | 21.24 | 0.5322 | 1.019 |

判读：

- 平均饱和度与彩色像素占比都贴近原图（22.13 / 0.5234），没有出现灰度化或色偏；接缝比均在 1.0 附近，块边界无明显条纹。
- 耗时差异主要来自模型结构与分块数量：`x4plus` 分块 96px 最碎、`faithful` 是 Transformer 结构最慢。
- 耗时为 2026-12 单机实测，随显卡、浏览器版本波动较大，仅作相对参考。

## 4. file:// 直开模式与内联资源

`file://` 直接打开页面时浏览器禁止 `fetch` 本地文件，因此：

- 内置内联资源让「轻量通用」档可用：`assets/models/inline/model-realesr-general-x4v3.js`（模型 base64，3.12 MiB）与 `assets/vendor/ort/inline/ort-inline.js`（ORT 运行时内联，14.33 MiB）。
- 其余 5 档在 `file://` 下不可用：选择器里显示为禁用并注明原因「文件直开模式只内置轻量通用档，请改用 http 入口」，点击会给出明确提示，不会静默失败。
- 推荐使用 http 入口（任意静态服务器，例如 `python3 -m http.server`），此时 6 档全部可用，`x4plus` 首次选择会联网下载一次。

内联资源体积大、可由脚本重建，因此不入库（`git clone` 后按下面命令生成）：

```bash
python3 tools/build-inline.py
```

生成后 `assets/models/inline/` 与 `assets/vendor/ort/inline/` 才会出现；缺失时页面仍可正常使用 http 入口的全部档位，只有 `file://` 直开模式的轻量档会不可用。

## 5. 未采用的模型（如实记录）

| 目标 | 状态 | 原因 |
| --- | --- | --- |
| realesr-general-wdn-x4v3 官方 ONNX | 未找到官方发行 | HuggingFace 上只有 `.pth`（4,885,111 B），已本地转 ONNX 后入库并实测可用 |
| SwinIR 官方 ONNX | 未接入 | 官方只发 `.pth`；改用同族 Swin2SR（onnx-community 有多档量化 ONNX）作为保真档 |
| 4x-UltraSharp 原始版本 | 部分达成 | 原始版本无公开 ONNX；接入同系列 4x-UltraSharpV2 Lite，能力相近但非同一权重 |
| Swin2SR INT8 / FP32 | 不采用 | FP32 转换中间产物 51.34 MiB 超入库红线且为中间态；INT8 试算产物仅作体积对比，最终以 FP16（26.97 MiB）为发布版本，两者均已从仓库清理 |

## 6. 文案口径

页面对 GAN 类档位（light / x4plus / ultrasharp / wdn / anime）统一注明：会重建纹理，可能出现塑料感与纹理幻觉，人脸与文字需放大后人工核对；`faithful` 注明更忠实原图但锐度较低、速度慢。
