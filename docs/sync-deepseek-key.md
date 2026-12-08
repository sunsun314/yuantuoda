# 同步本地 DeepSeek Key 到线上

用于开发/测试阶段：把本地 `.env` 中的 DeepSeek 配置同步到 ECS，并重启服务。

脚本：

```text
scripts/sync-deepseek-key.sh
```

## 用法

```bash
bash scripts/sync-deepseek-key.sh root@ECS_IP
```

默认同步：

```text
DEEPSEEK_API_KEY
DEEPSEEK_BASE_URL
DEEPSEEK_MODEL
```

默认线上目录：

```text
/opt/bidops
```

默认服务：

```text
bidops
bidops-ai-worker
```

## 常用参数

```bash
# 只更新 .env，不重启服务
bash scripts/sync-deepseek-key.sh root@ECS_IP --no-restart

# 更新后实际调用一次 DeepSeek API
bash scripts/sync-deepseek-key.sh root@ECS_IP --test-api

# 只看会更新哪些字段，不写入
bash scripts/sync-deepseek-key.sh root@ECS_IP --dry-run

# 自定义线上目录和服务名
bash scripts/sync-deepseek-key.sh root@ECS_IP \
  --app-dir /opt/bidops \
  --service bidops \
  --app-user bidops

# 使用其他本地 env 文件
bash scripts/sync-deepseek-key.sh root@ECS_IP --env-file /path/to/.env
```

## 脚本做了什么

1. 读取本地 `.env` 的 DeepSeek 配置；
2. 通过 SSH 标准输入传到服务器，不写在命令行参数里；
3. 备份线上 `.env` 到 `/opt/bidops-backups/env-<时间>`；
4. 只替换 DeepSeek 三个字段，保留其他配置；
5. 原子写入并保持权限 `600`；
6. 重启 `bidops` 和 `bidops-ai-worker`；
7. 以 `bidops` 用户验证线上进程能读取 Key；
8. 可选：调用一次 DeepSeek API 验证 Key 是否有效。

## 前置条件

- 本地能 SSH 登录服务器；
- 服务器使用 root 登录，或普通用户配置了免密 sudo；
- 线上项目目录中存在 `.env`；
- 服务器 Node.js 支持 `--env-file`（部署脚本安装 Node 22，满足要求）。

## 安全说明

- 脚本不会打印 Key 值，只打印长度；
- Key 不会出现在 `ps` 命令行参数中；
- 线上 `.env` 备份权限为 `600`；
- 不要把 `.env` 提交到 Git；
- 如果 Key 已经出现在截图、聊天或页面中，请到 DeepSeek 控制台作废并重新生成。

## 验证

更新后可以：

```bash
bash scripts/sync-deepseek-key.sh root@ECS_IP --test-api
```

看到：

```text
DeepSeek API status: 200
DeepSeek API ok
```

说明线上 Key 可用。然后刷新页面，重新执行一次 AI 筛选、AI 分类或 AI 供应商推荐。
