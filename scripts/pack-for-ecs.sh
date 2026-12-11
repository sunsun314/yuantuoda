#!/usr/bin/env bash
# 打包 ECS 部署包（不包含 node_modules、运行时数据、.env、合同/客户文档）
# 用法：bash scripts/pack-for-ecs.sh [输出文件]
set -euo pipefail

cd "$(dirname "$0")/.."
OUT="${1:-bidops-deploy.tar.gz}"

TAR_EXTRA=""
if tar --version 2>/dev/null | grep -q "bsdtar"; then
  TAR_EXTRA="--no-xattrs --no-mac-metadata"
  export COPYFILE_DISABLE=1
fi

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
  --exclude='./bidops-deploy.tar.gz.sha256' \
  --exclude="./${OUT}" \
  -czf "$OUT" .

echo "已生成 $OUT"
ls -lh "$OUT"
