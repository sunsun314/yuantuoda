#!/usr/bin/env bash
# 安装 Word 模板填充运行时（python-docx）。
#
# 用法：
#   bash scripts/setup-docx-runtime.sh [venv 目录]
#
# 默认本地：项目根目录 .venv-docx
# 服务器：/data/bidops-storage/.venv-docx
set -euo pipefail

cd "$(dirname "$0")/.."
PYTHON_BIN="${PYTHON_BIN:-python3}"
VENV_DIR="${1:-${BIDOPS_DOCX_VENV:-$PWD/.venv-docx}}"

if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  echo "[error] 未找到 $PYTHON_BIN" >&2
  exit 1
fi

if [ ! -x "$VENV_DIR/bin/python" ]; then
  echo "[docx] 创建 Python 虚拟环境：$VENV_DIR"
  "$PYTHON_BIN" -m venv "$VENV_DIR"
fi

echo "[docx] 安装 python-docx"
"$VENV_DIR/bin/pip" install --quiet --upgrade pip
"$VENV_DIR/bin/pip" install --quiet -r scripts/document/requirements.txt
"$VENV_DIR/bin/python" -c "import docx; print('[docx] python-docx 就绪')"

if command -v soffice >/dev/null 2>&1; then
  echo "[docx] LibreOffice：$(command -v soffice)"
elif [ -x "/Applications/LibreOffice.app/Contents/MacOS/soffice" ]; then
  echo "[docx] LibreOffice：/Applications/LibreOffice.app/Contents/MacOS/soffice"
else
  echo "[warn] 未找到 LibreOffice，原版式生成会回退到 HTML 模板" >&2
fi
