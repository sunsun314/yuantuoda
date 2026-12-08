#!/usr/bin/env bash
# ============================================================
# 将本地 .env 中的 DeepSeek 配置同步到线上，并重启服务
#
# 用法：
#   bash scripts/sync-deepseek-key.sh root@ECS_IP
#
# 可选：
#   --env-file /path/to/.env     本地环境文件，默认项目根目录 .env
#   --app-dir /opt/bidops        线上项目目录
#   --app-user bidops            线上运行用户
#   --service bidops             systemd 服务名
#   --backup-dir /opt/bidops-backups
#   --no-restart                 只更新 .env，不重启服务
#   --test-api                   更新后实际调用一次 DeepSeek API
#   --dry-run                    只显示将要更新哪些字段，不写入
#
# 说明：
# - 只同步 DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL / DEEPSEEK_MODEL；
# - 密钥通过 SSH 标准输入传输，不写在命令行参数里；
# - 线上 .env 会先备份，再原子替换，权限保持 600；
# - 脚本不会把 Key 值打印到终端。
# ============================================================
set -euo pipefail

HOST="${BIDOPS_HOST:-}"
APP_DIR="${BIDOPS_APP_DIR:-/opt/bidops}"
APP_USER="${BIDOPS_APP_USER:-bidops}"
SERVICE="${BIDOPS_SERVICE:-bidops}"
BACKUP_DIR="${BIDOPS_BACKUP_DIR:-/opt/bidops-backups}"
LOCAL_ENV="$(cd "$(dirname "$0")/.." && pwd)/.env"
RESTART="yes"
TEST_API="no"
DRY_RUN="no"

log() { printf '\033[1;34m[local] %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[local] %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m[local] %s\033[0m\n' "$*" >&2; exit 1; }

usage() {
  sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --env-file)
      [ $# -ge 2 ] || die "--env-file 需要参数"
      LOCAL_ENV="$2"
      shift 2
      ;;
    --app-dir)
      [ $# -ge 2 ] || die "--app-dir 需要参数"
      APP_DIR="$2"
      shift 2
      ;;
    --app-user)
      [ $# -ge 2 ] || die "--app-user 需要参数"
      APP_USER="$2"
      shift 2
      ;;
    --service)
      [ $# -ge 2 ] || die "--service 需要参数"
      SERVICE="$2"
      shift 2
      ;;
    --backup-dir)
      [ $# -ge 2 ] || die "--backup-dir 需要参数"
      BACKUP_DIR="$2"
      shift 2
      ;;
    --no-restart)
      RESTART="no"
      shift
      ;;
    --test-api)
      TEST_API="yes"
      shift
      ;;
    --dry-run)
      DRY_RUN="yes"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    -*)
      die "未知参数：$1"
      ;;
    *)
      [ -z "$HOST" ] || die "只能指定一个 SSH 主机"
      HOST="$1"
      shift
      ;;
  esac
done

[ -n "$HOST" ] || die "请指定 SSH 主机，例如：bash scripts/sync-deepseek-key.sh root@ECS_IP"
[ -f "$LOCAL_ENV" ] || die "找不到本地环境文件：$LOCAL_ENV"
command -v python3 >/dev/null 2>&1 || die "本地需要 python3"
command -v ssh >/dev/null 2>&1 || die "本地需要 ssh"

log "目标主机：$HOST"
log "线上目录：$APP_DIR"
log "本地配置：$LOCAL_ENV"

# 本地只读取 DeepSeek 相关字段，输出 base64，避免 Key 出现在命令行参数中。
PAYLOAD_B64="$(python3 - "$LOCAL_ENV" <<'PY'
import base64
import json
import sys

path = sys.argv[1]
allowed = ("DEEPSEEK_API_KEY", "DEEPSEEK_BASE_URL", "DEEPSEEK_MODEL")
values = {}

with open(path, "r", encoding="utf-8") as handle:
    for raw in handle:
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if key.startswith("export "):
            key = key[7:].strip()
        if key not in allowed:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[key] = value

api_key = values.get("DEEPSEEK_API_KEY", "").strip()
if not api_key:
    print("[local] 本地 .env 中没有 DEEPSEEK_API_KEY", file=sys.stderr)
    raise SystemExit(1)

values.setdefault("DEEPSEEK_BASE_URL", "https://api.deepseek.com")
values.setdefault("DEEPSEEK_MODEL", "deepseek-chat")

print(base64.b64encode(json.dumps(values).encode("utf-8")).decode("ascii"))
PY
)" || die "读取本地 DEEPSEEK_API_KEY 失败"

log "已生成同步载荷（base64 长度 ${#PAYLOAD_B64}）"

# 数据全部走 SSH 标准输入，避免出现在 ps / shell history 中。
{
  printf "PAYLOAD_B64='%s'\n" "$PAYLOAD_B64"
  printf "APP_DIR='%s'\n" "$APP_DIR"
  printf "APP_USER='%s'\n" "$APP_USER"
  printf "SERVICE='%s'\n" "$SERVICE"
  printf "BACKUP_DIR='%s'\n" "$BACKUP_DIR"
  printf "RESTART='%s'\n" "$RESTART"
  printf "TEST_API='%s'\n" "$TEST_API"
  printf "DRY_RUN='%s'\n" "$DRY_RUN"
  cat <<'REMOTE'
set -euo pipefail

log() { printf '\033[1;34m[remote] %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[remote] %s\033[0m\n' "$*"; }
die() { printf '\033[1;31m[remote] %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "远程需要 root 或免密 sudo"
[ -f "$APP_DIR/.env" ] || die "找不到线上 .env：$APP_DIR/.env"
command -v python3 >/dev/null 2>&1 || die "远程需要 python3"

export PAYLOAD_B64 APP_DIR APP_USER SERVICE BACKUP_DIR RESTART TEST_API DRY_RUN

python3 - <<'PY'
import base64
import json
import os
import shutil
import sys
import time

app_dir = os.environ["APP_DIR"]
backup_dir = os.environ["BACKUP_DIR"]
dry_run = os.environ["DRY_RUN"] == "yes"
env_path = os.path.join(app_dir, ".env")

payload = json.loads(base64.b64decode(os.environ["PAYLOAD_B64"]).decode("utf-8"))
new_values = {
    "DEEPSEEK_API_KEY": payload["DEEPSEEK_API_KEY"].strip(),
    "DEEPSEEK_BASE_URL": payload.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com").strip(),
    "DEEPSEEK_MODEL": payload.get("DEEPSEEK_MODEL", "deepseek-chat").strip(),
}

if not new_values["DEEPSEEK_API_KEY"]:
    raise SystemExit("DEEPSEEK_API_KEY 为空")

with open(env_path, "r", encoding="utf-8") as handle:
    original = handle.read()

lines = original.splitlines()
out = []
seen = set()

for line in lines:
    stripped = line.lstrip()
    if stripped.startswith("export "):
        stripped = stripped[7:].lstrip()
    key = stripped.split("=", 1)[0].strip() if "=" in stripped else ""
    if key in new_values:
        if key not in seen:
            value = new_values[key].replace("\\", "\\\\").replace('"', '\\"')
            out.append(f'{key}="{value}"')
            seen.add(key)
        continue
    out.append(line)

for key, value in new_values.items():
    if key not in seen:
        escaped = value.replace("\\", "\\\\").replace('"', '\\"')
        out.append(f'{key}="{escaped}"')

content = "\n".join(out).rstrip("\n") + "\n"
changed = [
    key for key in new_values
    if f'{key}="{new_values[key]}"' not in original
]

if dry_run:
    print("[remote] dry-run：将更新字段：", ", ".join(new_values.keys()))
    print("[remote] dry-run：未写入文件、未重启服务")
    raise SystemExit(0)

stamp = time.strftime("%Y%m%d-%H%M%S")
os.makedirs(backup_dir, exist_ok=True)
backup_path = os.path.join(backup_dir, f"env-{stamp}")
shutil.copy2(env_path, backup_path)
os.chmod(backup_path, 0o600)

source_stat = os.stat(env_path)
tmp_path = env_path + ".tmp"
with open(tmp_path, "w", encoding="utf-8") as handle:
    handle.write(content)
os.chmod(tmp_path, 0o600)
try:
    os.chown(tmp_path, source_stat.st_uid, source_stat.st_gid)
except PermissionError:
    pass
os.replace(tmp_path, env_path)

print("[remote] 已备份到：", backup_path)
print("[remote] 已更新字段：", ", ".join(new_values.keys()))
print("[remote] DEEPSEEK_API_KEY 长度：", len(new_values["DEEPSEEK_API_KEY"]))
if not changed:
    print("[remote] 配置内容与原来一致")
PY

if [ "$DRY_RUN" = "yes" ]; then
  exit 0
fi

if [ "$RESTART" = "yes" ]; then
  log "重启服务：$SERVICE"
  systemctl restart "$SERVICE"
  if systemctl list-unit-files 2>/dev/null | grep -q "^${SERVICE}-ai-worker\.service"; then
    log "重启服务：${SERVICE}-ai-worker"
    systemctl restart "${SERVICE}-ai-worker"
  fi
  systemctl is-active --quiet "$SERVICE" || die "服务 $SERVICE 未正常启动"
fi

run_as_app() {
  if command -v runuser >/dev/null 2>&1; then
    runuser -u "$APP_USER" -- bash -lc "$*"
  else
    su -s /bin/bash "$APP_USER" -c "$*"
  fi
}

CHECK_ENV=/tmp/bidops-deepseek-env-check.mjs
CHECK_API=/tmp/bidops-deepseek-api-check.mjs
cleanup() { rm -f "$CHECK_ENV" "$CHECK_API"; }
trap cleanup EXIT

cat >"$CHECK_ENV" <<'JS'
const key = process.env.DEEPSEEK_API_KEY;
if (!key) {
  console.error("deepseek key missing");
  process.exit(1);
}
console.log(`deepseek key configured (length=${key.length})`);
JS

log "验证线上进程能读取 Key"
run_as_app "cd '$APP_DIR' && node --env-file=.env '$CHECK_ENV'"

if [ "$TEST_API" = "yes" ]; then
  cat >"$CHECK_API" <<'JS'
const key = process.env.DEEPSEEK_API_KEY;
const base = (process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/+$/, "");
const model = process.env.DEEPSEEK_MODEL || "deepseek-chat";

const response = await fetch(`${base}/chat/completions`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${key}`,
  },
  body: JSON.stringify({
    model,
    messages: [{ role: "user", content: "只回复 OK" }],
    max_tokens: 8,
  }),
});

console.log("DeepSeek API status:", response.status);
if (!response.ok) {
  const text = await response.text();
  console.error(text.slice(0, 500));
  process.exit(1);
}
const data = await response.json();
console.log("DeepSeek API model:", data.model || model);
console.log("DeepSeek API ok");
JS

  log "调用 DeepSeek API 验证"
  run_as_app "cd '$APP_DIR' && node --env-file=.env '$CHECK_API'"
fi

log "完成"
REMOTE
} | ssh "$HOST" "sudo -n bash -s"

log "线上配置已更新"
log "如需验证页面效果，请重新执行一次 AI 筛选 / 分类 / 推荐"
