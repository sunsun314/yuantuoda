# 阿里云 ECS：全量升级（清空历史数据）

开发阶段专用：不保留旧数据库和旧附件，直接把服务器切到最新版本。

> 脚本版本：`2026-12-09.2`
>
> 适用于旧版本由 `scripts/deploy-aliyun.sh` 以 systemd 方式安装（默认服务名 `bidops`）。
> 如果旧服务名不同，执行时加 `APP_NAME=旧服务名`。

## 一、升级会做什么

| 项目 | 处理方式 |
|---|---|
| 旧代码 | 备份到 `/opt/bidops.old-<时间>` |
| `.env` | 保留并备份到 `/opt/bidops-backups/env-<时间>` |
| MySQL | `prisma db push --force-reset`，清空全部表和数据后按最新结构重建 |
| 登录账号 | 重建 3 个基础账号 |
| 共享存储 | 默认清空 `/data/bidops-storage` 和旧 `storage` |
| 爬虫登录态 | 默认保留 `.data/daqihui-state.json` |
| 历史业务数据 | 不保留 |
| 旧数据库备份 | 默认不备份；需要时设置 `DB_BACKUP=yes` |

重建后的账号：

```text
demo    / demo123  业务员
manager / demo123  部门负责人
bidlead / demo123  投标负责人
```

可用 `BASELINE_PASSWORD=新密码` 覆盖。

## 二、本地打包

```bash
cd /path/to/bidding
bash scripts/pack-for-ecs.sh
```

生成：

```text
bidops-deploy.tar.gz
```

可同时生成校验值：

```bash
shasum -a 256 bidops-deploy.tar.gz
```

包内不包含 `node_modules`、`.next`、`.env`、`.data`、`storage`、合同/客户文档和 Git 历史。

## 三、上传到服务器

```bash
scp bidops-deploy.tar.gz root@ECS_IP:/opt/
```

登录服务器后，先解出升级脚本：

```bash
sudo mkdir -p /opt/bidops-upgrade
sudo tar -xzf /opt/bidops-deploy.tar.gz -C /opt/bidops-upgrade
```

## 四、执行升级

```bash
sudo bash /opt/bidops-upgrade/scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz
```

脚本执行顺序：

1. 检查旧版本目录、`.env`、数据库连接、系统用户和 systemd 服务；
2. 备份 `.env`；
3. 在临时目录解压新版本，保留爬虫登录态；
4. `npm ci`、`prisma generate`、`npm run build`；
5. 安装 Chromium 和中文字体；
6. 停止服务；
7. 强制重建数据库，写入基础账号和内置 Skill；
8. 清空历史附件；
9. 切换代码目录，启动服务并做健康检查。

构建在临时目录完成。构建失败时不会停止旧服务，也不会清空数据库。

## 五、常用参数

```bash
# 升级前额外备份旧数据库（推荐保留一份以防万一）
sudo DB_BACKUP=yes bash /opt/bidops-upgrade/scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz

# 保留历史附件，只重建数据库
sudo RESET_STORAGE=no bash /opt/bidops-upgrade/scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz

# 同时清空大企汇登录态
sudo RESET_CRAWLER_STATE=yes bash /opt/bidops-upgrade/scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz

# 自定义初始密码
sudo BASELINE_PASSWORD='Bidops2026' bash /opt/bidops-upgrade/scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz

# 旧服务名不是 bidops
sudo APP_NAME=bidops-demo bash /opt/bidops-upgrade/scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz

# 服务器已安装 Chromium
sudo SKIP_BROWSER_INSTALL=yes bash /opt/bidops-upgrade/scripts/upgrade-aliyun.sh /opt/bidops-deploy.tar.gz
```

## 六、MySQL 说明

脚本使用 Prisma 的：

```bash
npx prisma db push --force-reset --accept-data-loss
```

效果：

- 删除当前数据库中的所有表；
- 按最新 `prisma/schema.prisma` 重建；
- 不保留旧字段、旧索引、旧数据；
- 不会删除数据库用户。

数据库用户需要拥有当前库的 `DROP` / `CREATE` 权限。`deploy-aliyun.sh` 创建的账号已通过下面授权满足：

```sql
GRANT ALL PRIVILEGES ON `bidops`.* TO 'bidops'@'127.0.0.1';
```

如果旧库不是这套账号创建的，可先用 root 补授权：

```bash
sudo mysql
```

```sql
GRANT ALL PRIVILEGES ON `bidops`.* TO 'bidops'@'127.0.0.1';
GRANT ALL PRIVILEGES ON `bidops`.* TO 'bidops'@'localhost';
FLUSH PRIVILEGES;
```

## 七、升级后需要重新配置

因为数据库被清空，以下内容不会保留：

- 大企汇爬虫账号（`crawler_config`）；
- 企业资料、印章、资质；
- 供应商及导入记录；
- 标讯、商机、报价、合同；
- 自定义 Skill 规则。

基础账号和内置 Skill 默认版本会自动创建。

## 八、检查升级结果

```bash
sudo systemctl status bidops
sudo systemctl status bidops-ai-worker
sudo journalctl -u bidops -n 100 --no-pager
```

浏览器访问：

```text
http://ECS公网IP/
```

用 `demo / demo123` 登录。

## 九、失败处理

全量升级不会自动回滚代码，因为新代码与旧数据库结构可能已经不兼容。

如果健康检查失败：

```bash
sudo journalctl -u bidops -n 200 --no-pager
```

现场保留：

```text
/opt/bidops                 新版本代码
/opt/bidops.old-<时间>      旧版本代码
/opt/bidops-backups/env-<时间>   旧 .env
```

如果升级前设置了 `DB_BACKUP=yes`，可恢复旧数据库：

```bash
sudo systemctl stop bidops
gunzip < /opt/bidops-backups/bidops-db-<时间>.sql.gz | mysql -u bidops -p bidops
sudo systemctl start bidops
```

## 十、保留数据的旧脚本

如果以后需要保留历史数据，可使用：

```text
scripts/upgrade-aliyun-keepdata.sh
```

它不会清空数据库，但遇到旧结构不兼容时需要手工处理。开发阶段建议继续使用全量升级脚本。
