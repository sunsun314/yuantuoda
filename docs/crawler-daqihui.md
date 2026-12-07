# 大企汇（daqihui）采集框架

> 状态：**框架阶段**。当前只实现配置读取、浏览器启动、首页连通性检查、运行记录与调试截图；列表解析、详情解析、入库尚未实现。

平台地址：<https://www.daqihui.com/>

## 1. 文件与职责

```text
scripts/crawler/daqihui.ts    采集入口（框架）
lib/actions/crawl-runs.ts     手动触发映射（daqihui → 脚本）
app/crawl-runs/page.tsx       爬虫管理「测试框架」按钮
lib/dictionaries.ts           来源名称、默认地址、描述
crawler_config（DB）          平台地址、登录方式、每轮条数、启用状态
```

## 2. 当前执行流程

```text
触发（按钮 / npm run crawler:daqihui）
  → 创建 crawl_run（RUNNING）
  → 读取 crawler_config.daqihui
  → 启动 Chromium（headless 默认）
  → 打开 baseUrl，输出标题、链接数
  → 保存调试截图 .data/crawler-debug/daqihui-home-*.png
  → 标记 crawl_run = STOPPED
     原因：框架阶段，列表/详情解析待实现
  → 更新 crawler_config.last_run_at
```

如果首页打不开，运行记录标记 `FAILED` 并保存错误信息。

## 3. 待实现清单

`scripts/crawler/daqihui.ts` 中已留好三个函数：

### 3.1 `fetchCandidates(page)`

- 找到“招标公告 / 采购公告”列表入口；
- 解析列表项：标题、详情链接、发布时间、平台公告 ID；
- 处理分页与去重（用 `externalId` 或详情 URL 判断）；
- 返回 `DaqihuiCandidate[]`。

### 3.2 `parseDetail(page, candidate)`

- 打开详情页；
- 抽取：采购人、项目编号、预算金额、报名/投标截止时间、地区、品类、正文；
- 下载附件到共享存储（参考 `crccep.ts` 的 `writeStorageFile`）；
- 组装 `DaqihuiDetail`（含 `files`、`rawText`、`parsed`）。

### 3.3 `persistNotice(detail)`

- 写入 `opportunity`；
- 有附件时创建 `ai_parse_job`（PENDING）；
- 返回新记录 id；
- 参考 `scripts/crawler/crccep.ts` 的入库事务与日志写法。

完成后把：

```ts
const IMPLEMENTATION_READY = false;
```

改为 `true`，触发器才会执行完整采集流程。

## 3.4 去重规则

所有爬虫共用 `lib/crawler-dedup.ts`，命中任一条即视为“已存在”，**不再请求详情、不再下载附件、不再入库**：

1. `source + externalId` 相同（数据库唯一键）；
2. `sourceUrl` 完全相同；
3. 同一采购方下，标题标准化后完全相同（跨来源也能识别）。

标题标准化会处理：

- 全角/半角；
- 空格与标点；
- 结尾的“询价公告 / 询价单 / 采购公告 / 招标公告 / 竞价公告 / 招募公告”等后缀。

AI 解析任务也做了幂等：

```text
同一 opportunity 已有 PENDING / RUNNING / SUCCESS 任务时，不再重复创建。
```

对应函数：

```text
findCrawlDuplicate()      查找重复
enqueueAiParseJobOnce()   幂等投递 AI 任务
```

冒烟脚本：

```bash
npx tsx --env-file=.env scripts/smoke-crawler-dedup.ts
```

## 4. 账号密码与登录

账号密码统一从 **管理智能仓 → 爬虫管理 → 大企汇** 的「账号」「密码」读取（数据库 `crawler_config.account / password`），**不放在 `.env`，也不写进代码**。

登录命令：

```bash
npm run crawler:daqihui-login
```

登录成功后保存会话到：

```text
.data/daqihui-state.json
```

爬虫触发时会先校验会话：

- 会话有效：直接复用；
- 会话失效或不存在：自动使用配置中的账号密码重新登录；
- 登录失败：运行记录标记 `FAILED`，错误信息提示检查账号密码或验证码。

如果登录需要人工验证码，用有头模式：

```bash
DQH_HEADLESS=0 npm run crawler:daqihui-login
```

### 会话文件

大企汇部分内容需要登录，`daqihui.ts` 会读取：

`scripts/crawler/daqihui-login.ts` 已完成登录与会话保存，`daqihui.ts` 会自动校验并复用。

调试时可用有头模式：

```bash
DQH_HEADLESS=0 npm run crawler:daqihui
```

服务器无桌面环境时用：

```bash
xvfb-run -a npm run crawler:daqihui
```

## 5. 配置项

数据库 `crawler_config`（source = `daqihui`）：

| 字段 | 说明 |
|---|---|
| `baseUrl` | 默认 `https://www.daqihui.com/go` |
| `loginMode` | 默认 `PASSWORD`，实现登录后可改 |
| `maxItemsPerRun` | 每轮最多入库条数 |
| `enabled` | 停用后触发直接记录 `STOPPED` |

环境变量（可选）：

```bash
DQH_BASE_URL=https://www.daqihui.com/go
DQH_LIMIT=3
DQH_HEADLESS=1
DQH_TIMEOUT_MS=45000
```

账号密码不在这里配置，统一在爬虫管理页面维护。

## 6. 调试

```bash
npm run crawler:daqihui
```

产物：

```text
.data/crawler-debug/daqihui-home-*.png   首页截图
.data/daqihui-state.json                登录会话（实现后）
```

运行记录在「管理智能仓 → 爬虫管理 → 大企汇」，状态会显示 `STOPPED`（框架阶段）或 `FAILED`（连通失败）。

## 7. 完成标准

- [ ] 列表页能稳定解析 ≥ 1 页公告；
- [ ] 详情页能抽取标题、采购人、预算、截止时间、正文；
- [ ] 附件能下载并落共享存储；
- [ ] 入库幂等（同一公告不重复）；
- [ ] 有附件时投递 AI 解析任务；
- [ ] `crawl_run` 记录扫描数、新增数与错误信息；
- [ ] 失败重试与超时可控；
- [ ] 触发按钮运行记录可回查。

## 8. 注意事项

- 遵守平台服务条款与 robots 规则，控制请求频率；
- 不要绕过验证码或登录限制；
- 账号密码只放服务端环境变量/数据库，不写进前端；
- 大批量采集前先确认授权范围。
