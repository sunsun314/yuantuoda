#!/usr/bin/env bash
# 打包 ECS 部署包（不包含 node_modules、运行时数据、.env、合同/客户文档）
# 用法：bash scripts/pack-for-ecs.sh [输出文件]
set -euo pipefail

cd "$(dirname "$0")/.."
OUT="${1:-bidops-deploy.tar.gz}"
mkdir -p "$(dirname "$OUT")"
OUT_DIR="$(cd "$(dirname "$OUT")" && pwd)"
OUT_FILE="${OUT_DIR}/$(basename "$OUT")"

TAR_EXTRA=""
if tar --version 2>/dev/null | grep -q "bsdtar"; then
  TAR_EXTRA="--no-xattrs --no-mac-metadata"
  export COPYFILE_DISABLE=1
fi

# 写到仓库外的临时文件，再移动到目标路径。
# 否则输出文件在归档目录内变化，GNU tar 会报 "file changed as we read it" 并退出 1。
TMP_OUT="$(mktemp "${TMPDIR:-/tmp}/bidops-deploy.XXXXXX.tar.gz")"
trap 'rm -f "$TMP_OUT"' EXIT

tar $TAR_EXTRA \
  --exclude='./node_modules' \
  --exclude='./.next' \
  --exclude='./data' \
  --exclude='./storage' \
  --exclude='./.data' \
  --exclude='./.venv-docx' \
  --exclude='./contracts' \
  --exclude='./client-docs' \
  --exclude='./.git' \
  --exclude='./.env' \
  --exclude='./.opencode' \
  --exclude='./.idea' \
  --exclude='./tsconfig.tsbuildinfo' \
  --exclude='./test-results' \
  --exclude='./.DS_Store' \
  --exclude='._*' \
  --exclude='./bidops-full.tar.gz' \
  --exclude='./bidops-deploy.tar.gz' \
  --exclude='./bidops-deploy.tar.gz.sha256' \
  -czf "$TMP_OUT" .

chmod 644 "$TMP_OUT"
mv "$TMP_OUT" "$OUT_FILE"
trap - EXIT

echo "已生成 $OUT_FILE"
ls -lh "$OUT_FILE"
