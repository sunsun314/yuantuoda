# 爬虫服务器运行标准

后续所有爬虫（大企汇、中铁鲁班、中建云采及新增来源）统一按本文标准开发和验收。

## 1. 浏览器

- 不得强制依赖本机 Google Chrome；
- 统一使用 `scripts/crawler/browser.ts` 启动浏览器：
  - 有系统 Chrome 时优先使用；
  - 没有时自动回退 Playwright Chromium；
- 服务器至少安装：

```bash
npx playwright install chromium chromium-headless-shell
```

- 无桌面服务器需要人工登录时使用 `xvfb-run`；
- 爬虫默认无头运行，只有人工登录才使用有头模式。

环境变量：

```bash
CRAWLER_BROWSER=chromium   # 强制使用 Playwright Chromium
CRAWLER_BROWSER=chrome     # 强制使用系统 Chrome
```

## 2. 配置

- 账号、密码、平台地址、启用状态从数据库或 `.env` 读取；
- 不写死本机路径、本机账号、本机代理；
- 新增配置项必须同时接入脚本运行时，不能只在页面展示；
- 页面上的 `enabled`、`scheduleEnabled`、`maxItemsPerRun` 如果暂未生效，需要在界面上明确标注。

## 3. 文件与存储

- 附件统一写入 `BIDOPS_STORAGE_DIR`；
- 不使用项目目录下的临时绝对路径；
- 登录态放在 `.data/`，部署升级时保留；
- 日志写入 `.data/crawler-logs/` 或 systemd journal；
- 临时文件使用系统临时目录，并确保失败时清理。

## 4. 运行方式

- 支持命令行运行；
- 支持页面「立即采集」触发；
- 必须有防并发锁，避免同一来源重复启动；
- 单轮必须有超时和失败退出码；
- 失败时写 `crawl_run.status = FAILED` 和错误信息；
- 不允许无限阻塞、无限翻页或无限重试。

## 5. 调度

- 定时任务必须由服务器真实执行，不能只保存 `nextRunAt`；
- 优先使用 systemd timer 或统一调度 worker；
- 同一来源同一时间只允许一个实例；
- 运行时段、间隔、启用状态必须被执行；
- 服务器重启后调度应自动恢复。

## 6. 去重与数据

- 入库前必须按 `source + externalId` 判重；
- 辅助判重可以使用 `sourceUrl`、标题 + 采购方；
- 重复数据不请求详情、不下载附件、不入库；
- 地区、品类、金额等字段无法解析时留空，不编造；
- 附件下载失败不能阻塞整轮，但要记录。

## 7. AI 联动

- 有可解析 PDF 时投递 `ai_parse_job`；
- 无可解析 PDF 时直接执行分类和筛选；
- AI 失败不能阻塞入库；
- AI worker 未运行时，任务保持 `PENDING`，页面可重试。

## 8. 服务器验收清单

部署后至少验证：

```bash
# 1. 浏览器可启动
cd /opt/bidops
node --env-file=.env -e "require('playwright').chromium.launch({headless:true}).then(async b=>{console.log(await b.version());await b.close()})"

# 2. Headless Shell 存在
ls -1 /opt/bidops/.cache/ms-playwright | grep chromium

# 3. 爬虫命令可执行
npm run crawler:daqihui
npm run crawler:crccep
npm run crawler:crecgec

# 4. 页面触发
# 管理智能仓 → 爬虫管理 → 立即采集

# 5. 运行记录
# 查看 crawl_run 状态、扫描数、新增数、错误信息

# 6. 附件
# 确认附件可通过 /files/... 访问
```

## 9. 调度器

统一调度入口：`npm run crawler:scheduler`（可加 `-- --dry-run` 查看到期任务）。

服务器由常驻的 `${APP_NAME}-crawler.service` 运行调度器 daemon（原 timer 已停用）：

- 每 10 秒检查 `enabled + scheduleEnabled` 且 `nextRunAt` 到期的爬虫配置；
- 校验每日运行时段（Asia/Shanghai）；
- 同一来源存在运行中任务时跳过并 5 分钟后重试；
- 原子推进 `nextRunAt` 后为每个到期来源独立启动爬虫进程，多来源同时触发时互不等待；
- 调度器重启时会清理上次异常遗留的 `RUNNING` 状态，避免单个来源阻塞后续任务；
- 失败或未启动时写入操作日志 / 失败采集记录。

## 10. 已知待补

- 大企汇按产品设计不限制每轮总条数（仅支持 `DQH_LIMIT` 调试上限）；
- 没有停止运行中的采集任务；
- 页面没有日志查看入口；
- `crecgec` 已按 `maxItemsPerRun` 支持每轮采集多条；
- `crccep` 已完成登录、筛选、零费用报名、详情和采购文件附件采集，并按 `maxItemsPerRun` 控制全局入库上限。

这些属于后续迭代项，新增爬虫不得重复引入同样问题。
