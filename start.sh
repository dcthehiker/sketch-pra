#!/usr/bin/env bash
set -e

cd "$(dirname "$0")"
PORT="${1:-8080}"
URL="http://localhost:${PORT}"

echo "=================================================="
echo "  SketchPra 本地服务已启动"
echo "  点击或复制到浏览器打开: ${URL}"
echo "  按 Ctrl+C 停止服务"
echo "=================================================="

python3 -m http.server "${PORT}"
