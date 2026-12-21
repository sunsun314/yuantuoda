# 大企汇（daqihui）询价采集

> 状态：**已实现**。按「近三天 + 询价 + 目标公司」拉取商机，解析详情与附件，去重后写入数据库。

平台：

- CRM 商机页：<https://qcs.daqihui.com/crm/index_html/sourcing/sourcing_supplier_opportunity_market_new>
- 数据接口：`go.daqihui.com` / `www.daqihui.com`

## 1. 筛选逻辑

| 条件 | 取值 |
|---|---|
| 发布时间 | 今天及前 3 天（平台“近三天”口径），`YYYY-MM-DD 00:00:00 ~ 23:59:59` |
| 商机类型 | `typeTagList: ["INQUIRY_ORDER"]` |
| 排除关键词 | 标题或采购清单包含「劳务」「租赁」的标讯跳过，不请求详情、不下载附件、不入库 |
| 采购方 | 按 `companyId` 精确过滤，不使用公司简称模糊匹配 |

默认目标公司：

| companyId | 公司 |
|---|---|
| `1000358981` | 山东高速路桥集团股份有限公司 |
| `1000337422` | 山东山水水泥集团有限公司 |
| `2615929217875640332` | 贵州桥梁建设集团有限责任公司 |
| `1923022623598116866` | 中铁隧道集团三处有限公司 |
| `1973932396689227789` | 中铁隧道局集团建设有限公司 |
| `1965137207388733451` | 中铁大桥局集团第二工程有限公司 |
| `1965135851638226954` | 中铁大桥局集团有限公司第二工程分公司 |

可通过环境变量覆盖：

```bash
DQH_COMPANY_IDS=1000358981,1000337422 npm run crawler:daqihui
```

## 2. 接口

列表：

```text
POST https://go.daqihui.com/bcpcrm/rest/api/opportunity/v2/mainSearchV2
```

请求体：

```json
{
  "current": 1,
  "pageSize": 100,
  "industryCodes": [],
  "keyWordList": [],
  "frontCategoryId": null,
  "categoryNameList": [],
  "typeTagList": ["INQUIRY_ORDER"],
  "releaseStartTime": "2026-12-05 00:00:00",
  "releaseEndTime": "2026-12-08 23:59:59",
  "companyId": "1000358981"
}
```

详情：

```text
GET https://www.daqihui.com/bcpcrm/rest/api/quotation/inquiry/queryDetail?opportunityId={id}
```

关键字段：

| 字段 | 用途 |
|---|---|
| `buyoffer.subject` | 标题 |
| `buyoffer.corporationName` / `corporationId` | 采购方 |
| `buyoffer.gmtCreate` / `gmtQuotationExpire` | 发布时间 / 截止时间 |
| `buyoffer.purchaseItemWriteParamStr` | 采购清单数组 |
| `buyoffer.tradeMode` / `payType` / `quotationRequirement` | 交易与报价要求 |
| `buyoffer.addedDesc` / `addedAttach` | 补充说明描述 / 补充说明附件 |
| `buyoffer.needSignAgreement` | 是否需要先签署保密协议 |
| `visitor.signedContract` | 当前账号是否已签署 |
| `config.privacyId` / `privacyName` | 协议标识与名称 |
| `material.attachments[].fileUrl` | 附件下载地址（OSS 签名链接） |

### 采购要求门禁与签署

部分商机在未签署保密协议时，详情接口会返回：

```text
needSignAgreement = true
visitor.signedContract = false
quotationRequirement = undefined
addedDesc = undefined
addedAttach = undefined
```

此时页面只展示“请阅读并同意《保密协议》”。签署接口：

```text
POST https://www.daqihui.com/bcpcrm/rest/api/quotation/inquiry/signPrivacy
```

请求体：

```json
{
  "opportunityId": "商机ID",
  "type": "sign",
  "privacyId": "可选，通常在 config.privacyId"
}
```

签署成功后重新请求 `queryDetail`，采购要求、补充说明和附件才会返回。

爬虫实现上不直接 POST `signPrivacy`，而是：

```text
打开详情页
  → 点击“请阅读并同意…”
  → 等待页面倒计时结束（至少 10 秒）
  → 勾选协议
  → 点击“确定”
  → 页面自身发起签署请求
  → 重新请求 queryDetail
```

这样请求由页面自身发出，节奏与人工操作一致。

## 3. 采集流程

```text
读取 crawler_config 并登录（会话失效自动重登）
  → 按 7 个 companyId 分别请求列表接口
  → 自动分页，按商机 id 去重
  → 候选公告按发布时间从新到旧处理
  → 入库前 findCrawlDuplicate 判重（重复直接跳过）
  → 请求详情接口，解析标题、采购人、清单、要求、时间
  → 采购要求被保密协议门禁拦截时，打开详情页点击签署，等待倒计时后确定
  → 重新请求详情接口，获取 quotationRequirement / addedDesc / addedAttach
  → 下载物料附件和补充说明附件到 storage/daqihui/{id}/
  → 没有任何附件时，生成「采购要求及商机详情.docx」作为附件
  → 写入 opportunity
  → 有附件时幂等投递 ai_parse_job
  → 写 crawl_run（扫描数 / 新增数 / 跳过数 / 失败数）
```

### 入库节奏

大企汇**不限制每轮总条数**，而是按单条间隔逐条处理：

| 情况 | 间隔 |
|---|---|
| 不带附件 | 固定 10 秒 |
| 带附件 | 10~30 秒随机 |

间隔只发生在两条公告之间，最后一条处理完不再等待。重复公告直接跳过，不产生等待。

调试时可以临时覆盖：

```bash
DQH_LIMIT=2                 # 只处理 2 条（调试用，默认不限制）
DQH_DELAY_MS=1000           # 无附件间隔（毫秒）
DQH_DELAY_MIN_MS=1000       # 带附件最小间隔
DQH_DELAY_MAX_MS=2000       # 带附件最大间隔
DQH_AUTO_SIGN_PRIVACY=0     # 关闭自动签署保密协议（默认开启）
DQH_SIGN_WAIT_MS=10000      # 签署前等待时间（毫秒，最低 10 秒）
DQH_SIGN_WAIT_JITTER_MS=1500 # 额外随机等待，避免固定节奏
```

爬虫管理页面的「每轮最多入库」对其它爬虫有效，大企汇不使用该字段。

## 4. 去重

复用 `lib/crawler-dedup.ts`：

1. `source + externalId`；
2. `sourceUrl`；
3. 同采购方 + 标准化标题。

重复公告不会请求详情、不会下载附件、不会入库。

## 5. 附件

- 附件来自 `material.attachments` 和 `buyoffer.addedAttach`，字段兼容 `fileUrl / url / filePath` 等；
- 通过登录会话下载 OSS 签名链接；
- 保存到 `storage/daqihui/{商机ID}/`，每个商机最多 10 个；
- 文件记录写入 `opportunity.files`，类型为 `TENDER`；
- 如果物料附件和补充说明附件都为空，自动生成：
  `{商机ID}-采购要求及商机详情.docx`
  内容包括基本信息、采购清单、采购要求、补充说明描述；
- 生成 DOCX 依赖 python-docx，部署脚本会安装到 `.venv-docx`；
- 有附件时才投递 AI 解析任务，避免空任务。

## 6. 账号与运行

账号密码来源：

```text
管理智能仓 → 爬虫管理 → 大企汇 → 账号 / 密码
```

登录命令：

```bash
npm run crawler:daqihui-login
```

采集命令：

```bash
npm run crawler:daqihui
```

也可以直接在爬虫管理概览或详情页点「立即采集」。

有头调试：

```bash
DQH_HEADLESS=0 npm run crawler:daqihui
```

## 7. 环境变量

| 变量 | 说明 |
|---|---|
| `DQH_COMPANY_IDS` | 逗号分隔的 companyId，覆盖默认目标公司 |
| `DQH_LIMIT` | 调试用，限制本轮条数；默认不限制 |
| `DQH_DELAY_MS` | 无附件间隔，默认 10000 毫秒 |
| `DQH_DELAY_MIN_MS` / `DQH_DELAY_MAX_MS` | 带附件随机间隔，默认 10000~30000 毫秒 |
| `DQH_HEADLESS` | `0` 表示有头运行 |

## 8. 清理采集数据

重新验证功能前，可以清理指定来源的采集数据（不可恢复）：

```bash
# 只清理大企汇
npm run data:clear-crawled -- --source=daqihui

# 清理全部爬虫来源（crecgec / crccep / daqihui）
npm run data:clear-crawled
```

会删除标讯、爬虫运行记录、AI 解析任务、附件与相关日志；保留用户、供应商、公司、Skill 与爬虫配置。

## 9. 已知限制

- 地区暂未映射为系统内部地区码，`regionCode` 为空；
- 平台部分商机没有附件，此时不会创建 AI 解析任务；
- 附件下载依赖平台签名链接有效期，失败会在日志中跳过该附件；
- 如需新增目标公司，优先用 `companyId`，不要用简称搜索。
