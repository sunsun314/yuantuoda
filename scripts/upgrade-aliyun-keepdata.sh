#!/usr/bin/env bash
# ============================================================
# 阿里云 ECS：从 tar 包升级现有版本
#
# 适用：
#   - 服务器已有 /opt/bidops 旧版本；
#   - 本次通过 bidops-deploy.tar.gz 上传代码；
#   - 保留现有 .env、数据库、爬虫会话和共享存储。
#
# 用法：
#   sudo bash scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz
#
# 可选环境变量：
#   APP_DIR=/opt/bidops
#   APP_USER=bidops
#   PORT=3000
#   DATA_DIR=/data/bidops-storage
#   BACKUP_ROOT=/opt/bidops-backups
#   SKIP_DB_BACKUP=yes
#   SKIP_BROWSER_INSTALL=yes       跳过全部 Chromium 安装
#   SKIP_BROWSER_DEPS=yes          跳过 Chromium 系统依赖安装
#   FORCE_BROWSER_DEPS=yes         强制重新安装 Chromium 系统依赖
# ============================================================
set -euo pipefail

APP_NAME="${APP_NAME:-bidops}"
APP_DIR="${APP_DIR:-/opt/bidops}"
APP_USER="${APP_USER:-bidops}"
PORT="${PORT:-3000}"
DATA_DIR="${DATA_DIR:-/data/bidops-storage}"
BACKUP_ROOT="${BACKUP_ROOT:-/opt/bidops-backups}"
ENV_PLAYWRIGHT_PATH="$(grep -E '^PLAYWRIGHT_BROWSERS_PATH=' "$APP_DIR/.env" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"' || true)"
BROWSER_CACHE_DIR="${PLAYWRIGHT_BROWSERS_PATH:-${ENV_PLAYWRIGHT_PATH:-/opt/bidops-browsers}}"
TARBALL="${1:-/opt/bidops-deploy.tar.gz}"
STAMP="$(date +%Y%m%d-%H%M%S)"
STAGE="${APP_DIR}-release-${STAMP}"
BACKUP="${APP_DIR}.bak-${STAMP}"

log() { printf '\n\033[1;34m[%s] %s\033[0m\n' "$(date +%H:%M:%S)" "$*"; }
warn() { printf '\n\033[1;33m[warn] %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31m[error] %s\033[0m\n' "$*" >&2; exit 1; }

run_as_app() {
  if command -v runuser >/dev/null 2>&1; then
    runuser -u "$APP_USER" -- bash -lc "$*"
  else
    sudo -u "$APP_USER" bash -lc "$*"
  fi
}

ensure_env_value() {
  local file="$1" key="$2" value="$3" escaped
  [ -f "$file" ] || touch "$file"
  escaped="${value//\\/\\\\}"
  escaped="${escaped//&/\\&}"
  escaped="${escaped//|/\\|}"
  if grep -q "^${key}=" "$file"; then
    sed -i "s|^${key}=.*|${key}=\"${escaped}\"|" "$file"
  else
    printf '%s="%s"\n' "$key" "$value" >> "$file"
  fi
}


install_crawler_scheduler() {
  log "安装爬虫定时调度器（systemd timer）"
  local npm_bin
  npm_bin="$(command -v npm)"
  cat >"/etc/systemd/system/${APP_NAME}-crawler.service" <<EOF
[Unit]
Description=BidOps Crawler Scheduler
After=network.target

[Service]
Type=oneshot
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${APP_DIR}/.env
Environment=NODE_ENV=production
ExecStart=${npm_bin} run crawler:scheduler
TimeoutStartSec=120
KillMode=process
EOF
  cat >"/etc/systemd/system/${APP_NAME}-crawler.timer" <<EOF
[Unit]
Description=BidOps Crawler Scheduler Timer

[Timer]
OnCalendar=*-*-* *:*:00
AccuracySec=10s
Persistent=true
Unit=${APP_NAME}-crawler.service

[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload
  systemctl enable "${APP_NAME}-crawler.timer"
  systemctl restart "${APP_NAME}-crawler.timer"
}

install_chromium_deps() {
  local dir="$1"
  if (cd "$dir" && npx playwright install-deps chromium); then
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

[ "$(id -u)" -eq 0 ] || die "请使用 sudo 或 root 运行"
[ -f "$TARBALL" ] || die "找不到升级包：$TARBALL"
[ -d "$APP_DIR" ] || die "找不到旧版本目录：$APP_DIR"
[ -f "$APP_DIR/.env" ] || die "旧版本缺少 .env：$APP_DIR/.env"
command -v npm >/dev/null 2>&1 || die "未找到 npm，请确认 Node 已安装"

if ! id -u "$APP_USER" >/dev/null 2>&1; then
  log "创建系统用户 $APP_USER"
  if command -v useradd >/dev/null 2>&1; then
    useradd --system --no-create-home --home-dir "$APP_DIR" --shell /bin/bash "$APP_USER" 2>/dev/null || \
      useradd --system --home "$APP_DIR" --shell /bin/bash "$APP_USER"
  else
    die "找不到 useradd，无法创建 $APP_USER"
  fi
fi

if ! systemctl cat "${APP_NAME}.service" >/dev/null 2>&1; then
  die "未找到 systemd 服务 ${APP_NAME}.service。
当前脚本要求旧版本由 scripts/deploy-aliyun.sh 以 systemd 方式安装。
如旧服务名不同，请用 APP_NAME=旧服务名 重试，例如：
  sudo APP_NAME=bidops-demo bash scripts/upgrade-aliyun.sh $TARBALL
可用下面命令查看现有服务：
  systemctl list-units --type=service | grep -i bidops"
fi

log "升级包：$TARBALL"
log "旧版本：$APP_DIR"
log "临时版本：$STAGE"

mkdir -p "$BACKUP_ROOT"

# ------------------------------------------------------------
# 1. 数据库备份与升级前检查
# ------------------------------------------------------------
DB_BACKUP=""
DB_HOST=""
DB_PORT=""
DB_USER=""
DB_PASS=""
DB_NAME=""

parse_db_url() {
  local url line
  line="$(grep -E '^DATABASE_URL=' "$APP_DIR/.env" | tail -1 || true)"
  [ -n "$line" ] || die ".env 中未找到 DATABASE_URL"
  url="${line#DATABASE_URL=}"
  url="${url%\"}"
  url="${url#\"}"
  url="${url#mysql://}"

  local creds hostpart hostport
  creds="${url%%@*}"
  hostpart="${url#*@}"
  DB_USER="${creds%%:*}"
  DB_PASS="${creds#*:}"
  hostport="${hostpart%%/*}"
  DB_NAME="${hostpart#*/}"
  DB_NAME="${DB_NAME%%\?*}"
  DB_HOST="${hostport%%:*}"
  DB_PORT="${hostport#*:}"
  if [ "$DB_PORT" = "$DB_HOST" ]; then
    DB_PORT=3306
  fi
  return 0
}

parse_db_url

backup_database() {
  if [ "${SKIP_DB_BACKUP:-no}" = "yes" ]; then
    warn "SKIP_DB_BACKUP=yes，跳过数据库备份"
    return
  fi

  DB_BACKUP="${BACKUP_ROOT}/bidops-db-${STAMP}.sql.gz"
  log "备份数据库到 $DB_BACKUP"
  if ! MYSQL_PWD="$DB_PASS" mysqldump \
    --single-transaction --quick --no-tablespaces \
    -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" "$DB_NAME" | gzip >"$DB_BACKUP"; then
    rm -f "$DB_BACKUP"
    die "数据库备份失败；如确认无需备份，可设置 SKIP_DB_BACKUP=yes 重试"
  fi
  log "数据库备份完成"
}

# supplier.name 本次新增唯一约束；旧库若有重名，db push 会失败，
# 因此在切换代码前先检查并给出处理办法。
check_supplier_duplicates() {
  command -v mysql >/dev/null 2>&1 || {
    warn "未找到 mysql 客户端，跳过供应商重名检查"
    return
  }

  local table_count duplicates
  table_count="$(MYSQL_PWD="$DB_PASS" mysql -N -B -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" "$DB_NAME" \
    -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='${DB_NAME}' AND table_name='Supplier';" 2>/dev/null || true)"
  if [ "${table_count:-0}" != "1" ]; then
    warn "未检测到 Supplier 表，跳过供应商重名检查"
    return
  fi

  duplicates="$(MYSQL_PWD="$DB_PASS" mysql -N -B -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" "$DB_NAME" \
    -e "SELECT COUNT(*) FROM (SELECT name FROM Supplier GROUP BY name HAVING COUNT(*) > 1) t;" 2>/dev/null || true)"
  if [ -n "${duplicates:-}" ] && [ "$duplicates" != "0" ]; then
    die "检测到 ${duplicates} 组重名供应商，无法直接新增 supplier.name 唯一约束。
请先在数据库执行下面 SQL 查看，并人工合并或改名后重试：
  SELECT name, COUNT(*) AS c, GROUP_CONCAT(id) AS ids
  FROM Supplier GROUP BY name HAVING c > 1;
升级前已备份数据库，可直接回滚。"
  fi
  log "供应商重名检查通过"
}

backup_database
check_supplier_duplicates


# ------------------------------------------------------------
# 2. 代码与 .env 备份
# ------------------------------------------------------------
log "备份旧代码与环境变量"
tar -czf "${BACKUP_ROOT}/app-${STAMP}.tar.gz" \
  -C "$APP_DIR" \
  --exclude='./node_modules' \
  --exclude='./.next' \
  --exclude='./.env' \
  --exclude='./.data' \
  --exclude='./storage' \
  . || warn "旧代码备份失败，请手动确认"

cp -a "$APP_DIR/.env" "${BACKUP_ROOT}/env-${STAMP}"
chmod 600 "${BACKUP_ROOT}/env-${STAMP}"

# ------------------------------------------------------------
# 3. 解压新版本到临时目录
# ------------------------------------------------------------
log "解压新版本"
rm -rf "$STAGE"
mkdir -p "$STAGE"
tar -xzf "$TARBALL" -C "$STAGE"

cp -a "$APP_DIR/.env" "$STAGE/.env"
chmod 600 "$STAGE/.env"

# 保留爬虫会话/调试数据；共享存储应位于 DATA_DIR，但如果旧版本用了本地 storage，也一并保留
if [ -d "$APP_DIR/.data" ]; then
  cp -a "$APP_DIR/.data" "$STAGE/.data"
fi
if [ -d "$APP_DIR/storage" ]; then
  cp -a "$APP_DIR/storage" "$STAGE/storage" || warn "旧 storage 复制失败，请检查"
fi
# 复用旧版本已安装的 Playwright 浏览器缓存到数据盘持久目录，避免升级切换目录后丢失
if [ -d "$APP_DIR/.cache/ms-playwright" ]; then
  mkdir -p "$BROWSER_CACHE_DIR"
  cp -a "$APP_DIR/.cache/ms-playwright/." "$BROWSER_CACHE_DIR/" 2>/dev/null || \
    warn "旧 Playwright 浏览器缓存复制失败，稍后将重新安装"
fi
ensure_env_value "$STAGE/.env" PLAYWRIGHT_BROWSERS_PATH "$BROWSER_CACHE_DIR"

chown -R "$APP_USER:$APP_USER" "$STAGE"

# ------------------------------------------------------------
# 4. 安装依赖、同步数据库、构建
# ------------------------------------------------------------
log "安装依赖"
run_as_app "cd '$STAGE' && npm ci"

log "生成 Prisma Client"
run_as_app "cd '$STAGE' && npx prisma generate"

log "同步数据库结构（--accept-data-loss）"
run_as_app "cd '$STAGE' && npx prisma db push --accept-data-loss"

log "构建 Next.js"
run_as_app "cd '$STAGE' && npm run build"

# 共享存储目录
if [ -n "${DATA_DIR:-}" ]; then
  mkdir -p "$DATA_DIR"
  chown -R "$APP_USER:$APP_USER" "$DATA_DIR"
fi

# Chromium（PDF / 爬虫）
if [ "${SKIP_BROWSER_INSTALL:-no}" != "yes" ]; then
  log "安装 Chromium 系统依赖与浏览器（可能较慢）"
  DEPS_MARKER="/var/lib/${APP_NAME}-playwright-deps.ok"
  if [ "${FORCE_BROWSER_DEPS:-no}" != "yes" ] && [ -f "$DEPS_MARKER" ]; then
    log "检测到 Chromium 系统依赖已安装，跳过 install-deps（如需重装：FORCE_BROWSER_DEPS=yes）"
  elif [ "${SKIP_BROWSER_DEPS:-no}" = "yes" ]; then
    log "SKIP_BROWSER_DEPS=yes，跳过 Chromium 系统依赖安装"
  else
    if install_chromium_deps "$STAGE"; then
      mkdir -p "$(dirname "$DEPS_MARKER")" 2>/dev/null || true
      touch "$DEPS_MARKER" 2>/dev/null || true
    fi
  fi
  mkdir -p "$BROWSER_CACHE_DIR"
  chown -R "$APP_USER:$APP_USER" "$BROWSER_CACHE_DIR" 2>/dev/null || true
  run_as_app "cd '$STAGE' && HOME='$STAGE' PLAYWRIGHT_BROWSERS_PATH='$BROWSER_CACHE_DIR' npx playwright install chromium chromium-headless-shell" || \
    warn "Chromium 浏览器安装失败，报价 PDF 可能不可用"

  if command -v apt-get >/dev/null 2>&1; then
    DEBIAN_FRONTEND=noninteractive apt-get install -y fonts-noto-cjk >/dev/null 2>&1 || \
      warn "中文字体安装失败"
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y google-noto-sans-cjk-fonts >/dev/null 2>&1 || \
      dnf install -y wqy-microhei-fonts >/dev/null 2>&1 || \
      warn "中文字体安装失败"
  fi
fi

# ------------------------------------------------------------
# 5. 停服务、切换目录
# ------------------------------------------------------------
log "停止服务"
systemctl stop "${APP_NAME}-crawler.timer" 2>/dev/null || true
systemctl stop "$APP_NAME" 2>/dev/null || true
systemctl stop "${APP_NAME}-ai-worker" 2>/dev/null || true

log "切换代码目录"
mv "$APP_DIR" "$BACKUP"
mv "$STAGE" "$APP_DIR"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

# Word 模板渲染依赖：LibreOffice + python-docx + Noto CJK 字体
log "检查 Word 模板渲染依赖"
if command -v apt-get >/dev/null 2>&1; then
  DEBIAN_FRONTEND=noninteractive apt-get install -y libreoffice-writer python3-venv fonts-noto-cjk >/dev/null 2>&1 || \
    warn "LibreOffice / 中文字体安装失败，原版式生成会回退 HTML"
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y libreoffice-writer python3-pip >/dev/null 2>&1 || \
    dnf install -y libreoffice >/dev/null 2>&1 || \
    warn "LibreOffice 安装失败，原版式生成会回退 HTML"
  dnf install -y google-noto-sans-cjk-fonts >/dev/null 2>&1 || true
  dnf install -y google-noto-serif-cjk-fonts >/dev/null 2>&1 || true
fi
mkdir -p "$DATA_DIR"
chown -R "$APP_USER:$APP_USER" "$DATA_DIR"
if ! run_as_app "cd '$APP_DIR' && python3 -m venv '$DATA_DIR/.venv-docx' && '$DATA_DIR/.venv-docx/bin/pip' install --quiet --upgrade pip && '$DATA_DIR/.venv-docx/bin/pip' install --quiet -r scripts/document/requirements.txt"; then
  warn "python-docx 安装失败，原版式生成会回退 HTML"
fi
chown -R "$APP_USER:$APP_USER" "$DATA_DIR/.venv-docx" 2>/dev/null || true

# ------------------------------------------------------------
# 6. 启动与健康检查
# ------------------------------------------------------------
log "启动服务"
systemctl daemon-reload
systemctl start "$APP_NAME"
if systemctl cat "${APP_NAME}-ai-worker.service" >/dev/null 2>&1; then
  systemctl start "${APP_NAME}-ai-worker"
else
  warn "未发现 ${APP_NAME}-ai-worker 服务；如需要 PDF 自动解析，请重新运行 deploy-aliyun.sh"
fi
nginx -t >/dev/null 2>&1 && systemctl reload nginx || warn "Nginx 检查/重载失败"

healthy="no"
for _ in $(seq 1 30); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/" || true)"
  if [ "$code" = "200" ] || [ "$code" = "307" ]; then
    healthy="yes"
    break
  fi
  sleep 2
done

if [ "$healthy" = "yes" ]; then
  install_crawler_scheduler
  log "升级完成，应用已正常响应"
  echo
  echo "备份位置："
  echo "  旧代码：$BACKUP"
  echo "  旧代码压缩包：${BACKUP_ROOT}/app-${STAMP}.tar.gz"
  echo "  环境变量：${BACKUP_ROOT}/env-${STAMP}"
  [ -n "$DB_BACKUP" ] && echo "  数据库：$DB_BACKUP"
  echo
  echo "查看日志：journalctl -u ${APP_NAME} -f"
  exit 0
fi

# ------------------------------------------------------------
# 7. 自动回滚代码（数据库需手动恢复）
# ------------------------------------------------------------
warn "新版本健康检查失败，开始回滚代码"
systemctl stop "$APP_NAME" 2>/dev/null || true
systemctl stop "${APP_NAME}-ai-worker" 2>/dev/null || true
mv "$APP_DIR" "${APP_DIR}.failed-${STAMP}"
mv "$BACKUP" "$APP_DIR"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
systemctl start "$APP_NAME" 2>/dev/null || true
if systemctl cat "${APP_NAME}-ai-worker.service" >/dev/null 2>&1; then
  systemctl start "${APP_NAME}-ai-worker" 2>/dev/null || true
fi
nginx -t >/dev/null 2>&1 && systemctl reload nginx || true

echo
echo "代码已回滚到旧版本：$APP_DIR"
echo "失败版本保留在：${APP_DIR}.failed-${STAMP}"
[ -n "$DB_BACKUP" ] && echo "如需回滚数据库：gunzip < $DB_BACKUP | mysql -u <user> -p <db>"
echo "请查看日志：journalctl -u ${APP_NAME} -n 100 --no-pager"
exit 1
