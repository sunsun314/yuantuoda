#!/usr/bin/env bash
# ============================================================
# Demo 阶段快速升级脚本
#
# 行为：拉最新代码 → 装依赖 → 同步数据库结构 → 构建 → 重启服务
# 特点：不考虑历史数据，允许 schema 直接覆盖（--accept-data-loss）
#
# 用法：
#   cd /opt/bidops
#   sudo bash scripts/upgrade-demo.sh
#
# 可选环境变量：
#   APP_DIR=/opt/bidops   APP_USER=bidops   BRANCH=main
#   REPO_URL=https://github.com/sunsun314/yuantuoda.git
#   SKIP_BUILD=yes        只拉代码重启，不重新构建
# ============================================================
set -euo pipefail

APP_NAME="${APP_NAME:-bidops}"
APP_DIR="${APP_DIR:-/opt/bidops}"
APP_USER="${APP_USER:-bidops}"
BRANCH="${BRANCH:-main}"
REPO_URL="${REPO_URL:-https://github.com/sunsun314/yuantuoda.git}"

log() { printf '\n\033[1;34m[%s] %s\033[0m\n' "$(date +%H:%M:%S)" "$*"; }
die() { printf '\n\033[1;31m[error] %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "请用 sudo 运行：sudo bash scripts/upgrade-demo.sh"
[ -d "$APP_DIR" ] || die "$APP_DIR 不存在"
cd "$APP_DIR"

# --- 1. 代码 -------------------------------------------------
if [ ! -d .git ]; then
  log "初始化 git 仓库"
  git init -q
  git remote add origin "$REPO_URL" 2>/dev/null || git remote set-url origin "$REPO_URL"
else
  git remote set-url origin "$REPO_URL" 2>/dev/null || true
fi

log "拉取 $BRANCH 最新代码"
git fetch -q origin "$BRANCH"
git reset --hard "origin/$BRANCH"
git log --oneline -1

# git 以 root 执行，文件属主会变成 root，交还给应用用户
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

# --- 2. 依赖 -------------------------------------------------
log "安装依赖"
sudo -u "$APP_USER" npm ci

log "生成 Prisma Client"
sudo -u "$APP_USER" npx prisma generate

# --- 3. 数据库结构（demo 阶段允许直接覆盖）-------------------
log "同步数据库结构"
sudo -u "$APP_USER" npx prisma db push --accept-data-loss

# --- 4. 构建 -------------------------------------------------
if [ "${SKIP_BUILD:-no}" = "yes" ]; then
  log "跳过构建（SKIP_BUILD=yes）"
else
  log "构建 Next.js"
  sudo -u "$APP_USER" npm run build
fi

# --- 5. 重启 -------------------------------------------------
log "重启服务"
systemctl restart "$APP_NAME"
if systemctl list-unit-files 2>/dev/null | grep -q '^bidops-ai-worker'; then
  systemctl restart bidops-ai-worker || true
fi

sleep 2
if systemctl is-active --quiet "$APP_NAME"; then
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/ || true)
  log "升级完成，bidops 运行中，本机 HTTP $code"
  echo "浏览器访问：http://<ECS公网IP>/"
else
  systemctl --no-pager status "$APP_NAME" || true
  die "bidops 启动失败，查看日志：journalctl -u bidops -n 80 --no-pager"
fi
