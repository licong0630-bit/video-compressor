#!/usr/bin/env python3
"""生成 file:// 直开模式所需的内联资源（base64 打包）。

file:// 直开时浏览器禁止 fetch 本地文件（CORS），因此把 ORT 的 wasm/mjs 与轻量档模型
打包成 JS 变量直接注入：

    assets/vendor/ort/inline/ort-inline.js                -> window.__ORT_INLINE__   { wasmBytes, mjsBytes, wasm, mjs }
    assets/models/inline/model-realesr-general-x4v3.js    -> window.__MODEL_INLINE__ { '<file>.onnx': '<base64>' }

这两个产物合计约 17.5MiB，属可再生成资源，已在 .gitignore 中忽略。
线上站点与 http://127.0.0.1 入口都不依赖它们，只有「双击本地 html 直接打开」才需要。

用法：
    python3 tools/build-inline.py            # 生成/覆盖两个内联文件
    python3 tools/build-inline.py --check    # 只校验现有内联文件与源文件是否一致
"""

import base64
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ORT_DIR = ROOT / "assets" / "vendor" / "ort"
MODELS_DIR = ROOT / "assets" / "models"
ORT_INLINE = ORT_DIR / "inline" / "ort-inline.js"
MODEL_INLINE = MODELS_DIR / "inline" / "model-realesr-general-x4v3.js"

# 内联的 ORT 资源：与 assets/vendor/ort/ 下的双线程版 blobs 对应
ORT_WASM = ORT_DIR / "ort-wasm-simd-threaded.wasm"
ORT_MJS = ORT_DIR / "ort-wasm-simd-threaded.mjs"
# 内联的模型：file:// 模式下唯一可用的轻量档
MODEL_FILE = MODELS_DIR / "realesr-general-x4v3.onnx"

HEADER = "/* 自动生成：file:// 直开模式的 ORT 内联资源（请勿手工修改）*/\n"


def b64(path: Path) -> str:
    return base64.b64encode(path.read_bytes()).decode("ascii")


def build_ort() -> str:
    wasm = ORT_WASM.read_bytes()
    mjs = ORT_MJS.read_bytes()
    return (
        HEADER
        + "window.__ORT_INLINE__={wasmBytes:%d,mjsBytes:%d,wasm:\"%s\",mjs:\"%s\"};"
        % (len(wasm), len(mjs), b64(ORT_WASM), b64(ORT_MJS))
    )


def build_model() -> str:
    name = MODEL_FILE.name
    data = MODEL_FILE.read_bytes()
    return (
        HEADER
        + "window.__MODEL_INLINE__=window.__MODEL_INLINE__||{};"
        + 'window.__MODEL_INLINE__["%s"]="%s";' % (name, b64(MODEL_FILE))
        + "\n// source: %s (%d bytes)" % (MODEL_FILE.relative_to(ROOT), len(data))
    )


def check() -> int:
    rc = 0
    for path, builder, srcs in (
        (ORT_INLINE, build_ort, [ORT_WASM, ORT_MJS]),
        (MODEL_INLINE, build_model, [MODEL_FILE]),
    ):
        for src in srcs:
            if not src.exists():
                print("缺少源文件: %s" % src)
                return 2
        if not path.exists():
            print("待生成: %s" % path.relative_to(ROOT))
            rc = 1
            continue
        same = path.read_text(encoding="utf-8").strip() == builder().strip()
        print("%s %s" % ("一致" if same else "需重建", path.relative_to(ROOT)))
        if not same:
            rc = 1
    return rc


def main() -> int:
    if "--check" in sys.argv:
        return check()
    for path, builder in ((ORT_INLINE, build_ort), (MODEL_INLINE, build_model)):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(builder(), encoding="utf-8")
        print("已生成 %s（%.1f MiB）" % (path.relative_to(ROOT), path.stat().st_size / 1048576))
    print("提示：重新生成后用 file:// 打开 image-upscale.html 冒烟一次（轻量档 4x 能出图即正常）。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
