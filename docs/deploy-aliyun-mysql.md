# 阿里云 ECS 部署（自建 MySQL + 数据盘）

> 目标架构：单台 ECS，Nginx + Next.js + 自建 MySQL + 数据盘文件存储。
> 数据库不再使用 SQLite，文件不放在系统盘。

## 0. 一键部署脚本（推荐）

Ubuntu 22.04/24.04 或 Alibaba Cloud Linux 3/RHEL 9：

```bash
sudo bash scripts/deploy-aliyun.sh
```

常用变量：

```bash
sudo \
  DOMAIN=your.domain.com \
  DATA_DIR=/data/bidops-storage \
  SEED_DEMO=no \
  INSTALL_AI_WORKER=yes \
  INSTALL_CRAWLER=no \
  bash scripts/deploy-aliyun.sh
```

脚本会完成：

- 安装 Node.js 22、Nginx、MySQL（可用 `MYSQL_MODE=existing` 跳过安装）；
- 创建 `bidops` 数据库和用户；
- 创建数据盘存储目录；
- 拉取 GitHub 仓库、安装依赖、`prisma db push`、`npm run build`；
- 注册 `bidops` systemd 服务并启动；
- 配置 Nginx 反向代理；
- 安装 AI worker 依赖，以及报价 PDF / 爬虫共用的 Chromium 与中文字体。

如果 MySQL 已经装好、只想部署应用：

```bash
sudo MYSQL_MODE=existing MYSQL_ROOT_PASSWORD='root密码' bash scripts/deploy-aliyun.sh
```

### 0.1 旧版本全量重建（tar 包，当前 Demo 推荐）

服务器上已有旧版 BidOps，且不需要保留历史数据库和附件时，用全量重建脚本。它会安装 / 补齐系统依赖，强制重建数据库，清空共享存储，重新构建并启动。

上传：

```bash
scp bidops-deploy.tar.gz bidops-deploy.tar.gz.sha256 root@服务器IP:/opt/
```

服务器上先校验，再解压出部署脚本并执行：

```bash
ssh root@服务器IP
cd /opt
sha256sum -c bidops-deploy.tar.gz.sha256
mkdir -p /opt/bidops-deploy
tar -xzf /opt/bidops-deploy.tar.gz -C /opt/bidops-deploy
sudo bash /opt/bidops-deploy/scripts/deploy-aliyun-clean.sh /opt/bidops-deploy.tar.gz
```

如果旧 systemd 服务名不是 `bidops`：

```bash
sudo APP_NAME=旧服务名 \
  bash /opt/bidops-deploy/scripts/deploy-aliyun-clean.sh /opt/bidops-deploy.tar.gz
```

默认行为：

- 保留旧 `/opt/bidops/.env`（DeepSeek Key、爬虫账号等）；
- 保留 `.data` 里的爬虫登录态；
- 清空并重建数据库；
- 清空 `/data/bidops-storage` 历史附件；
- 重建最小账号：`demo / manager / bidlead`，默认密码 `demo123`。

常用变量：

```bash
sudo BASELINE_PASSWORD='自定义密码' \
  bash /opt/bidops-deploy/scripts/deploy-aliyun-clean.sh /opt/bidops-deploy.tar.gz
```

如果连爬虫登录态也不需要：

```bash
sudo RESET_CRAWLER_STATE=yes \
  bash /opt/bidops-deploy/scripts/deploy-aliyun-clean.sh /opt/bidops-deploy.tar.gz
```

如果 MySQL 已经装好：

```bash
sudo MYSQL_MODE=existing \
  bash /opt/bidops-deploy/scripts/deploy-aliyun-clean.sh /opt/bidops-deploy.tar.gz
```

首次部署后还需要：

- 阿里云安全组放行 80/443，不要放行 3306；
- 编辑 `/opt/bidops/.env` 填写 DeepSeek Key；
- 爬虫账号在「管理智能仓 → 爬虫管理」中维护；
- 不再自动写入演示数据，业务数据由爬虫采集或页面录入。

## 1. 目录规划

```text
/opt/bidops                 应用代码
/data/bidops-storage        文件存储（数据盘）
/var/log/bidops             应用日志
```

数据盘挂载示例：

```bash
mkfs.ext4 /dev/vdb
mkdir -p /data
mount /dev/vdb /data
echo '/dev/vdb /data ext4 defaults,nofail 0 2' >> /etc/fstab
mkdir -p /data/bidops-storage
chown -R deploy:deploy /data/bidops-storage
```

## 2. MySQL 8

```sql
CREATE DATABASE bidops
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

CREATE USER 'bidops'@'127.0.0.1' IDENTIFIED BY '替换成强密码';
GRANT ALL PRIVILEGES ON bidops.* TO 'bidops'@'127.0.0.1';
FLUSH PRIVILEGES;
```

建议：

- 只监听 `127.0.0.1` 或内网地址，不要对公网开放 3306；
- `innodb_buffer_pool_size` 按内存调整；
- 配置每日 `mysqldump` 备份；
- 应用与数据库时区统一，推荐 MySQL `time_zone='+00:00'`。

## 3. 环境变量

```bash
cp .env.example .env
```

至少确认：

```env
DATABASE_URL="mysql://bidops:密码@127.0.0.1:3306/bidops?connection_limit=10&pool_timeout=20"
BIDOPS_STORAGE_DIR=/data/bidops-storage
DEEPSEEK_API_KEY=...
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-chat
CRECGEC_USERNAME=...
CRECGEC_PASSWORD=...
```

## 4. 初始化数据库

当前项目没有历史数据迁移需求。MySQL 就绪后执行：

```bash
npm ci
npx prisma generate
npx prisma db push
```

默认不写入任何演示数据。如需清理历史演示数据：

```bash
npm run data:clear-demo
```

该命令会删除演示标讯、供应商、报价、演示公司和操作日志，保留账号、内置 Skill 与爬虫配置。

## 5. 构建与启动

```bash
npm run build
npm run start
```

建议用 systemd 托管：

```ini
[Unit]
Description=BidOps Next.js
After=network.target mysql.service

[Service]
Type=simple
User=deploy
WorkingDirectory=/opt/bidops
EnvironmentFile=/opt/bidops/.env
ExecStart=/usr/bin/npm run start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

## 6. Nginx

```nginx
server {
  listen 80;
  server_name your-domain.com;
  client_max_body_size 30m;

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
}
```

生产环境配置 HTTPS。

## 7. 报价 PDF、爬虫与 AI worker

### 报价文件 PDF

2026-12 起，报价文件优先按招标文件原 Word 版式生成，需要额外安装 LibreOffice 与 python-docx：

```bash
# Ubuntu / Debian
apt-get install -y libreoffice-writer python3-venv fonts-noto-cjk

# Alibaba Cloud Linux / RHEL
dnf install -y libreoffice-writer python3-pip
dnf install -y google-noto-sans-cjk-fonts google-noto-serif-cjk-fonts

# python-docx 运行时（放在数据盘，升级时复用）
bash scripts/setup-docx-runtime.sh /data/bidops-storage/.venv-docx
```

检查：

```bash
soffice --version
/data/bidops-storage/.venv-docx/bin/python -c "import docx"
fc-list :lang=zh | head
```

依赖缺失时系统自动回退到 HTML 模板，不会中断生成。


报价文件由 Playwright Chromium 渲染为 A4 PDF。部署脚本会自动安装 Chromium 与中文字体；手动部署时执行：

```bash
npx playwright install --with-deps chromium

# Ubuntu
apt-get install -y fonts-noto-cjk

# Alibaba Cloud Linux / RHEL
dnf install -y google-noto-sans-cjk-fonts || dnf install -y wqy-microhei-fonts
```

如果 PDF 中文显示为方块，优先检查服务器是否安装了中文字体。

### 爬虫

`crecgec` 使用 Playwright + 真实 Chrome。自动识别登录图片验证码还需要 Python 3.9–3.14 的 `ddddocr`，部署脚本会自动安装到独立虚拟环境：

```bash
bash scripts/setup-crawler-runtime.sh /data/bidops-storage/.venv-crawler
```

脚本会写入：

```env
CRECGEC_PYTHON=/data/bidops-storage/.venv-crawler/bin/python
```

检查：

```bash
/data/bidops-storage/.venv-crawler/bin/python -c "import ddddocr; print('ddddocr ok')"
```

如果自动安装失败，手动执行：

```bash
sudo apt-get install -y python3 python3-venv python3-pip
sudo -u bidops bash -lc \
  'cd /opt/bidops && bash scripts/setup-crawler-runtime.sh /data/bidops-storage/.venv-crawler'
```

然后把 `CRECGEC_PYTHON` 写入 `/opt/bidops/.env`，重启服务：

```bash
sudo systemctl restart bidops bidops-ai-worker
```

Linux 无桌面环境：

```bash
xvfb-run -a npm run crawler:crecgec
```

登录态与调试文件在 `.data/`，必须持久化：

```text
.data/crecgec-state.json
.data/crecgec-profile
.data/crawler-debug
```

建议用 cron/systemd timer 调度：

```cron
*/30 * * * * cd /opt/bidops && xvfb-run -a npm run crawler:crecgec >> /var/log/bidops/crawler.log 2>&1
```

### 爬虫定时调度

部署脚本会安装 `${APP_NAME}-crawler.timer`，每分钟执行一次：

```bash
npm run crawler:scheduler
```

调度器读取数据库 `crawler_config` 的启用状态、调度开关、间隔、每日时段和 `nextRunAt`，到期的来源会自动启动对应爬虫脚本。可用下面命令检查：

```bash
systemctl list-timers | grep bidops-crawler
systemctl status bidops-crawler.timer
journalctl -u bidops-crawler.service -n 50 --no-pager
```

### AI worker

```bash
npm run ai:worker
```

建议单独 systemd 服务，只跑一个实例，避免同一任务被重复消费。

## 8. 文件存储

当前文件统一落在 `BIDOPS_STORAGE_DIR`：

```text
tender/ quote/ credential/ supplier-photo/
generated/ crecgec/ crccep/ demo/
```

必须满足：

- 目录在数据盘上，不要放系统盘；
- 应用用户有读写权限；
- 定期备份；
- 如果未来要多台 ECS，建议改为 OSS 或 NAS。

## 9. 上线前安全提醒

当前项目仍是 Demo 级鉴权：

- 登录态存在 localStorage；
- Server Action 信任前端传入的 `actorId`；
- `/files` 文件访问未鉴权；
- 爬虫账号密码保存在环境变量/数据库。

如果要公网访问，建议先完成：

1. 真实登录态（Session/JWT）+ 服务端鉴权；
2. `/files` 加权限校验或改 OSS 签名 URL；
3. 数据库、爬虫账号密钥集中管理；
4. 关闭或限制 `demo:reset` / `demo:seed` 的线上执行权限。
