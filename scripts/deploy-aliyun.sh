#!/usr/bin/env bash
# ============================================================
# BidOps 阿里云 ECS 一键部署脚本
#
# 适用：
#   - Ubuntu 22.04 / 24.04
#   - Alibaba Cloud Linux 3 / RHEL 9（需能安装 mysql-server）
#
# 用法：
#   sudo bash scripts/deploy-aliyun.sh
#
# 可选环境变量：
#   APP_DIR=/opt/bidops
#   APP_USER=bidops
#   DATA_DIR=/data/bidops-storage
#   DB_NAME=bidops DB_USER=bidops DB_PASSWORD=（不填自动生成）
#   DOMAIN=your.domain.com（不填则用 _ 默认站点）
#   MYSQL_MODE=install|existing（默认 install）
#   INSTALL_CRAWLER=yes|no（默认 no）
#   INSTALL_AI_WORKER=yes|no（默认 yes）
#   SKIP_REPO=yes|no（默认 no；本地打包上传时设为 yes，跳过 GitHub）
#   PORT=3000
#
# 说明：
#   - 脚本只负责安装、构建和托管，不会自动打开阿里云安全组；
#   - 请在安全组放行 80/443，不要放行 3306；
#   - .env 由脚本生成，AI Key / 爬虫账号请在部署后补填。
# ============================================================
set -euo pipefail

APP_NAME="${APP_NAME:-bidops}"
APP_DIR="${APP_DIR:-/opt/bidops}"
APP_USER="${APP_USER:-bidops}"
REPO_URL="${REPO_URL:-https://github.com/sunsun314/yuantuoda.git}"
BRANCH="${BRANCH:-main}"
DATA_DIR="${DATA_DIR:-/data/bidops-storage}"
DB_NAME="${DB_NAME:-bidops}"
DB_USER="${DB_USER:-bidops}"
if [ -z "${DB_PASSWORD:-}" ] && [ -f "${APP_DIR}/.env" ]; then
  DB_PASSWORD="$(grep -oE 'mysql://[^:]+:[^@]+@' "${APP_DIR}/.env" | head -1 | sed -E 's#mysql://[^:]+:##; s#@$##' || true)"
fi
DB_PASSWORD="${DB_PASSWORD:-$(openssl rand -hex 16 2>/dev/null || date +%s%N)}"
DOMAIN="${DOMAIN:-_}"
MYSQL_MODE="${MYSQL_MODE:-install}"
INSTALL_CRAWLER="${INSTALL_CRAWLER:-no}"
INSTALL_AI_WORKER="${INSTALL_AI_WORKER:-yes}"
SKIP_REPO="${SKIP_REPO:-no}"
PORT="${PORT:-3000}"
NODE_MAJOR="${NODE_MAJOR:-22}"

log() { printf '\n\033[1;34m[%s] %s\033[0m\n' "$(date +%H:%M:%S)" "$*"; }
warn() { printf '\n\033[1;33m[warn] %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31m[error] %s\033[0m\n' "$*" >&2; exit 1; }

require_root() {
  [ "$(id -u)" -eq 0 ] || die "请使用 sudo 或 root 运行：sudo bash scripts/deploy-aliyun.sh"
}

detect_os() {
  if command -v apt-get >/dev/null 2>&1; then
    OS_FAMILY="debian"
  elif command -v dnf >/dev/null 2>&1; then
    OS_FAMILY="rhel"
  elif command -v yum >/dev/null 2>&1; then
    OS_FAMILY="rhel"
  else
    die "仅支持 apt / dnf / yum 系统"
  fi
  log "系统类型：$OS_FAMILY"
}

ensure_app_user() {
  if ! id -u "$APP_USER" >/dev/null 2>&1; then
    log "创建系统用户 $APP_USER"
    if command -v useradd >/dev/null 2>&1; then
      useradd --system --no-create-home --home-dir "$APP_DIR" --shell /bin/bash "$APP_USER" 2>/dev/null || \
        useradd --system --home "$APP_DIR" --shell /bin/bash "$APP_USER"
    else
      die "找不到 useradd"
    fi
  fi
}

run_as_app() {
  if command -v runuser >/dev/null 2>&1; then
    runuser -u "$APP_USER" -- bash -lc "$*"
  else
    sudo -u "$APP_USER" bash -lc "$*"
  fi
}

install_node() {
  local current=""
  if command -v node >/dev/null 2>&1; then
    current="$(node -v | sed 's/^v//' | cut -d. -f1)"
  fi
  if [ -n "$current" ] && [ "$current" -ge "$NODE_MAJOR" ] 2>/dev/null; then
    log "Node.js 已满足：$(node -v)"
    return
  fi

  log "安装 Node.js ${NODE_MAJOR}.x"
  if [ "$OS_FAMILY" = "debian" ]; then
    curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
    apt-get install -y nodejs
  else
    curl -fsSL "https://rpm.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
    dnf install -y nodejs
  fi
  node -v
  npm -v
}

install_packages() {
  log "安装系统依赖"
  if [ "$OS_FAMILY" = "debian" ]; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -y
    apt-get install -y curl ca-certificates git nginx build-essential openssl
    if [ "$MYSQL_MODE" = "install" ]; then
      apt-get install -y mysql-server
    fi
    if [ "$INSTALL_CRAWLER" = "yes" ]; then
      apt-get install -y xvfb
    fi
  else
    dnf install -y curl ca-certificates git nginx gcc gcc-c++ make openssl
    if [ "$MYSQL_MODE" = "install" ]; then
      dnf install -y mysql-server || \
        die "无法安装 mysql-server；请手动安装 MySQL 8.4，然后使用 MYSQL_MODE=existing 重跑"
    fi
    if [ "$INSTALL_CRAWLER" = "yes" ]; then
      dnf install -y xorg-x11-server-Xvfb
    fi
  fi

  install_node
}

start_mysql() {
  if [ "$MYSQL_MODE" = "install" ]; then
    systemctl enable --now mysql 2>/dev/null || \
      systemctl enable --now mysqld 2>/dev/null || true
  fi
  if systemctl is-active --quiet mysql 2>/dev/null; then
    MYSQL_SERVICE="mysql"
  elif systemctl is-active --quiet mysqld 2>/dev/null; then
    MYSQL_SERVICE="mysqld"
  else
    die "MySQL 未运行，请先启动 MySQL"
  fi
  log "MySQL 服务：$MYSQL_SERVICE"
}

configure_mysql_bind() {
  [ "$MYSQL_MODE" = "install" ] || return
  log "限制 MySQL 只监听 127.0.0.1"
  if [ "$OS_FAMILY" = "debian" ]; then
    mkdir -p /etc/mysql/mysql.conf.d
    printf '[mysqld]\nbind-address=127.0.0.1\n' > /etc/mysql/mysql.conf.d/99-bidops.cnf
  else
    mkdir -p /etc/my.cnf.d
    printf '[mysqld]\nbind-address=127.0.0.1\n' > /etc/my.cnf.d/99-bidops.cnf
  fi
  systemctl restart "$MYSQL_SERVICE"
  for _ in $(seq 1 30); do
    if mysql_root -e "SELECT 1" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  warn "MySQL 重启后连接检查未通过，将继续后续步骤"
}

mysql_root() {
  if [ -n "${MYSQL_ROOT_PASSWORD:-}" ]; then
    MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot "$@"
  else
    mysql -uroot "$@"
  fi
}

setup_database() {
  log "创建数据库与用户"
  [[ "$DB_PASSWORD" =~ ^[A-Za-z0-9_-]+$ ]] || die "DB_PASSWORD 只能包含字母、数字、下划线、短横线"
  if ! mysql_root -e "SELECT 1" >/dev/null 2>&1; then
    die "无法以 root 连接 MySQL；请设置 MYSQL_ROOT_PASSWORD=... 后重跑"
  fi
  mysql_root <<SQL
CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${DB_PASSWORD}';
ALTER USER '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${DB_PASSWORD}';
CREATE USER IF NOT EXISTS '${DB_USER}'@'localhost' IDENTIFIED BY '${DB_PASSWORD}';
ALTER USER '${DB_USER}'@'localhost' IDENTIFIED BY '${DB_PASSWORD}';
GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO '${DB_USER}'@'127.0.0.1';
GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO '${DB_USER}'@'localhost';
FLUSH PRIVILEGES;
SQL

  MYSQL_PWD="$DB_PASSWORD" mysql -h 127.0.0.1 -u "$DB_USER" -e "SELECT 1" "$DB_NAME" >/dev/null
  log "数据库连接测试通过"
}

prepare_storage() {
  log "准备文件存储目录：$DATA_DIR"
  mkdir -p "$DATA_DIR"
  if ! findmnt -T "$DATA_DIR" >/dev/null 2>&1; then
    warn "$DATA_DIR 可能不在独立数据盘上，请确认数据盘已挂载到 /data"
  fi
  chown -R "$APP_USER:$APP_USER" "$DATA_DIR"
  chmod 750 "$DATA_DIR"
}

checkout_repo() {
  if [ "$SKIP_REPO" = "yes" ]; then
    log "SKIP_REPO=yes：使用 $APP_DIR 现有代码，跳过 GitHub"
    [ -f "$APP_DIR/package.json" ] || die "$APP_DIR 下没有 package.json，请确认代码已上传"
    chown -R "$APP_USER:$APP_USER" "$APP_DIR"
    return
  fi

  log "拉取项目代码"
  if [ -d "$APP_DIR/.git" ]; then
    run_as_app "cd '$APP_DIR' && git fetch origin '$BRANCH' && git checkout '$BRANCH' && git pull --ff-only origin '$BRANCH'"
  else
    if [ -e "$APP_DIR" ] && [ -n "$(ls -A "$APP_DIR" 2>/dev/null || true)" ]; then
      die "$APP_DIR 已存在且不是 git 仓库；请换 APP_DIR 或先移走内容"
    fi
    mkdir -p "$APP_DIR"
    git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
  fi
  chown -R "$APP_USER:$APP_USER" "$APP_DIR"
}

set_env_value() {
  local key="$1" value="$2" escaped
  case "$value" in
    *'"'*) die "环境变量 $key 不能包含双引号；请部署后手动写入 .env" ;;
  esac
  escaped="${value//\\/\\\\}"
  escaped="${escaped//&/\\&}"
  escaped="${escaped//|/\\|}"
  if grep -q "^${key}=" "$APP_DIR/.env"; then
    sed -i "s|^${key}=.*|${key}=\"${escaped}\"|" "$APP_DIR/.env"
  else
    printf '%s="%s"\n' "$key" "$value" >> "$APP_DIR/.env"
  fi
}

write_env() {
  log "生成 .env"
  if [ -f "$APP_DIR/.env" ]; then
    warn "$APP_DIR/.env 已存在，保留现有配置（数据库连接仍会更新）"
  else
    cp "$APP_DIR/.env.example" "$APP_DIR/.env"
  fi

  local db_url="mysql://${DB_USER}:${DB_PASSWORD}@127.0.0.1:3306/${DB_NAME}?connection_limit=10&pool_timeout=20"
  set_env_value "DATABASE_URL" "$db_url"
  set_env_value "BIDOPS_STORAGE_DIR" "$DATA_DIR"

  [ -n "${DEEPSEEK_API_KEY:-}" ] && set_env_value "DEEPSEEK_API_KEY" "$DEEPSEEK_API_KEY"
  [ -n "${CRECGEC_USERNAME:-}" ] && set_env_value "CRECGEC_USERNAME" "$CRECGEC_USERNAME"
  [ -n "${CRECGEC_PASSWORD:-}" ] && set_env_value "CRECGEC_PASSWORD" "$CRECGEC_PASSWORD"

  chown "$APP_USER:$APP_USER" "$APP_DIR/.env"
  chmod 600 "$APP_DIR/.env"
}

install_and_build() {
  log "安装依赖"
  run_as_app "cd '$APP_DIR' && npm ci"

  log "生成 Prisma Client"
  run_as_app "cd '$APP_DIR' && npx prisma generate"

  log "同步数据库表结构"
  run_as_app "cd '$APP_DIR' && npx prisma db push"

  log "跳过演示数据（业务数据由爬虫采集或页面录入）"

  log "构建 Next.js"
  run_as_app "cd '$APP_DIR' && npm run build"
}

install_service() {
  log "安装 systemd 服务"
  local npm_bin
  npm_bin="$(command -v npm)"

  cat >"/etc/systemd/system/${APP_NAME}.service" <<EOF
[Unit]
Description=BidOps Next.js
After=network.target ${MYSQL_SERVICE}.service

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${APP_DIR}/.env
Environment=NODE_ENV=production
Environment=PORT=${PORT}
ExecStart=${npm_bin} run start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable --now "$APP_NAME"
  log "应用服务已启动：$APP_NAME"
}

install_nginx() {
  log "配置 Nginx"
  cat >"/etc/nginx/conf.d/${APP_NAME}.conf" <<EOF
server {
    listen 80;
    server_name ${DOMAIN};

    client_max_body_size 30m;

    location / {
        proxy_pass http://127.0.0.1:${PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF

  nginx -t
  systemctl enable --now nginx
  systemctl reload nginx
  log "Nginx 已配置"
}

install_ai_worker() {
  [ "$INSTALL_AI_WORKER" = "yes" ] || return
  log "安装 AI worker 服务"
  local npm_bin
  npm_bin="$(command -v npm)"

  cat >"/etc/systemd/system/${APP_NAME}-ai-worker.service" <<EOF
[Unit]
Description=BidOps AI Worker
After=network.target ${MYSQL_SERVICE}.service

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${APP_DIR}/.env
Environment=NODE_ENV=production
ExecStart=${npm_bin} run ai:worker
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOF

  systemctl daemon-reload
  systemctl enable --now "${APP_NAME}-ai-worker"
  log "AI worker 已启动"
}

install_chromium_deps() {
  if (cd "$APP_DIR" && npx playwright install-deps chromium); then
    return 0
  fi

  warn "Playwright 自动安装系统依赖失败，尝试手动安装常用库"
  if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y \
      libatk1.0-0t64 libatk-bridge2.0-0t64 libatspi2.0-0t64 libcups2t64 \
      libnss3 libnspr4 libdrm2 libgbm1 libxcomposite1 libxdamage1 \
      libxfixes3 libxrandr2 libxkbcommon0 libpango-1.0-0 libcairo2 \
      libasound2t64 >/dev/null 2>&1 || \
    DEBIAN_FRONTEND=noninteractive apt-get install -y \
      libatk1.0-0 libatk-bridge2.0-0 libatspi2.0-0 libcups2 \
      libnss3 libnspr4 libdrm2 libgbm1 libxcomposite1 libxdamage1 \
      libxfixes3 libxrandr2 libxkbcommon0 libpango-1.0-0 libcairo2 \
      libasound2 >/dev/null 2>&1 || \
      warn "手动安装 Chromium 依赖失败，请按 ldd 缺失库逐项安装"
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y atk at-spi2-atk at-spi2-core cups-libs nss nspr \
      libdrm libgbm libXcomposite libXdamage libXfixes libXrandr \
      libxkbcommon pango cairo alsa-lib >/dev/null 2>&1 || \
      warn "手动安装 Chromium 依赖失败，请按 ldd 缺失库逐项安装"
  fi
}

install_browser_deps() {
  log "安装 Chromium 系统依赖（报价 PDF 与爬虫共用）"
  install_chromium_deps
  log "安装 Chromium 浏览器"
  run_as_app "cd '$APP_DIR' && npx playwright install chromium chromium-headless-shell"

  if ! command -v xvfb-run >/dev/null 2>&1; then
    log "安装 xvfb（无桌面环境运行人工登录爬虫）"
    if [ "$OS_FAMILY" = "debian" ]; then
      apt-get install -y xvfb || warn "xvfb 安装失败，crecgec 爬虫需手动处理"
    else
      dnf install -y xorg-x11-server-Xvfb || warn "xvfb 安装失败，crecgec 爬虫需手动处理"
    fi
  fi

  log "安装中文字体（PDF 渲染）"
  if [ "$OS_FAMILY" = "debian" ]; then
    apt-get install -y fonts-noto-cjk || \
      warn "中文字体安装失败，报价 PDF 可能显示方块"
  else
    dnf install -y google-noto-sans-cjk-fonts || \
      dnf install -y wqy-microhei-fonts || \
      warn "中文字体安装失败，报价 PDF 可能显示方块"
  fi
}

install_docx_runtime() {
  log "安装 Word 模板渲染依赖（LibreOffice + python-docx）"
  if [ "$OS_FAMILY" = "debian" ]; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y libreoffice-writer python3-venv python3-pip fonts-noto-cjk || \
      warn "LibreOffice / 中文字体安装失败，原版式生成会回退 HTML"
  else
    dnf install -y libreoffice-writer python3-pip || \
      dnf install -y libreoffice || \
      warn "LibreOffice 安装失败，原版式生成会回退 HTML"
    dnf install -y google-noto-sans-cjk-fonts || \
      dnf install -y wqy-microhei-fonts || \
      warn "中文字体安装失败"
    dnf install -y google-noto-serif-cjk-fonts >/dev/null 2>&1 || true
  fi

  if ! command -v soffice >/dev/null 2>&1 && [ ! -x /usr/bin/soffice ]; then
    warn "未找到 soffice，原版式生成会回退 HTML 模板"
  fi

  log "创建 python-docx 虚拟环境（$DATA_DIR/.venv-docx）"
  mkdir -p "$DATA_DIR"
  chown -R "$APP_USER:$APP_USER" "$DATA_DIR"
  if ! run_as_app "cd '$APP_DIR' && python3 -m venv '$DATA_DIR/.venv-docx' && '$DATA_DIR/.venv-docx/bin/pip' install --quiet --upgrade pip && '$DATA_DIR/.venv-docx/bin/pip' install --quiet -r scripts/document/requirements.txt"; then
    warn "python-docx 安装失败，原版式生成会回退 HTML 模板"
  fi
  chown -R "$APP_USER:$APP_USER" "$DATA_DIR/.venv-docx" 2>/dev/null || true
}

install_crawler_deps() {
  [ "$INSTALL_CRAWLER" = "yes" ] || return
  warn "中铁鲁班爬虫首次仍需人工登录："
  warn "  cd $APP_DIR && xvfb-run -a npm run crawler:login"
  warn "登录后可用 cron 调度："
  warn "  */30 * * * * cd $APP_DIR && xvfb-run -a npm run crawler:crecgec >> /var/log/bidops-crawler.log 2>&1"
}

print_summary() {
  local public_ip="" domain_summary=""
  public_ip="$(curl -fsS --max-time 3 https://api.ipify.org 2>/dev/null || true)"
  [ -n "$public_ip" ] || public_ip="<ECS 公网 IP>"
  if [ "$DOMAIN" != "_" ]; then
    domain_summary="  域名：http://${DOMAIN}/"
  fi

  cat <<EOF

============================================================
部署完成
============================================================
应用目录：${APP_DIR}
存储目录：${DATA_DIR}
数据库：  ${DB_NAME}
数据库用户：${DB_USER}
数据库密码：见 ${APP_DIR}/.env

访问地址：
  http://${public_ip}/
${domain_summary}

服务管理：
  systemctl status ${APP_NAME}
  systemctl restart ${APP_NAME}
  journalctl -u ${APP_NAME} -f

后续必须做：
  1. 在阿里云安全组放行 80/443，不要放行 3306；
  2. 编辑 ${APP_DIR}/.env 填写 DEEPSEEK_API_KEY / 爬虫账号；
  3. 如需 HTTPS，安装 certbot 并配置证书；
  4. 爬虫账号在「管理智能仓 → 爬虫管理」中维护。
  5. 确认 ${DATA_DIR} 在独立数据盘上，并配置备份。
============================================================
EOF
}

main() {
  require_root
  detect_os
  ensure_app_user
  install_packages
  start_mysql
  configure_mysql_bind
  setup_database
  prepare_storage
  checkout_repo
  write_env
  install_and_build
  install_browser_deps
  install_docx_runtime
  install_service
  install_nginx
  install_ai_worker
  install_crawler_deps
  print_summary
}

main "$@"
