# 中铁鲁班（crecgec）后台采集

> 服务器运行标准：爬虫不再强制依赖本机 Google Chrome。  
> 未安装 Chrome 时自动回退到 Playwright 自带的 Chromium。  
> 可用 `CRAWLER_BROWSER=chromium` 强制使用自带 Chromium，或 `CRAWLER_BROWSER=chrome` 强制使用系统 Chrome。  
> 服务器至少需要安装 `chromium` 与 `chromium-headless-shell`。


## 说明

- 目标站点：`https://www.crecgec.com/` / 电子采购门户 `https://eproport.crecgec.com/`
- 每轮只采集 **1 条新公告**，下载附件，写入 `opportunity`，并记录一轮 `crawl_run`
- 登录存在图片验证码，系统**不做自动破解**；采用“人工登录一次，保存会话，定时任务复用”
- 采集频率建议 ≥30 分钟一轮，避免对平台造成压力

## 1. 配置账号

`.env` 中配置（不要提交真实密码）：

```bash
CRECGEC_USERNAME=你的账号
CRECGEC_PASSWORD=你的密码
```

## 2. 首次人工登录

```bash
npm run crawler:login
```

会打开真实 Chrome：

1. 账号密码已自动填入；
2. 手动完成图片验证码并点击登录；
3. 登录成功后，脚本保存会话到 `.data/crecgec-state.json` 并退出。

> 会话过期后重新执行一次即可。

## 3. 手动跑一轮

```bash
npm run crawler:crecgec
```

成功后会：

- 在「标讯」新增 1 条来源为中国中铁采购电子商务平台的公告；
- 在「爬虫记录」新增一轮记录（开始/结束时间、状态、扫描数、新增数）；
- 附件保存到 `storage/crecgec/`；
- 失败时记录 `FAILED` 与错误信息，并保存调试页面到 `.data/crawler-debug/`。

## 4. 定时执行

Linux 服务器无桌面环境时，用 `xvfb-run` 提供虚拟显示，并用 `flock` 防止上一轮未结束就重复启动：

```bash
*/30 * * * * cd /opt/bidops && flock -n /tmp/bidops-crecgec.lock xvfb-run -a npm run crawler:crecgec >> /var/log/bidops/crecgec.log 2>&1
```

macOS 本机可以用 `launchd` 或 `cron`，直接运行：

```bash
*/30 * * * * cd /Users/you/bidding && flock -n /tmp/bidops-crecgec.lock npm run crawler:crecgec >> /tmp/bidops-crecgec.log 2>&1
```

> 站点有 WAF，无头模式可能被拦截；默认使用真实 Chrome 有头模式。服务器上需安装 Google Chrome 与 `xvfb`。

## 5. 会话迁移

`.data/crecgec-state.json` 是 Playwright storageState，可用于把登录态从本机复制到服务器：

```bash
scp .data/crecgec-state.json user@server:/opt/bidops/.data/
```

如果平台把会话和 IP/设备绑定，迁移后仍可能失效，此时需要在有桌面的机器上重新登录。

## 6. 看结果

- 标讯列表：`/notices`
- 爬虫记录（负责人/管理员）：`/crawl-runs`
- 附件：`storage/crecgec/`

## 7. 标的明细与自动 PDF

询价采购公告通常没有附件，但有「标的明细」表。采集时会：

- 解析表格列：序号、标的编号、标的名称、规格型号、数量、计量单位、技术标准、交货期、送货地址；
- 写入 `parsedJson.requirements`，商机详情页的需求行直接可用；
- 同步解析字段：采购品类、规格要求、计量单位、数量、交货期、项目地点；
- 如果没有原始附件，自动生成一份 `{项目ID}-标的明细.pdf`，作为该公告的招标文件；
- 历史无附件记录可用 `npm run crawler:backfill` 补录。

当前已补录两条询价公告：救援通道防护罩（1 行）、金属护栏（2 行）。

## 7. 当前实现边界

- 只处理列表第一页中“数据库里还没有”的第一条公告；
- 附件按页面上的下载链接抓取，最多 5 个；JS 动态生成的下载可能需要后续补充适配；
- 字段通过页面文本规则抽取，识别不到的字段留空，可在标讯详情页人工修正；
- 不自动报名、不自动投标、不绕过验证码。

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

> 当前状态：登录会话、入口页、列表筛选、零费用自动报名已完成；列表数据解析、详情、附件、入库待下一轮接入。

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
采购方式：快速询价 + 询比采购
仅显示可报名的：勾选
```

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

9. 写入一轮 `crawl_run`，状态为 `PARTIAL`，错误信息包含筛选和报名统计。

### 零费用报名安全规则

- 只对「标书费用 = 0」且「保证金 = 0」的标书提交报名；
- 金额缺失、识别失败、页面没有弹窗，一律不报名；
- 默认真实提交；调试时可只检查不提交：

```bash
CRCCEP_REGISTER_DRY_RUN=1 npm run crawler:crccep
```

- 报名成功后，后续数据采集只处理状态为 `REGISTERED` 的标书；
- 非零费用、无弹窗、金额无法确认的标书不进入数据采集；
- 列表标题或内容包含「劳务」或「租赁」的标书，当前整条跳过：不报名、不采集。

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

## 6. 下一轮接入

代码位置：

```text
scripts/crawler/crccep.ts
```

待接入：

- ManageInfo 页面/接口的公告列表解析；
- 公告类型、时间范围、分页；
- 详情字段解析；
- 附件下载；
- 去重入库；
- AI 解析任务投递；
- `crawl_run.items` 明细。

## 7. 环境变量

| 变量 | 说明 |
|---|---|
| `CRCCEP_HEADLESS=0` | 有头运行，用于人工安全验证 |
| `CRCCEP_MANUAL_LOGIN=1` | 无头模式下也等待人工验证 |
| `CRCCEP_MANAGE_URL` | 覆盖登录后入口地址 |
| `CRCCEP_REGISTER_DRY_RUN=1` | 只检查零费用标书，不提交报名 |
| `CRAWLER_BROWSER=chromium` | 强制使用 Playwright Chromium |
| `CRAWLER_BROWSER=chrome` | 强制使用系统 Chrome |
