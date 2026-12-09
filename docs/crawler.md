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

# 中建云采（crccep）招标公告采集

## 说明

- 目标站点：`https://www.crccep.cn/`
- 列表与详情均为公开接口，**无需登录**
- 每轮默认最多入库 **3 条**新公告，并把公告正文渲染成 PDF 存入 `storage/crccep/`
- 写入 `opportunity` 的 `source = crccep`，同时记录一轮 `crawl_run`

## 运行

```bash
npm run crawler:crccep
```

可选环境变量：

```bash
CRCcEP_LIMIT=3                 # 每轮最多入库条数
CRCcEP_PAGE_SIZE=20            # 列表每页条数
CRCcEP_DAYS=30                 # 只取最近 N 天
CRCcEP_SUBTYPES=MAT,EQU,SRV,CON # 品类：物资/设备/服务/工程
```

## 接口

- 列表：`POST https://www.crccep.cn/crcc-purportal-manage/portal/specialtopic/findNoticesBynotices`
  - `noticeType: "1,2"`、`sourcingModeID: "ZBCG"` 表示招标公告
- 详情：`GET .../portal/specialtopic/findNoticesDetails?id=<公告ID>&columnId=BiddingAnnouncement`

## 边界

- 当前只采**招标公告**，不采竞谈、询价、中标公示；
- 公告附件需要注册/登录后下载，采集器不代为登录，改为把公告正文生成 PDF 作为招标文件；
- 接口不返回预算和地区，列表/详情显示 `—`；
- 入库后会投递 `ai_parse_job`，可运行 `npm run ai:once` 让 AI 补全品类、规格和缺失项；
- 爬虫记录页的来源筛选已同时支持「中建云采」和「中国中铁采购电子商务平台」。

