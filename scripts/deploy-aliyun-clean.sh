#!/usr/bin/env bash
# ============================================================
# BidOps 阿里云 ECS：旧版本全量重建部署
#
# 适用：
#   - 服务器上已有旧版 BidOps；
#   - Demo 阶段，不需要保留旧数据库和附件；
#   - 已上传 bidops-deploy.tar.gz；
#   - 系统依赖允许重新安装 / 补齐。
#
# 用法：
#   sudo bash scripts/deploy-aliyun-clean.sh /opt/bidops-deploy.tar.gz
#
# 默认行为：
#   - 保留旧 .env（DeepSeek Key、爬虫账号等）；
#   - 保留 .data 中的爬虫登录态；
#   - 清空数据库并重建表结构；
#   - 清空共享存储中的历史附件；
#   - 重建最小登录账号：demo / manager / bidlead，默认密码 demo123。
#
# 可选环境变量：
#   BASELINE_PASSWORD=自定义密码
#   RESET_CRAWLER_STATE=yes      连爬虫登录态一起清空
#   RESET_STORAGE=no             保留历史附件
#   MYSQL_MODE=existing          数据库已安装时使用
#   DOMAIN=your.domain.com
#   APP_NAME=bidops
#   APP_DIR=/opt/bidops
#   DATA_DIR=/data/bidops-storage
#   INSTALL_CRAWLER=yes          额外安装 xvfb（默认 install_browser_deps 已装）
#   INSTALL_AI_WORKER=yes|no
# ============================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARBALL="${1:-${TARBALL:-/opt/bidops-deploy.tar.gz}}"

if [ "$(id -u)" -ne 0 ]; then
  echo "请使用 sudo 或 root 运行：sudo bash $0 $TARBALL" >&2
  exit 1
fi
if [ ! -f "$TARBALL" ]; then
  echo "找不到部署包：$TARBALL" >&2
  echo "请先上传 bidops-deploy.tar.gz，或传入实际路径。" >&2
  exit 1
fi
if [ ! -f "$SCRIPT_DIR/deploy-aliyun.sh" ]; then
  echo "缺少 $SCRIPT_DIR/deploy-aliyun.sh，请完整解压部署包。" >&2
  exit 1
fi

export TARBALL
export CLEAN_DEPLOY=yes
export SKIP_REPO=no

echo "============================================================"
echo "BidOps 全量重建部署"
echo "部署包：$TARBALL"
echo "应用目录：${APP_DIR:-/opt/bidops}"
echo "数据目录：${DATA_DIR:-/data/bidops-storage}"
echo "数据库：${DB_NAME:-bidops}"
echo "旧数据库和附件会被清空；旧 .env 默认保留。"
echo "============================================================"

exec bash "$SCRIPT_DIR/deploy-aliyun.sh"
