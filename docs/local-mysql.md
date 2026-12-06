# 本地开发 MySQL

本项目本地开发使用独立安装的 MySQL 8.4（不依赖 Homebrew）。

## 路径

```text
二进制：~/.local/mysql
数据：  ~/.local/mysql-data
运行：  ~/.local/mysql-run
端口：  127.0.0.1:3306
Socket：~/.local/mysql-run/mysql.sock
```

## 启停

```bash
npm run mysql:start
npm run mysql:stop
npm run mysql:status
```

## 数据库

```text
数据库：bidops
用户：  bidops
密码：  见本地 .env 中的 DATABASE_URL
```

连接示例：

```bash
~/.local/mysql/bin/mysql -h 127.0.0.1 -P 3306 -u bidops -p bidops
```

## 初始化 / 重置

```bash
# 建表（不会清空已有数据）
npm run db:push

# 写入演示数据（幂等）
npm run demo:seed

# 清空并重建 + 重新写入演示数据（破坏性）
npm run demo:reset
```

## 注意

- 这是本地开发实例，只监听 `127.0.0.1`；
- root 无密码，仅适合本机开发；
- 生产环境使用 ECS 自建 MySQL 时请设置强密码、备份和访问控制。
