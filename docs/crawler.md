# 中铁鲁班（crecgec）后台采集

> 服务器运行标准：爬虫不再强制依赖本机 Google Chrome。  
> 未安装 Chrome 时自动回退到 Playwright 自带的 Chromium。  
> 可用 `CRAWLER_BROWSER=chromium` 强制使用自带 Chromium，或 `CRAWLER_BROWSER=chrome` 强制使用系统 Chrome。  
> 服务器至少需要安装 `chromium` 与 `chromium-headless-shell`。


## 说明

- 目标站点：`https://www.crecgec.com/` / 电子采购门户 `https://eproport.crecgec.com/`
- 从采购公告列表进入：`https://eproport.crecgec.com/#/notice/notice?noticeType=1`
- 页面筛选条件：**采购公告 + 询价采购 + 物资/机械设备 + 近一周**
- 物资、机械设备两类都会抓取；按运行轮次轮换优先顺序，避免一类长期占满
- 每轮只采集 **1 条新公告**，下载附件，写入 `opportunity`，并记录一轮 `crawl_run`
- 账号密码从「爬虫管理 → 中国中铁采购电子商务平台」读取
- 会话失效时自动登录，并识别图片验证码；识别失败、滑块或短信验证转为 `NEED_MANUAL_LOGIN`，人工执行一次 `npm run crawler:login` 后继续复用会话
- 采集频率不得低于 30 分钟一轮，避免对平台造成压力
- 图片验证码依赖 `ddddocr`（Python 3.9–3.14）。推荐用独立虚拟环境安装：`bash scripts/setup-crawler-runtime.sh`，脚本会自动选择 Python 3.9–3.14 并输出 `CRECGEC_PYTHON`

## 1. 配置账号

进入：

```text
管理智能仓 → 爬虫管理 → 中国中铁采购电子商务平台
```

填写账号、密码和调度间隔。调度间隔最少 30 分钟。

旧环境如果还没有数据库配置，脚本会兼容读取 `.env` 中的：

```bash
CRECGEC_USERNAME=你的账号
CRECGEC_PASSWORD=你的密码
```

## 2. 登录

采集脚本会话失效时会自己登录。需要有界面盯着登录过程时：

```bash
npm run crawler:login
```

会打开真实 Chrome：

1. 账号密码已自动填入；
2. 脚本识别图片验证码并点击登录，最多刷新 3 次；
3. 识别失败时，在浏览器里手动完成验证码并点击登录；
4. 登录成功后，脚本保存会话到 `.data/crecgec-state.json` 并退出。

识别依赖：

```bash
python3 -m pip install ddddocr
```

Python 3.15 还没有 `onnxruntime` 安装包。这时用 3.14：

```bash
python3.14 -m pip install ddddocr
```

脚本会依次尝试 `CRECGEC_PYTHON`、`python3`、`python3.14` 到 `python3.9`，以及本机常见的 Python 安装路径，用第一个已经装好 `ddddocr` 的解释器。都没有时提示安装，并转人工登录，不会反复空试。

> 会话过期后重新执行一次即可。滑块和短信验证仍需人工完成。

## 3. 页面筛选

脚本不再直接从首页猜链接，而是进入采购公告列表后操作页面筛选：

```text
公告类型：采购公告
采购类型：询价采购
分类搜索：物资 / 机械设备
发布时间：近一周
```

每次先查「物资」，再查「机械设备」；本轮如果已经在「物资」找到新公告，就处理该条；下一轮优先从「机械设备」开始。每类最多翻 3 页，避免一次跑太久。

筛选完成后，脚本会点击公告标题打开详情弹窗，读取详情地址并关闭弹窗，再进入详情页抓取字段和附件。

## 4. 手动跑一轮

```bash
npm run crawler:crecgec
```

成功后会：

- 在「标讯」新增 1 条来源为中国中铁采购电子商务平台的公告；
- 在「爬虫记录」新增一轮记录（开始/结束时间、状态、扫描数、新增数）；
- 附件保存到 `storage/crecgec/`；
- 失败时记录 `FAILED` 与错误信息，并保存调试页面到 `.data/crawler-debug/`。

## 5. 登录状态

- 会话有效：直接采集；
- 会话失效：自动使用数据库账号密码登录，并识别图片验证码；
- 图片验证码连续 3 次未通过、识别程序不可用、出现滑块或短信验证：本轮状态变为 `NEED_MANUAL_LOGIN`，保存登录截图；
- 人工执行一次 `npm run crawler:login` 后，后续继续自动复用会话。

## 6. 后台运行

- 默认 `headless = true`，不会弹出浏览器窗口；
- 本地调试需要看页面时设置 `CRECGEC_HEADLESS=0`；
- Linux 页面触发仍会通过 `xvfb-run` 启动，兼容有头模式。

## 7. 网络代理

中铁鲁班浏览器默认不跟随系统代理（`--no-proxy-server`）。
如果本机/服务器必须通过代理访问，需要调整启动参数；直连环境不需要额外配置。

## 8. 频率控制

- 中铁鲁班最小调度间隔 30 分钟；
- 同一来源同时只允许一个任务；
- 页面重复触发会提示距离上次采集不足；
- 调试时可设置 `CRECGEC_FORCE_RUN=1` 跳过脚本内的间隔检查。

## 9. 定时执行

Linux 服务器无桌面环境时，用 `xvfb-run` 提供虚拟显示，并用 `flock` 防止上一轮未结束就重复启动：

```bash
*/30 * * * * cd /opt/bidops && flock -n /tmp/bidops-crecgec.lock xvfb-run -a npm run crawler:crecgec >> /var/log/bidops/crecgec.log 2>&1
```

macOS 本机可以用 `launchd` 或 `cron`，直接运行：

```bash
*/30 * * * * cd /Users/you/bidding && flock -n /tmp/bidops-crecgec.lock npm run crawler:crecgec >> /tmp/bidops-crecgec.log 2>&1
```

> 站点有 WAF，无头模式可能被拦截；默认使用真实 Chrome 有头模式。服务器上需安装 Google Chrome 与 `xvfb`。

## 10. 会话迁移

`.data/crecgec-state.json` 是 Playwright storageState，可用于把登录态从本机复制到服务器：

```bash
scp .data/crecgec-state.json user@server:/opt/bidops/.data/
```

如果平台把会话和 IP/设备绑定，迁移后仍可能失效，此时需要在有桌面的机器上重新登录。

## 11. 看结果

- 标讯列表：`/notices`
- 爬虫记录（负责人/管理员）：`/crawl-runs`
- 附件：`storage/crecgec/`

## 12. 标的明细与自动 PDF

询价采购公告通常没有附件，但有「标的明细」表。采集时会：

- 解析表格列：序号、标的编号、标的名称、规格型号、数量、计量单位、技术标准、交货期、送货地址；
- 写入 `parsedJson.requirements`，商机详情页的需求行直接可用；
- 同步解析字段：采购品类、规格要求、计量单位、数量、交货期、项目地点；
- 如果没有原始附件，自动生成一份 `{项目ID}-标的明细.pdf`，作为该公告的招标文件；
- 历史无附件记录可用 `npm run crawler:backfill` 补录。

当前已补录两条询价公告：救援通道防护罩（1 行）、金属护栏（2 行）。

## 13. 当前实现边界

- 通过页面筛选后，在物资/机械设备两类中各最多翻 3 页，处理第一条数据库里还没有的公告；
- 附件按页面上的下载链接抓取，最多 5 个；JS 动态生成的下载可能需要后续补充适配；
- 字段通过页面文本规则抽取，识别不到的字段留空，可在标讯详情页人工修正；
- 不自动报名、不自动投标；
- 只自动识别登录页图片验证码。滑块、短信验证和安全拦截仍转人工。

---

# 中建云采（crccep）登录态采集

## 说明

- 目标站点：`https://bid.crccep.cn/`
- 登录入口：

```text
https://bid.crccep.cn/#/manageInfo/ManageInfo
```

- 登录会跳转到中国铁建 SSO：

```text
https://sso.crcc.cn/login
```

- 登录方式：账号 + 密码；
- 身份选项固定选择：

```text
客户及供应商
```

对应登录页内部值 `gys`，脚本会校验，不会误选中国铁建、分供商、合作方等身份。

> 当前状态：登录、筛选、零费用报名、详情跳转、采购文件附件下载与入库已完成。

## 1. 配置账号密码

进入：

```text
管理智能仓 → 爬虫管理 → 中建云采
```

填写：

- 登录方式：账号密码；
- 账号；
- 密码；
- 平台地址：`https://bid.crccep.cn/`。

旧配置如果是「公开接口」，打开配置时会自动升级为「账号密码」。

## 2. 首次登录

```bash
npm run crawler:crccep-login
```

如果登录触发滑块/拼图：

```bash
CRCCEP_HEADLESS=0 npm run crawler:crccep-login
```

在打开的浏览器中手动完成安全验证，脚本会自动保存会话：

```text
.data/crccep-state.json
```

服务器无法人工操作时，可以在本机完成登录后上传：

```bash
scp .data/crccep-state.json root@ECS_IP:/opt/bidops/.data/
```

## 3. 运行采集框架

```bash
npm run crawler:crccep
```

当前会：

1. 读取 `crawler_config` 中的账号密码；
2. 优先复用 `.data/crccep-state.json`；
3. 会话失效时自动使用账号密码登录；
4. 登录后进入 ManageInfo 页面；
5. 校验没有被重定向回 SSO；
6. 应用列表筛选：

```text
状态：进行中
采购方式：询比采购 / 快速询价（页面是单选，分两轮执行）
仅显示可报名：打开开关
```

> 真实页面结构：状态是 `el-tabs` 标签页；采购方式是单选 `el-select`；
> 「仅显示可报名」是 `el-switch` 开关；搜索按钮文字是「搜索」。
> 因此采购方式按「询比采购」「快速询价」分两轮筛选和执行。

7. 保存筛选前/后的页面调试快照到：

```text
.data/crawler-debug/crccep-<runId>-before-filters.html
.data/crawler-debug/crccep-<runId>-after-filters.html
.data/crawler-debug/crccep-<runId>-*.png
```

8. 逐个处理列表中的「报名」按钮：

```text
点击报名
  → 有弹窗？没有则跳过，不采集
  → 读取标书费用、保证金
  → 任一金额无法确认？跳过，不采集
  → 任一金额不为 0？跳过，不采集
  → 两者都为 0：勾选报名选项，点击底部提交
```

9. 每轮都会刷新列表，分别扫描「进行中」和「已参与」两个页签，并取消「仅显示可报名」，
   让平台侧已报名的标书显示出来；
10. 处理所有行按钮为「查看」的标书：既包括本轮新报名，也包括「已参与」页签里历史已报名、
    但本地库被清理后不存在的标书；
11. 点击「查看」进入详情，在详情页定位「采购文件」区域，下载附件；
12. 附件保存到 `storage/crccep/<externalId>/`；
13. 本地不存在时创建 `opportunity`，把附件写入 `files`；有 PDF 时投递 AI 解析任务；
    本地已存在则按重复跳过，不重复下载、不重复入库；
14. 写入一轮 `crawl_run`，记录报名、采集、重复、无附件和失败统计。

### 零费用报名安全规则

- 只对「标书费用 = 0」且「保证金 = 0」的标书提交报名；
- 金额缺失、识别失败、页面没有弹窗，一律不报名；
- 默认真实提交；调试时可只检查不提交：

```bash
CRCCEP_REGISTER_DRY_RUN=1 npm run crawler:crccep
```

- 数据采集不再只处理本轮 `REGISTERED` 的标书：
  - 平台状态已经是「已报名」、按钮为「查看」，即使本轮没有新报名，也会补录；
  - 本地库已有相同标书时跳过，避免重复；
- 非零费用、无弹窗、金额无法确认的标书不会被报名，也不会进入采集；
- 列表标题或内容包含「劳务」或「租赁」的标书，当前整条跳过：不报名、不采集；
- 测试或限制单轮补录数量：

```bash
CRCCEP_REGISTER_DRY_RUN=1 CRCCEP_COLLECT_LIMIT=1 npm run crawler:crccep
```

### 已报名标书的去重规则

中建云采的详情页可能一直停留在列表地址：

```text
https://bid.crccep.cn/#/manageInfo/ManageInfo
```

这个地址不能作为 `sourceUrl` 去重依据，否则所有已报名标书都会被误判成同一条。

现在规则：

- 采集前先点击列表行内的「公告公示」，捕获平台为该标讯生成的特征地址：

```text
https://bid.crccep.cn/#/notice/index?tenderProjectId=<项目ID>
```

- 将该地址写入 `sourceUrl`，并优先使用 `tenderProjectId` 作为 `externalId`；
- 如果「公告公示」打开失败，则回退原逻辑：只有 URL 里带真实详情 ID（`id`、`noticeId`、`projectId`、`tenderProjectId` 等）时才使用 `sourceUrl` 去重；
- 列表页地址一律忽略；
- 其余情况按 `externalId` 和标题去重；
- 本地已存在的重复标书仍会打开详情核对附件数量和文件名：发现源站新增附件时下载并追加到原标讯，同时在标讯详情右上角显示「标讯补充过文件，请重新查看」；
- 已报名但本地不存在时，即使采购文件下载失败，也先创建商机记录。

### 真实报名弹窗结构

弹窗是「报名信息」表格，列为：

```text
勾选框 | 序号 | 采购人 | 包件编号 | 包件名称 | 采购品类 | 标书费用（元） | 保证金（元） | 状态
```

处理方式：

- 按表头定位「标书费用（元）」「保证金（元）」「状态」列；
- 一个弹窗可能有多个包件；
- 只勾选「标书费用 = 0」且「保证金 = 0」的包件；
- 状态为「已报名 / 已响应 / 已投标 / 已中标」的包件跳过；
- 点击行内 `el-checkbox`，底部「报名 / 响应」按钮才会启用；
- 提交按钮文字可能是「报名」或「响应」。

## 4. 安全验证

脚本不绕过滑块或拼图验证：

- 无头模式遇到验证会失败，并提示使用人工登录；
- 有头模式会等待最多 5 分钟，完成后自动继续；
- 登录态保存在 `.data/crccep-state.json`，后续复用。

## 5. 服务器运行

```bash
cd /opt/bidops
npm run crawler:crccep-login
npm run crawler:crccep
```

也可以直接在「爬虫管理 → 中建云采」点「立即采集」。

服务器需要：

```bash
npx playwright install chromium chromium-headless-shell
```

如果服务器装了 Google Chrome，会优先使用；没有则自动回退 Playwright Chromium。

## 6. 详情与采购文件采集

报名成功后：

1. 刷新列表，只重新应用「进行中 + 采购方式」，不再勾选「仅显示可报名的」，避免已报名行被过滤掉；
2. 找到按钮已变成「查看」的行；
3. 只处理本轮 `REGISTERED` 的标书；
4. 打开详情页；
5. 定位「采购文件」区域；
6. 下载附件到：

```text
storage/crccep/<externalId>/
```

7. 创建 `opportunity`，`source = crccep`，附件写入 `files`；
8. 有 PDF 附件时投递 `ai_parse_job`；
9. 没有附件、重复、详情失败分别统计，不阻塞其它标书。

### 真实详情页结构

- 点击「查看」后是在当前页切换到详情视图，URL 可能仍然是 `#/manageInfo/ManageInfo`；
- 关闭详情要点击「返回列表」，不是关闭弹窗；
- 采购文件在 `.file-box` 中，每个附件是一个 `.file-preview-group`；
- 文件名本身没有 `href`，右侧 `.file-preview-icon` 才触发下载；
- 采集时点击下载图标并使用 Playwright `download` 事件保存文件；
- 页面预览通过 `/preview/<storage-key>`：DOCX 转 HTML、XLSX/XLS 转 HTML 表格、PDF 直接打开。

### 附件识别

按以下线索识别采购文件：

- 页面文字「采购文件」；
- 文件扩展名：`pdf / doc / docx / xls / xlsx / zip / rar / 7z`；
- 链接包含 `download / attach / file / oss`；
- 按钮文字包含「下载 / 附件 / 采购文件 / 招标文件」。

优先使用登录态请求下载；按钮类下载使用 Playwright `download` 事件。单个附件失败只记录，不阻塞整条标书。

### 当前限制

- 只采集本轮报名成功的标书，不回溯历史「查看」记录；
- 单文件超过 25MB 会被存储层拒绝；
- 详情字段只提取标题、采购人、项目编号，其余交给后续 AI 或人工补全；
- 页面结构变化时，以 `.data/crawler-debug/crccep-<runId>-after-collect.png` 为准调整选择器。

## 7. 环境变量

| 变量 | 说明 |
|---|---|
| `CRCCEP_HEADLESS=0` | 有头运行，用于人工安全验证 |
| `CRCCEP_MANUAL_LOGIN=1` | 无头模式下也等待人工验证 |
| `CRCCEP_MANAGE_URL` | 覆盖登录后入口地址 |
| `CRCCEP_REGISTER_DRY_RUN=1` | 只检查零费用标书，不提交报名 |
| `CRCCEP_REGISTER_TARGET=标题片段` | 只处理匹配的标书，用于单条全流程测试 |
| `CRCCEP_REGISTER_LIMIT=1` | 限制单轮扫描条数，调试用 |
| `CRAWLER_BROWSER=chromium` | 强制使用 Playwright Chromium |
| `CRAWLER_BROWSER=chrome` | 强制使用系统 Chrome |
