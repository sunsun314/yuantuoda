#!/usr/bin/env bash
# 打包 ECS 部署包（不包含 node_modules、运行时数据、.env、合同/客户文档）
# 用法：bash scripts/pack-for-ecs.sh [输出文件]
set -euo pipefail

cd "$(dirname "$0")/.."
OUT="${1:-bidops-deploy.tar.gz}"

tar \
  --exclude='./node_modules' \
  --exclude='./.next' \
  --exclude='./data' \
  --exclude='./storage' \
  --exclude='./.data' \
  --exclude='./contracts' \
  --exclude='./client-docs' \
  --exclude='./.git' \
  --exclude='./.env' \
  --exclude='./.opencode' \
  --exclude='./.idea' \
  --exclude='./tsconfig.tsbuildinfo' \
  --exclude='./test-results' \
  --exclude='./.DS_Store' \
  --exclude="./${OUT}" \
  -czf "$OUT" .

echo "已生成 $OUT"
ls -lh "$OUT"
