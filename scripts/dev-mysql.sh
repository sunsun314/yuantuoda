#!/usr/bin/env bash
# 本地开发用 MySQL 启停脚本（非 Homebrew 安装，使用 ~/.local/mysql）
# 仅监听 127.0.0.1，不要用于生产。
set -euo pipefail

BASE="${BIDOPS_MYSQL_BASE:-$HOME/.local/mysql}"
DATA="${BIDOPS_MYSQL_DATA:-$HOME/.local/mysql-data}"
RUN="${BIDOPS_MYSQL_RUN:-$HOME/.local/mysql-run}"
SOCK="$RUN/mysql.sock"
PORT="${BIDOPS_MYSQL_PORT:-3306}"
PID="$RUN/mysql.pid"
LOG="$RUN/mysql.err"

is_running() {
  "$BASE/bin/mysqladmin" --socket="$SOCK" -u root ping >/dev/null 2>&1
}

case "${1:-status}" in
  start)
    if is_running; then
      echo "MySQL already running on 127.0.0.1:$PORT"
      exit 0
    fi
    mkdir -p "$RUN"
    if [ ! -f "$DATA/ibdata1" ]; then
      echo "Initializing MySQL data directory..."
      mkdir -p "$DATA"
      "$BASE/bin/mysqld" \
        --initialize-insecure \
        --basedir="$BASE" \
        --datadir="$DATA" \
        --log-error="$RUN/init.err"
    fi
    nohup "$BASE/bin/mysqld" \
      --basedir="$BASE" \
      --datadir="$DATA" \
      --port="$PORT" \
      --bind-address=127.0.0.1 \
      --socket="$SOCK" \
      --pid-file="$PID" \
      --log-error="$LOG" \
      --mysqlx=0 \
      >"$RUN/mysql.out" 2>&1 &
    for _ in $(seq 1 30); do
      if is_running; then
        echo "MySQL started on 127.0.0.1:$PORT"
        exit 0
      fi
      sleep 1
    done
    echo "MySQL failed to start; see $LOG" >&2
    exit 1
    ;;
  stop)
    if is_running; then
      "$BASE/bin/mysqladmin" --socket="$SOCK" -u root shutdown
      echo "MySQL stopped"
    else
      echo "MySQL not running"
    fi
    ;;
  status)
    if is_running; then
      echo "MySQL running on 127.0.0.1:$PORT (socket $SOCK)"
    else
      echo "MySQL not running"
    fi
    ;;
  *)
    echo "Usage: $0 {start|stop|status}" >&2
    exit 1
    ;;
esac
