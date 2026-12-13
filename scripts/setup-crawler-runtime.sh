#!/usr/bin/env bash
# ============================================================
# 中铁鲁班验证码运行时（ddddocr）
#
# 用途：
#   - 在独立 venv 中安装 ddddocr，避免系统 Python 的 PEP 668 限制；
#   - 自动选择 Python 3.9–3.14；
#   - 把 CRECGEC_PYTHON 指向该 venv 的解释器。
#
# 用法：
#   bash scripts/setup-crawler-runtime.sh [venv目录]
#
# 默认 venv：
#   ${BIDOPS_STORAGE_DIR:-项目根目录}/.venv-crawler
#
# 可选环境变量：
#   CRECGEC_PYTHON_BASE=python3.12  指定基础解释器
#   CRECGEC_VENV=/data/.../.venv-crawler
# ============================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV_DIR="${1:-${CRECGEC_VENV:-${BIDOPS_STORAGE_DIR:-$ROOT_DIR}/.venv-crawler}}"
PYTHON_BASE="${CRECGEC_PYTHON_BASE:-${PYTHON_BIN:-}}"

log() { printf '[crawler-runtime] %s\n' "$*"; }
warn() { printf '[crawler-runtime][warn] %s\n' "$*" >&2; }
die() { printf '[crawler-runtime][error] %s\n' "$*" >&2; exit 1; }

python_supported() {
  local bin="$1"
  "$bin" - <<'PY' >/dev/null 2>&1
import sys
raise SystemExit(0 if (3, 9) <= sys.version_info[:2] <= (3, 14) else 1)
PY
}

find_python() {
  if [ -n "$PYTHON_BASE" ]; then
    if command -v "$PYTHON_BASE" >/dev/null 2>&1 && python_supported "$PYTHON_BASE"; then
      printf '%s\n' "$PYTHON_BASE"
      return 0
    fi
    die "CRECGEC_PYTHON_BASE=$PYTHON_BASE 不存在或不是 Python 3.9–3.14"
  fi

  local candidate
  for candidate in python3.14 python3.13 python3.12 python3.11 python3.10 python3.9 python3; do
    if command -v "$candidate" >/dev/null 2>&1 && python_supported "$candidate"; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

if ! PYTHON_BIN="$(find_python)"; then
  die "未找到 Python 3.9–3.14。
Ubuntu / Debian 可执行：
  sudo apt-get install -y python3 python3-venv python3-pip
如果默认 python3 版本过新，请安装 python3.12 或 python3.11，并设置：
  CRECGEC_PYTHON_BASE=python3.12 bash scripts/setup-crawler-runtime.sh"
fi

log "基础解释器：$PYTHON_BIN（$($PYTHON_BIN -c 'import platform; print(platform.python_version())')）"
log "虚拟环境：$VENV_DIR"

if [ ! -x "$VENV_DIR/bin/python" ]; then
  log "创建虚拟环境"
  "$PYTHON_BIN" -m venv "$VENV_DIR" || die "创建 venv 失败；Ubuntu 请先安装 python3-venv"
fi

log "安装 pip / ddddocr"
"$VENV_DIR/bin/python" -m pip install --quiet --upgrade pip
if ! "$VENV_DIR/bin/python" -m pip install --quiet --upgrade ddddocr; then
  warn "安装最新版 ddddocr 失败，尝试固定版本 ddddocr==1.5.6"
  "$VENV_DIR/bin/python" -m pip install --quiet --upgrade "ddddocr==1.5.6"
fi

log "验证 ddddocr"
if ! "$VENV_DIR/bin/python" -c "import ddddocr; print('[crawler-runtime] ddddocr 就绪')"; then
  die "ddddocr 安装后仍无法导入"
fi

echo
echo "请把下面写入项目 .env（部署脚本会自动写入）："
echo "CRECGEC_PYTHON=$VENV_DIR/bin/python"
