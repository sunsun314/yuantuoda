# 阿里云 ECS：从 tar 包升级现有版本

适用于服务器上已有 `/opt/bidops` 旧版本，本次通过 `bidops-deploy.tar.gz` 上传代码进行升级。

> 要求旧版本由 `scripts/deploy-aliyun.sh` 以 systemd 方式安装（默认服务名 `bidops`）。
> 如果旧服务名不同，执行时加 `APP_NAME=旧服务名`。

## 1. 本地打包

```bash
cd /path/to/bidding
bash scripts/pack-for-ecs.sh
```

生成：

```text
bidops-deploy.tar.gz
```

包内不包含 `node_modules`、`.next`、`.env`、`.data`、`storage`、合同/客户文档和 Git 历史，可以直接上传。

## 2. 上传到服务器

```bash
scp bidops-deploy.tar.gz root@ECS_IP:/opt/
```

## 3. 在服务器上解出升级脚本

```bash
sudo mkdir -p /opt/bidops-upgrade
sudo tar -xzf /opt/bidops-deploy.tar.gz -C /opt/bidops-upgrade
```

## 4. 执行升级

```bash
sudo bash /opt/bidops-upgrade/scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz
```

脚本会：

1. 校验旧版本目录、`.env`、系统用户和 systemd 服务；
2. 备份数据库到 `/opt/bidops-backups/bidops-db-*.sql.gz`；
3. 检查 `Supplier.name` 是否存在重名（本次新增唯一约束，重名会提前终止并给出 SQL）；
4. 备份旧代码与环境变量；
5. 在临时目录解压新版本，保留 `.env`、`.data`、`storage`；
6. 安装依赖、`prisma generate`、`prisma db push --accept-data-loss`、`npm run build`；
7. 安装 Chromium 与中文字体（可用 `SKIP_BROWSER_INSTALL=yes` 跳过）；
8. 停止旧服务，切换目录，启动新版本；
9. 健康检查失败时自动回滚代码。

构建和数据库同步都在临时目录完成，失败时旧版本仍在运行。

## 5. 常用参数

```bash
# 跳过数据库备份（不建议）
sudo SKIP_DB_BACKUP=yes bash scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz

# 跳过 Chromium 安装（服务器已装过）
sudo SKIP_BROWSER_INSTALL=yes bash scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz

# 旧服务名不是 bidops
sudo APP_NAME=bidops-demo bash scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz

# 自定义目录
sudo APP_DIR=/opt/bidops DATA_DIR=/data/bidops-storage \
  bash scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz
```

## 6. 升级后检查

```bash
sudo systemctl status bidops
sudo systemctl status bidops-ai-worker
sudo journalctl -u bidops -n 100 --no-pager
```

浏览器访问：

```text
http://ECS公网IP/
```

## 7. 备份位置

```text
/opt/bidops-backups/bidops-db-<时间>.sql.gz
/opt/bidops-backups/app-<时间>.tar.gz
/opt/bidops-backups/env-<时间>
```

## 8. 回滚

正常构建失败时，旧版本仍在运行，脚本不会切换目录。

如果已经切换后健康检查失败，脚本会自动回滚代码，并保留：

```text
/opt/bidops.bak-<时间>          旧版本目录
/opt/bidops.failed-<时间>       升级失败的新版本
```

数据库结构不会自动回滚。需要时使用升级前的备份：

```bash
sudo systemctl stop bidops
gunzip < /opt/bidops-backups/bidops-db-<时间>.sql.gz | mysql -u bidops -p bidops
sudo systemctl start bidops
```

## 9. 供应商重名处理

本次升级会给 `supplier.name` 增加唯一约束。如果脚本提示存在重名，先查询：

```sql
SELECT name, COUNT(*) AS c, GROUP_CONCAT(id) AS ids
FROM Supplier
GROUP BY name
HAVING c > 1;
```

人工合并或改名后，重新执行升级即可。升级前的数据库备份可直接用于恢复。

## 10. 注意事项

- 升级前确认 `/data` 已挂载，`.env` 中 `BIDOPS_STORAGE_DIR` 指向数据盘；
- 建议先在测试环境执行一次；
- 服务器需要能访问 npm registry 下载依赖；
- AI worker 服务不存在时，脚本只警告，不自动创建；需要 PDF 自动解析可重新执行 `deploy-aliyun.sh`。
