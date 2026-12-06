# 阿里云 ECS 部署（自建 MySQL + 数据盘）

> 目标架构：单台 ECS，Nginx + Next.js + 自建 MySQL + 数据盘文件存储。
> 数据库不再使用 SQLite，文件不放在系统盘。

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

数据构建按后续业务要求再执行，例如：

```bash
npm run demo:seed
```

注意：`npm run demo:reset` 会执行 `prisma db push --force-reset`，会清空数据库，生产环境不要误用。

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

## 7. 爬虫与 AI worker

### 爬虫

`crecgec` 使用 Playwright + 真实 Chrome：

```bash
npx playwright install --with-deps chromium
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
