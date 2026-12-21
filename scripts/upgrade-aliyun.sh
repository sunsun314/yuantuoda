#!/usr/bin/env bash
# ============================================================
# 阿里云 ECS：全量升级（清空历史数据，直接切到最新版本）
#
# 适用：
#   - 开发/演示环境，明确不需要保留旧数据；
#   - 服务器已有 /opt/bidops 旧版本；
#   - 本次通过 bidops-deploy.tar.gz 上传代码；
#   - 旧库结构可能与新代码不兼容，需要整体重建。
#
# 脚本会：
#   1. 备份旧 .env 和（可选）数据库；
#   2. 在临时目录安装依赖并构建新版本；
#   3. 停止服务后强制重建数据库（所有表和数据清空）；
#   4. 写入最小基础账号（demo / manager / bidlead）；
#   5. 清空共享存储中的历史文件；
#   6. 切换代码目录并启动新版本。
#
# 用法：
#   sudo bash scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz
#
# 可选环境变量：
#   APP_NAME=bidops                 systemd 服务名
#   APP_DIR=/opt/bidops
#   APP_USER=bidops
#   PORT=3000
#   DATA_DIR=/data/bidops-storage
#   BACKUP_ROOT=/opt/bidops-backups
#   BASELINE_PASSWORD=demo123        初始化账号密码
#   RESET_STORAGE=yes                是否清空历史附件（默认 yes）
#   RESET_CRAWLER_STATE=yes          是否清空大企汇登录态（默认 no）
#   DB_BACKUP=yes                    是否在清空前备份数据库（默认 no）
#   SKIP_BROWSER_INSTALL=yes         跳过全部 Chromium 安装
#   SKIP_BROWSER_DEPS=yes            跳过 Chromium 系统依赖安装
#   FORCE_BROWSER_DEPS=yes           强制重新安装 Chromium 系统依赖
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
OLD_CODE="${APP_DIR}.old-${STAMP}"
DB_BACKUP_FILE=""
RESET_STORAGE="${RESET_STORAGE:-yes}"
RESET_CRAWLER_STATE="${RESET_CRAWLER_STATE:-no}"
DB_BACKUP="${DB_BACKUP:-no}"
BASELINE_PASSWORD="${BASELINE_PASSWORD:-demo123}"
SCRIPT_VERSION="2026-12-09.2"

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


restart_services() {
  systemctl start "$APP_NAME" 2>/dev/null || true
  if systemctl cat "${APP_NAME}-ai-worker.service" >/dev/null 2>&1; then
    systemctl start "${APP_NAME}-ai-worker" 2>/dev/null || true
  fi
}

# Playwright 在部分国产/较新系统上无法自动识别发行版，install-deps 会失败；
# 这里补装 Chromium Headless Shell 运行所需的基础库。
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
[[ "$BASELINE_PASSWORD" =~ ^[A-Za-z0-9_-]+$ ]] || die "BASELINE_PASSWORD 只能包含字母、数字、下划线、短横线"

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
如旧服务名不同，请用 APP_NAME=旧服务名 重试，例如：
  sudo APP_NAME=bidops-demo bash scripts/upgrade-aliyun.sh $TARBALL
可用下面命令查看现有服务：
  systemctl list-units --type=service | grep -i bidops"
fi

log "全量升级包：$TARBALL"
log "脚本版本：$SCRIPT_VERSION"
log "旧版本：$APP_DIR"
log "新版本临时目录：$STAGE"
log "升级后：数据库重建、历史附件清空（RESET_STORAGE=$RESET_STORAGE）"

mkdir -p "$BACKUP_ROOT"

# ------------------------------------------------------------
# 1. 解析数据库连接，按需备份
# ------------------------------------------------------------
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

# .env 可能已经把共享存储指向数据盘；以实际配置为准，避免清错目录。
storage_dir_from_env() {
  local line value
  line="$(grep -E '^BIDOPS_STORAGE_DIR=' "$APP_DIR/.env" | tail -1 || true)"
  [ -n "$line" ] || return 0
  value="${line#BIDOPS_STORAGE_DIR=}"
  value="${value%\"}"
  value="${value#\"}"
  [ -n "$value" ] || return 0
  case "$value" in
    /*) DATA_DIR="$value" ;;
    *) DATA_DIR="$APP_DIR/$value" ;;
  esac
  return 0
}

storage_dir_from_env

if [ "$DB_BACKUP" = "yes" ]; then
  command -v mysqldump >/dev/null 2>&1 || die "DB_BACKUP=yes 但未找到 mysqldump"
  DB_BACKUP_FILE="${BACKUP_ROOT}/bidops-db-${STAMP}.sql.gz"
  log "备份旧数据库到 $DB_BACKUP_FILE"
  if ! MYSQL_PWD="$DB_PASS" mysqldump \
    --single-transaction --quick --no-tablespaces \
    -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" "$DB_NAME" | gzip >"$DB_BACKUP_FILE"; then
    rm -f "$DB_BACKUP_FILE"
    die "数据库备份失败；如确认不需要备份，请直接重试（默认 DB_BACKUP=no）"
  fi
else
  warn "DB_BACKUP=no：本次不备份旧数据库，清空后无法恢复"
fi

# ------------------------------------------------------------
# 2. 备份 .env，并在临时目录准备新版本
# ------------------------------------------------------------
log "备份 .env"
cp -a "$APP_DIR/.env" "${BACKUP_ROOT}/env-${STAMP}"
chmod 600 "${BACKUP_ROOT}/env-${STAMP}"

log "解压新版本"
rm -rf "$STAGE"
mkdir -p "$STAGE"
tar -xzf "$TARBALL" -C "$STAGE"

cp -a "$APP_DIR/.env" "$STAGE/.env"
chmod 600 "$STAGE/.env"

if [ "$RESET_CRAWLER_STATE" = "yes" ]; then
  warn "RESET_CRAWLER_STATE=yes：不保留大企汇登录态"
elif [ -d "$APP_DIR/.data" ]; then
  cp -a "$APP_DIR/.data" "$STAGE/.data"
fi

mkdir -p "$STAGE/storage"
# 复用旧版本已安装的 Playwright 浏览器缓存到数据盘持久目录，避免升级切换目录后丢失
if [ -d "$APP_DIR/.cache/ms-playwright" ]; then
  mkdir -p "$BROWSER_CACHE_DIR"
  cp -a "$APP_DIR/.cache/ms-playwright/." "$BROWSER_CACHE_DIR/" 2>/dev/null || \
    warn "旧 Playwright 浏览器缓存复制失败，稍后将重新安装"
fi
ensure_env_value "$STAGE/.env" PLAYWRIGHT_BROWSERS_PATH "$BROWSER_CACHE_DIR"
chown -R "$APP_USER:$APP_USER" "$STAGE"

# ------------------------------------------------------------
# 3. 安装依赖并构建（构建成功后才动数据库和线上服务）
# ------------------------------------------------------------
log "安装依赖"
run_as_app "cd '$STAGE' && npm ci"

log "生成 Prisma Client"
run_as_app "cd '$STAGE' && npx prisma generate"

log "构建 Next.js"
run_as_app "cd '$STAGE' && npm run build"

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
# 4. 停止服务，重建数据库
# ------------------------------------------------------------
log "停止服务"
systemctl stop "${APP_NAME}-crawler.timer" 2>/dev/null || true
systemctl stop "$APP_NAME" 2>/dev/null || true
systemctl stop "${APP_NAME}-ai-worker" 2>/dev/null || true

log "强制重建数据库（清空所有表和数据）"
if ! run_as_app "cd '$STAGE' && npx prisma db push --force-reset --accept-data-loss --skip-generate"; then
  warn "数据库重建失败，尝试恢复旧服务"
  restart_services
  die "数据库重建失败。
请确认 .env 中数据库用户可以 DROP/CREATE 数据库 ${DB_NAME}：
  GRANT ALL PRIVILEGES ON \`${DB_NAME}\`.* TO '<user>'@'127.0.0.1';
旧版本仍保留在：$APP_DIR
新版本已构建完成：$STAGE"
fi

log "写入最小基础账号"
if ! run_as_app \
  "cd '$STAGE' && BASELINE_PASSWORD='$BASELINE_PASSWORD' npx tsx --env-file=.env scripts/seed-baseline.ts"; then
  warn "基础账号写入失败，尝试恢复旧服务"
  restart_services
  die "基础数据初始化失败，请查看上面的错误。
新版本已构建完成：$STAGE
旧版本仍保留在：$APP_DIR"
fi

# ------------------------------------------------------------
# 5. 清空历史附件（可选）
# ------------------------------------------------------------
clear_directory_contents() {
  local dir="$1"
  [ -d "$dir" ] || return 0
  case "$dir" in
    /|/data|/opt|/opt/|/data/|"")
      die "拒绝清空危险目录：$dir"
      ;;
  esac
  case "$dir" in
    /data/*|/opt/*) ;;
    *)
      warn "跳过非 /data 或 /opt 下的目录：$dir"
      return 0
      ;;
  esac
  log "清空历史附件：$dir"
  find "$dir" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
}

if [ "$RESET_STORAGE" = "yes" ]; then
  clear_directory_contents "$DATA_DIR"
  clear_directory_contents "$APP_DIR/storage"
fi
mkdir -p "$DATA_DIR"
chown -R "$APP_USER:$APP_USER" "$DATA_DIR"

# ------------------------------------------------------------
# 6. 切换代码并启动
# ------------------------------------------------------------
log "切换代码目录"
mv "$APP_DIR" "$OLD_CODE"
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
  dnf install -y python3.11 python3.11-pip >/dev/null 2>&1 || true
  dnf install -y google-noto-sans-cjk-fonts >/dev/null 2>&1 || true
  dnf install -y google-noto-serif-cjk-fonts >/dev/null 2>&1 || true
fi
mkdir -p "$DATA_DIR"
chown -R "$APP_USER:$APP_USER" "$DATA_DIR"
if ! run_as_app "cd '$APP_DIR' && python3 -m venv '$DATA_DIR/.venv-docx' && '$DATA_DIR/.venv-docx/bin/pip' install --quiet --upgrade pip && '$DATA_DIR/.venv-docx/bin/pip' install --quiet -r scripts/document/requirements.txt"; then
  warn "python-docx 安装失败，原版式生成会回退 HTML"
fi
chown -R "$APP_USER:$APP_USER" "$DATA_DIR/.venv-docx" 2>/dev/null || true

# 中铁鲁班验证码 ddddocr（独立 venv，避免系统 Python 的 PEP 668 限制）
log "安装中铁鲁班验证码运行时（ddddocr）"
if run_as_app "cd '$APP_DIR' && bash scripts/setup-crawler-runtime.sh '$DATA_DIR/.venv-crawler'"; then
  if grep -q '^CRECGEC_PYTHON=' "$APP_DIR/.env"; then
    sed -i "s|^CRECGEC_PYTHON=.*|CRECGEC_PYTHON=\"$DATA_DIR/.venv-crawler/bin/python\"|" "$APP_DIR/.env"
  else
    printf 'CRECGEC_PYTHON="%s"\n' "$DATA_DIR/.venv-crawler/bin/python" >> "$APP_DIR/.env"
  fi
  chown "$APP_USER:$APP_USER" "$APP_DIR/.env"
  chmod 600 "$APP_DIR/.env"
  chown -R "$APP_USER:$APP_USER" "$DATA_DIR/.venv-crawler" 2>/dev/null || true
else
  warn "ddddocr 安装失败，中铁鲁班自动验证码不可用"
  warn "可稍后执行：cd $APP_DIR && bash scripts/setup-crawler-runtime.sh '$DATA_DIR/.venv-crawler'"
fi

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
  log "全量升级完成"
  echo
  echo "访问地址：http://<ECS公网IP>/"
  echo "登录账号：demo / manager / bidlead"
  echo "登录密码：$BASELINE_PASSWORD"
  echo
  echo "旧代码目录：$OLD_CODE"
  echo "旧 .env 备份：${BACKUP_ROOT}/env-${STAMP}"
  [ -n "$DB_BACKUP_FILE" ] && echo "旧数据库备份：$DB_BACKUP_FILE"
  echo
  echo "已清空：数据库全部业务数据、共享存储历史附件"
  echo "需重新配置：大企汇爬虫账号、企业资料、供应商、Skill 自定义规则"
  echo
  echo "查看日志：journalctl -u ${APP_NAME} -f"
  exit 0
fi

# 全量升级不自动回滚：新代码与旧数据库结构可能已经不兼容。
warn "新版本健康检查失败，未自动回滚"
echo
echo "新版本代码保留在：$APP_DIR"
echo "旧版本代码保留在：$OLD_CODE"
echo "查看日志：journalctl -u ${APP_NAME} -n 100 --no-pager"
if [ -n "$DB_BACKUP_FILE" ]; then
  echo "如需恢复旧数据库：gunzip < $DB_BACKUP_FILE | mysql -u $DB_USER -p $DB_NAME"
fi
exit 1
