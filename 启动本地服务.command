#!/bin/bash
# 图片放大页 · 本地服务启动器
# 双击运行：自动挑选空闲端口 -> 启动本地静态服务 -> 打开正确的 http 入口
# 依赖：仅 macOS 自带的 python3，无需安装任何第三方包。

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR" || exit 1

echo "=============================================="
echo " 图片放大页 · 本地服务"
echo " 站点目录：$DIR"
echo "=============================================="

if ! command -v python3 >/dev/null 2>&1; then
  echo "未找到 python3。请先安装命令行工具：xcode-select --install"
  echo "按回车关闭本窗口…"
  read -r _
  exit 1
fi

PORT=$(python3 - "$DIR" <<'PY'
import socket, sys
for p in range(8123, 8180):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        s.bind(("127.0.0.1", p))
    except OSError:
        s.close()
        continue
    s.close()
    print(p)
    break
PY
)

if [ -z "$PORT" ]; then
  echo "8123-8179 端口都被占用，请先关闭占用程序后重试。"
  echo "按回车关闭本窗口…"
  read -r _
  exit 1
fi

URL="http://127.0.0.1:$PORT/image-upscale.html"
echo "端口号（脚本自动挑选的空闲端口）：$PORT"
echo "入口：$URL"
echo
echo "启动后浏览器会自动打开上面的地址；AI 超分即可正常加载本地模型。"
echo "关闭方法：直接关闭本终端窗口，或在本窗口按 Control + C。"
echo "----------------------------------------------"

( sleep 1.2; open "$URL" ) &

exec python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$DIR"
