#!/usr/bin/env bash
# 安装并启动「过期标讯附件清理」systemd timer。
# 用法：
#   sudo APP_NAME=bidops APP_DIR=/opt/bidops APP_USER=bidops bash scripts/setup-cleanup-timer.sh
set -euo pipefail

APP_NAME="${APP_NAME:-bidops}"
APP_DIR="${APP_DIR:-/opt/bidops}"
APP_USER="${APP_USER:-bidops}"
NPM_BIN="${NPM_BIN:-$(command -v npm)}"
[ -n "$NPM_BIN" ] || { echo "[error] 未找到 npm" >&2; exit 1; }

cat >"/etc/systemd/system/${APP_NAME}-cleanup.service" <<SERVICE
[Unit]
Description=BidOps Expired Notice File Cleanup
After=network.target

[Service]
Type=oneshot
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${APP_DIR}/.env
Environment=NODE_ENV=production
ExecStart=${NPM_BIN} run cleanup:expired-files
TimeoutStartSec=600
SERVICE

cat >"/etc/systemd/system/${APP_NAME}-cleanup.timer" <<TIMER
[Unit]
Description=BidOps Expired Notice File Cleanup Timer

[Timer]
OnCalendar=*-*-* *:15:00
Persistent=true
Unit=${APP_NAME}-cleanup.service

[Install]
WantedBy=timers.target
TIMER

systemctl daemon-reload
systemctl enable --now "${APP_NAME}-cleanup.timer"
systemctl restart "${APP_NAME}-cleanup.timer"
echo "[cleanup] 定时任务已启用：${APP_NAME}-cleanup.timer（每小时第 15 分钟执行）"
