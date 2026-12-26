# Demo 开发契约（v0.1）

> 这是 3 个执行 Agent 并行开发的唯一对齐基准。改契约必须先改本文件，并在变更记录里注明。

> **数据库口径**：正式交付使用 MySQL 8.0；本文件描述 Demo 阶段的 SQLite 实现，交付前完成数据库迁移。

## 1. 技术栈

| 项目 | 约定 |
|---|---|
| 框架 | Next.js App Router + TypeScript |
| 样式 | Tailwind CSS |
| 数据库 | SQLite + Prisma |
| 文件 | `public/demo/` 本地目录 |
| 运行 | `npm run dev`，localhost |
| 重置 | `npm run demo:reset` |

## 2. 目录所有权

| 目录 | Owner |
|---|---|
| `app/` `components/` `public/` `styles/` | demo-frontend |
| `prisma/` `lib/` `scripts/` | demo-backend |
| `tests/` `e2e/` `playwright.config.ts` | demo-qa |
| `docs/` 根配置 | demo-orchestrator |

同一目录同一时间只允许一个 Agent 写入。

## 3. 路由表

| # | 路由 | 页面 | 说明 |
|---|---|---|---|
| 1 | `/login` | 登录 | 三个演示账号（业务员 / 投标负责人 / 部门负责人） |
| 2 | `/` | 工作台 | 待办、临近截止 |
| 3 | `/notices` | 标讯列表 | 关键词 / AI 分类 / 匹配状态 / 地区筛选 |
| 4 | `/notices/[id]` | 标讯详情 | PDF + 解析结果 + 立项 |
| 5 | `/opportunities/[id]` | 商机详情 | 阶段条 + 需求行 |
| 6 | `/opportunities/[id]/match` | 供应商匹配 | 候选、理由、缺失能力、AI 询价沟通清单 |
| 7 | `/opportunities/[id]/quotes` | 询价与报价 | 发送、录入、比价、沟通清单复用 |
| 8 | `/opportunities/[id]/cost` | 推荐与成本 | 规则评分 + AI 综合建议、成本卡 |
| 9 | `/opportunities/[id]/documents` | 报价文件 | 生成、下载、递交 |
| 10 | `/logs` | 操作日志 | 查询、改前改后 |
| 11 | `/suppliers` | 供应商管理 | 列表 + 新增/编辑弹窗 + 拉黑 |
| 12 | `/opportunities` | 进行中投标 | 入围→文件就绪且未过截止的项目 |
| 13 | `/history` | 历史投标 | 已完成/已过期/已作废/流标，排除进行中 |
| 14 | `/users` | 用户管理 | 仅负责人/管理员；账号与密码维护 |
| 15 | `/crawl-runs` | 爬虫记录 | 仅负责人/管理员；每轮起止与新增明细 |
| 16 | `/approvals` | 审批中心 | 仅投标负责人/管理员；立项审批 + 最终核价 |
| 17 | `/skills` | 技能管理 | 仅负责人/管理员；5 类 Skill 概览与当前启用版本 |
| 18 | `/skills/[type]` | 技能详情 | 上传 ZIP、解析记录、设为当前、恢复默认 |

跳转关系：

```
/login → /
/ → /notices → /notices/[id] --提交立项--> /approvals --审批通过--> /opportunities/[id]
/opportunities/[id] → match → quotes → cost → documents
/opportunities/[id] → /logs?bizId=[id]
```

## 4. 数据契约

Demo 核心表：`sys_user`、`opportunity`、`supplier`、`supplier_quote`、`operation_log`；辅助表：`approval`（审批）、`skill_package`（Skill 包与启用状态）、`ai_parse_job` / `ai_run`（AI 异步解析）、`crawl_run`（爬虫记录）。

SQLite 适配要求：

- 不使用 `String[]`，地区等字段存 JSON 字符串；
- 不使用 `JsonB`，JSON 字段用 `String` 存，应用层 `JSON.parse`；
- 不使用 `@db.Timestamptz`，用普通 `DateTime`；
- 不使用数据库触发器和部分唯一索引，约束放应用层；
- 金额用 `Decimal`，展示时格式化为元。

字段以 `bid-system-docs/db/schema.prisma` 为准，SQLite 版由 backend 在 `prisma/schema.prisma` 中落地。

### 已确认的实现约定（以 D1 代码为准）

- **商机表兼任标讯与项目**：`opportunity` 一条记录既是被抓取的标讯，也是立项后的投标项目；立项是原地提升，不新建行。
- **主键用 Int 自增**（SQLite 限制），DTO 统一输出十进制字符串；前端按字符串使用。
- **立项后的标讯状态**存于 `parsedJson.notice.status`：`NEW` / `PROJECT_PENDING` / `PROJECT_CREATED` / `PROJECT_REJECTED` / `IGNORED`，不新增列。
- **立项需审批**：业务员提交立项后为 `PROJECT_PENDING`；投标负责人在审批中心通过后，阶段置为 `SHORTLISTED`（入围/待询价）、写入项目编号，状态变为 `PROJECT_CREATED`；驳回则为 `PROJECT_REJECTED` 并记录原因。`NEW` 只用于尚未提交立项的标讯。
- **最终核价需审批**：成本卡保存后由业务员「提交核价审批」，生成 `FINAL_PRICE` 审批单；投标负责人通过后签署成本卡、写入 `bidPrice` 并推进到 `PRICED`。审批中的成本卡不可修改。
- **审批表** `approval` 同时承载 `PROJECT_CREATE` / `FINAL_PRICE`，状态 `PENDING` / `APPROVED` / `REJECTED`，保留 `payloadJson` 快照、审批人、审批意见与时间。
- **询价沟通清单**存于 `opportunity.inquiry_checklist_json`（`inquiry_checklist_at` / `inquiry_checklist_model` 记录生成时间与模型），结构为 `{ summary, items[], source, model, generatedAt }`；每条包含 `category`、`title`、`detail`、`question`、`priority`。发送询价前由业务员触发 AI 生成，报价页复用同一份清单。
- 业务编号列：`supplier.supplier_code`（SUP-001…）、`supplier_quote.quote_no`（QUOTE-001…）。
- `updateRequirements` 会在服务端重算 `amount = qty * unitPrice`，前端不要自己算。
- **AI 分类筛选**：`classification` 取自 `parsedJson.classification`（`SIMPLE` / `COMPLEX` / `UNKNOWN`），列表页按此过滤并展示「AI 分类」标签；筛选实现为对紧凑 JSON 片段的 `contains` 匹配，空值显示「待解析」。
- **标讯来源** `source` 存 code，列表与详情展示 `sourceLabel`：
  `ccgp` 中国政府采购网、`ggzy` 全国公共资源交易平台、`gd_zfcg` 广东省政府采购网、`demo` 演示数据。

### JSON 字段形状

```jsonc
// opportunity.parsedJson
{
  "classification": "SIMPLE",          // SIMPLE / COMPLEX / UNKNOWN
  "classificationReason": "标准品，规格清晰",
  "confidence": 0.92,
  "fields": {
    "projectLocation": "广东省广州市",
    "product": "劳保用品",
    "specification": "详见清单",
    "unit": "批",
    "quantity": 1,
    "batch": "一次性供货",
    "delivery": "合同签订后 15 日内",
    "acceptance": "按国家标准验收",
    "payment": "验收后 30 日付款"
  },
  "missing": ["验收方式", "供货批次"]
}

// opportunity.files / bidFiles
[{ "name": "DEMO-001.pdf", "type": "TENDER", "path": "/demo/DEMO-001.pdf", "size": 120000 }]

// supplier.categories
"[{\"code\":\"0101\",\"name\":\"劳保\"}]"

// supplier.qualifications
"[{\"type\":\"BUSINESS_LICENSE\",\"file_path\":\"/demo/cred/sup-001.jpg\",\"expires_at\":\"2028-01-01\"}]"

// supplierQuote.items
"[{\"line_no\":1,\"name\":\"防护手套\",\"spec\":\"12双/包\",\"unit\":\"包\",\"qty\":200,\"unit_price\":18.5,\"amount\":3700,\"lead_days\":7}]"
```


### 匹配与报价 DTO

```ts
// matchSuppliers 返回元素
{
  supplierId: string;
  supplierCode: string | null;
  name: string;
  categories: string[];
  regions: string[];
  contactPhoneMasked: string | null;
  rating: number | null;
  quoteCount: number;
  dealCount: number;
  matchScore: number;          // 0-100，规则算出
  reasons: string[];           // ["品类匹配：劳保", "覆盖广东"]
  missing: string[];           // ["无食品经营资质"]
  blacklisted: boolean;
  credentialExpired: boolean;
}

// listQuotes 返回元素
{
  id: string;
  quoteNo: string | null;
  supplierId: string;
  supplierName: string;
  finalCost: number;           // 比价只看这个
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  leadDays: number | null;
  validUntil: string | null;
  status: "DRAFT" | "RECEIVED" | "NORMALIZED" | "INVALID";
  isSelected: boolean;
  items: { name: string; spec: string; qty: number; unitPrice: number; amount: number }[];
}
```

### 成本与文件 DTO

```ts
// getCost / saveCost 返回
{
  opportunityId: string;
  supplierId: string | null;
  supplierName: string | null;
  quoteId: string | null;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  landedCost: number;        // 货值 + 运费 + 税费 + 其他
  targetMargin: number;      // 0-1
  suggestedPrice: number;    // landed / (1 - margin)，保留 2 位
  signedAt: string | null;
  signedBy: string | null;
}

// runCompliance 元素
{ key: string; label: string; pass: boolean; hint?: string }
```

### 供应商管理 DTO

```ts
// listSuppliers 返回元素
{
  id: string;
  supplierCode: string | null;
  name: string;
  shortName: string | null;
  supplierType: "MANUFACTURER" | "TRADER" | "AGENT" | "OTHER";
  regionCode: string | null;
  regionName: string | null;
  contactName: string | null;
  contactPhone: string | null;
  categories: { code: string; name: string }[];
  regions: string[];
  quoteCount: number;
  dealCount: number;
  rating: number | null;
  blacklisted: boolean;
  status: "ACTIVE" | "INACTIVE" | "BLACKLISTED";
  remark: string | null;
  credentialExpired: boolean;
}

// getSupplier 在列表字段基础上追加
{
  creditCode: string | null;
  address: string | null;
  paymentTerms: string | null;
  capacity: number | null;
  moq: number | null;
  qualifications: { type: string; file_path?: string; number?: string; expires_at?: string }[];
  createdAt: string;
}

// createSupplier / updateSupplier 入参
{
  name: string;                    // 必填
  shortName?: string;
  supplierType: "MANUFACTURER" | "TRADER" | "AGENT" | "OTHER";
  creditCode?: string;
  regionCode?: string;
  address?: string;
  contactName?: string;
  contactPhone?: string;
  categories: { code: string; name: string }[];
  regions: string[];
  capacity?: number;
  moq?: number;
  paymentTerms?: string;
  quoteCount?: number;
  dealCount?: number;
  rating?: number;
  remark?: string;
}
```

### 标讯人工编辑入参

`updateNotice` 只传需要修改的字段，未传的保持不变：

```ts
{
  id: string;
  title?: string;
  projectCode?: string | null;
  purchaser?: string | null;
  agency?: string | null;
  regionCode?: string | null;
  budgetAmount?: number | null;
  publishAt?: string | null;         // ISO
  signupDeadline?: string | null;
  bidDeadline?: string | null;
  openAt?: string | null;
  depositRequired?: boolean | null;
  caRequired?: boolean | null;
  categoryCode?: string | null;
  classification?: "SIMPLE" | "COMPLEX" | "UNKNOWN";
  classificationReason?: string | null;
  fields?: Partial<Record<string, string | number>>;
  missing?: string[];
  requirements?: RequirementDraft[];
}
```

需求行保存时服务端按 `qty × unitPrice` 重算金额；传空数组表示清空。

### 进行中投标

- 阶段范围：`SHORTLISTED` / `SOURCING` / `QUOTED` / `SUPPLIER_SELECTED` / `VERIFIED` / `PRICED` / `DOC_READY`；
- 排除 `SUBMITTED`、`WON`、`LOST`、`ABANDONED`、`FAILED` 与 `NEW`；
- 仅返回 `bidDeadline > now` 的记录，已过截止的一律不出现；
- 列表项：项目、采购人、地区、阶段、截止与剩余天数、负责人、有效报价/总报价、选定供应商、投标价。

### 历史投标

- 已完成：`SUBMITTED` / `WON` / `LOST`；
- 已过期：`SHORTLISTED`→`DOC_READY` 且 `bidDeadline <= now`；
- 已作废：`ABANDONED`；流标：`FAILED`；
- **正常进行中（入围→文件就绪且未过截止）不会返回**；
- `status` 筛选：`ALL` / `COMPLETED` / `EXPIRED` / `ABANDONED` / `FAILED`；
- 列表项在「进行中投标」字段基础上增加 `historyStatus`。

### 用户与登录

- 登录改为数据库校验：`sha256` 密码 + 启用状态，成功后写 `user.login` 日志；
- 角色：`BIDDER` 业务员、`SOURCING` 寻源、`BID_LEAD` 投标负责人、`MANAGER` 部门负责人、`ADMIN` 管理员；
- 用户管理仅 `MANAGER` / `ADMIN` 可调用，所有接口校验 `actorId` 角色；
- 审批中心仅 `BID_LEAD` / `ADMIN` 可调用；立项与核价审批只允许这两个角色；
- 技能管理仅 `MANAGER` / `ADMIN` 可调用；Skill ZIP 与解析记录按类型独立管理；
- 职责分离：投标负责人不能提交立项/核价申请，也不能审批自己提交的申请；
- 不允许修改自己的角色/状态，不允许删除自己；
- 至少保留一个启用状态的负责人/管理员；
- 日志不记录密码或哈希；
- 侧边栏「用户管理」仅负责人/管理员可见。

### 爬虫运行记录

- 表：`crawl_run`，字段：source、started_at、finished_at、status、scanned_count、new_count、items_json、error_message；
- `items_json` 保存本轮新增标讯快照：`[{noticeId, externalId, title}]`；
- 页面仅负责人/管理员可见，接口用 `actorId` 校验；
- 支持来源、状态筛选与分页；
- 状态：RUNNING / SUCCESS / PARTIAL / FAILED / STOPPED。

### 询价与定商

- 报价页只负责录入/编辑，不再手动「选定」；
- 报价页「完成询价」调用 `startQuoteRecommendation`，把阶段从 `SOURCING` 推进到 `QUOTED`（界面显示「待定商」），再进入 `/opportunities/[id]/selection` 定商页；
- `SOURCING → QUOTED` 门禁：至少 1 家有效报价；分组询价时还要求每个物料组至少有一家已录入金额的有效报价；
- 定商页在 `QUOTED` / 待定商阶段展示推荐：分组询价展示供应商组合推荐，非分组展示最终报价推荐；
- 分组询价在定商页采用组合时调用 `applyGroupQuotePlan`；非分组采用报价时调用 `selectQuote`；成功后阶段才从 `QUOTED` 推进到 `SUPPLIER_SELECTED`（定商）；
- 定商完成后通过「提交审批」调用 `submitCostForApproval`，阶段进入 `VERIFIED`（核实），由投标负责人核价审批；
- 规则评分先按落地成本、交期、供应商评分、资质有效期给出候选排序；DeepSeek 再结合项目预算、采购内容、报价明细、交期、资质与风险，输出「AI 综合建议」和推荐 quoteId；
- 推荐 ID 必须属于当前有效报价，模型输出不合格或无 Key/超时时自动回落到规则建议；
- 建议缓存于 `opportunity.quote_advice_json / _at / _model`，报价新增、修改或定商后失效；
- 黑名单供应商与无效报价不参与推荐。

### 供应商资质档案

- 匹配页每个候选供应商可打开「档案」弹窗；
- 展示营业执照、厂区照片（多张）、完税证明、店面门头照片、其他资质；
- 每项显示编号、有效期、核验状态（待核验/已核验/已过期），图片可查看原图；
- 「确认资质已核验」更新 `qualifications[].verified_at` 并写 `supplier.credentials_verified` 日志；
- 过期状态仍由 `expires_at` 判断，不因核验而改变。

### 文件类型与投标递交

- `DemoFile.type`：`QUOTE` 报价文件、`BID_DOC` 标书文件，前端按类型分栏展示，不能混排；
- 完成条件：阶段 `DOC_READY` 且已生成报价文件；
- `submitBid` 成功后阶段变 `SUBMITTED`、写入 `bidAt` 与 `bid.submit` 日志；
- 已投标项目从「进行中投标」移除，进入「历史投标」。

## 5. Server Action 契约

统一返回：

```ts
type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string };
```

| Action | 入参 | 出参 |
|---|---|---|
| `login` | `{ username, password }` | `{ userId, name, role }` |
| `listNotices` | `{ keyword?, region?, matchStatus?, stage?, classification?, page?, pageSize? }` | `{ items, total }` |
| `getNotice` | `{ id }` | `NoticeDetail` |
| `updateNotice` | `{ id, title?, 基础字段?, classification?, fields?, missing?, requirements? }` | `{ id }` |
| `ignoreNotice` | `{ id }` | `{ id }` |
| `createCaseFromNotice` | `{ noticeId, actorId? }` | `{ status: "PENDING" \| "APPROVED", approvalId?, opportunityId?, caseNo?, created? }`（提交审批；已立项则幂等返回 APPROVED） |
| `listApprovals` | `{ actorId, type?, status?, page?, pageSize? }` | `{ items, total }`（仅 BID_LEAD / ADMIN） |
| `approveApproval` | `{ approvalId, actorId, note? }` | `{ opportunityId, stage? }`（仅 BID_LEAD / ADMIN） |
| `rejectApproval` | `{ approvalId, actorId, note }` | `{ opportunityId }`（驳回原因必填） |
| `submitCostForApproval` | `{ opportunityId, actorId? }` | `{ approvalId, stage }`（保存成本卡后提交核价） |
| `getInquiryChecklist` | `{ opportunityId }` | `InquiryChecklist \| null` |
| `getQuoteAdvice` | `{ opportunityId }` | `QuoteAdvice \| null` |
| `generateQuoteAdvice` | `{ opportunityId, actorId? }` | `QuoteAdvice`（DeepSeek 综合建议；失败规则兜底） |
| `listSkillOverview` | `{ actorId }` | `SkillOverviewItem[]`（5 类概览） |
| `listSkillPackages` | `{ type, actorId }` | `SkillPackageList`（当前启用 + 历史版本） |
| `activateSkillPackage` | `{ packageId, actorId }` | `{ id }`（同类只保留一个启用） |
| `resetDefaultSkill` | `{ type, actorId }` | `{ id }`（切回系统内置默认） |
| `POST /api/skills/upload` | multipart：`file` / `type` / `actorId` | `SkillPackageSummary`（解析 ZIP 元数据） |
| `generateInquiryChecklist` | `{ opportunityId, actorId? }` | `InquiryChecklist`（DeepSeek 生成；失败自动规则兜底） |
| `getOpportunity` | `{ id }` | `OpportunityDetail` |
| `updateRequirements` | `{ opportunityId, lines }` | `{ opportunityId }` |
| `matchSuppliers` | `{ opportunityId }` | `SupplierMatch[]` |
| `createInquiry` | `{ opportunityId, supplierIds[] }` | `{ inquiryIds[] }` |
| `listQuotes` | `{ opportunityId }` | `Quote[]` |
| `upsertQuote` | `{ opportunityId, supplierId, ... }` | `{ quoteId }` |
| `selectQuote` | `{ opportunityId, quoteId }` | `{ stage, selectedQuoteId }` |
| `recommendQuotes` | `{ opportunityId }` | `{ items: QuoteRecommendationItem[] }` |
| `matchSuppliers` | `{ opportunityId }` | `SupplierMatch[]` |
| `createInquiry` | `{ opportunityId, supplierIds[] }` | `{ inquiryCount, stage }` |
| `startQuoteRecommendation` | `{ opportunityId, actorId? }` | `{ stage }`（至少 1 家有效报价、分组每组已录价时把 SOURCING 推进到 QUOTED 待定商） |
| `listQuotes` | `{ opportunityId }` | `QuoteSummary[]` |
| `upsertQuote` | `{ opportunityId, supplierId, ... }` | `{ quoteId }` |
| `transition` | `{ opportunityId, to, reason? }` | `{ stage }` |
| `advanceToSourcing` | `{ opportunityId }` | `{ stage }` |
| `getCost` | `{ opportunityId }` | `CostSheet` |
| `saveCost` | `{ opportunityId, goodsCost, freightCost, taxCost, otherCost, targetMargin }` | `CostSheet` |
| ~~`signCost`~~ | `{ opportunityId }` | 旧版直接签署；已被 `submitCostForApproval` + 核价审批取代，阶段门禁不再放行 |
| `generateDocument` | `{ opportunityId }` | `{ fileUrl, fileName, generatedAt }`（报价文件） |
| `generateBidDocument` | `{ opportunityId }` | `{ fileUrl, fileName, generatedAt }`（标书文件） |
| `runCompliance` | `{ opportunityId }` | `{ items: ComplianceItem[], passed: boolean }` |
| `getDocuments` | `{ opportunityId }` | `{ files: DemoFile[], documentCompanyId }` |
| `submitBid` | `{ opportunityId, actorId? }` | `{ stage: "SUBMITTED" }` |
| `getCost` | `{ opportunityId }` | `CostSheet` |
| `saveCost` | `{ opportunityId, ... }` | `{ opportunityId }` |
| `generateDocument` | `{ opportunityId }` | `{ fileUrl }` |
| `runCompliance` | `{ opportunityId }` | `{ items[] }` |
| `listLogs` | `{ bizType?, bizId?, userId?, page? }` | `{ items, total }` |
| `listActiveBids` | `{ keyword?, stage?, page?, pageSize? }` | `{ items, total }` |
| `listBidHistory` | `{ keyword?, status?, page?, pageSize? }` | `{ items, total }` |
| `login` | `{ username, password }` | `{ id, username, displayName, role }` |
| `listUsers` | `{ actorId, keyword?, role?, status?, page? }` | `{ items, total }` |
| `createUser` | `{ actorId, username, displayName, role, password, status? }` | `{ id }` |
| `updateUser` | `{ actorId, id, username?, displayName?, role?, status? }` | `{ id }` |
| `resetUserPassword` | `{ actorId, id, password }` | `{ id }` |
| `deleteUser` | `{ actorId, id }` | `{ id }` |
| `listCrawlRuns` | `{ actorId, source?, status?, page?, pageSize? }` | `{ items, total }` |
| `listSuppliers` | `{ keyword?, status?, page?, pageSize? }` | `{ items, total }` |
| `getSupplier` | `{ id }` | `SupplierDetail` |
| `createSupplier` | `SupplierInput` | `{ id }` |
| `updateSupplier` | `{ id, ...SupplierInput }` | `{ id }` |
| `setSupplierBlacklist` | `{ id, blacklisted, reason? }` | `{ id, blacklisted, status }` |
| `deleteSupplier` | `{ id }` | `{ id }` |
| `verifySupplierCredentials` | `{ supplierId, actorId }` | `{ id, verifiedAt }` |
| `resetDemo` | `{}` | `{ ok: true }` |

## 6. 状态与流转

`opportunity.match_status`：

```
PENDING | MATCHED | UNMATCHED | IGNORED
```

`opportunity.stage`：

```
NEW → SHORTLISTED → SOURCING → QUOTED → SUPPLIER_SELECTED
    → VERIFIED → PRICED → DOC_READY → SUBMITTED → WON | LOST
```

任意阶段可转 `ABANDONED` / `FAILED`，必须填原因。

阶段展示文案：`SOURCING` = 询价，`QUOTED` = 待定商，`SUPPLIER_SELECTED` = 定商。

`SOURCING → QUOTED` 由询价页的「完成询价」显式触发：服务端校验至少 1 家有效报价（分组询价要求每个物料组都有有效报价金额）后才推进；推进前「定商」模块不开放，不能提前查看或操作。`QUOTED → SUPPLIER_SELECTED` 由定商页采用报价/供应商组合（`selectQuote` / `applyGroupQuotePlan`）触发。

「作废」= `transition({ opportunityId, to: "ABANDONED", reason })`，前端必须要求填写原因并二次确认；作废后从「进行中投标」移除。

立项是原地提升：`createCaseFromNotice` 只创建 `PROJECT_CREATE` 审批单并把标讯状态置为 `PROJECT_PENDING`；投标负责人通过后，才把 `projectCode` 写成 `BID-YYYYMMDD-0001`、`stage` 置为 `SHORTLISTED`（入围）、`parsedJson.notice.status` 置为 `PROJECT_CREATED`，仍是同一条 `id`。重复提交幂等；已立项再次提交返回 `status="APPROVED"`。

门禁：

| 流转 | 条件 |
|---|---|
| `SOURCING → QUOTED` | 至少 1 家有效报价；分组询价每个物料组至少有一家已录价 |
| `QUOTED → SUPPLIER_SELECTED` | 已采用一套有效报价/完整供应商组合（分组询价需所有物料组都有选择） |
| `SUPPLIER_SELECTED → VERIFIED` | 已选定供应商/组合，业务员提交核价审批 |
| `VERIFIED → PRICED` | 成本卡已保存，且投标负责人核价审批通过（签署记入成本卡） |
| `PRICED → DOC_READY` | 报价文件已生成 |
| `DOC_READY → SUBMITTED` | 已生成报价文件 |

不满足时：按钮置灰，hover 显示缺项。

### AI 与规则边界（Demo 现状）

| 能力 | 当前实现 | 是否调用大模型 |
|---|---|---|
| 标讯解析 / 分类 / 需求行拆分 | DeepSeek 异步解析 PDF 文本，输出分类、字段、缺失项、标的明细 | 是 |
| 询价沟通清单 | DeepSeek 生成确认要点与话术；失败自动规则兜底 | 是 |
| 供应商匹配 | 品类 + 地区 + 资质 + 评分 + 历史的规则评分 | 否 |
| 报价推荐 | 规则评分候选 + DeepSeek 综合建议；推荐 ID 校验、失败规则兜底 | 是（建议层，最终由业务员采用、投标负责人核价） |
| 报价文件 / 标书文件 | 固定 HTML 模板填充，不做生成式写作 | 否 |

页面口径：真实模型能力标「AI 解析」「AI 生成沟通清单」「AI 综合建议」；规则排序标「规则评分」，规则兜底标「规则兜底」，不把纯规则能力标成 AI。

### 技能管理

- 5 类 Skill：招标内容识别划分、供应商匹配选择、询价沟通清单生成、报价推荐、报价文件和标书文件生成；
- 数据统一存 `skill_package`，`type` 区分；每类一个系统内置默认版本（`is_builtin=true`），同类只允许一个 `is_active=true`；
- 上传 ZIP 存到 `storage/skills/<type>/<timestamp>-<uuid>-<filename>.zip`，同时记录 `files_json`（ZIP 文件清单）与 `manifest_json`（解析元数据）；
- 解析优先读取 `manifest.json` / `skill.json` / `package.json`，其次读取 `SKILL.md` frontmatter（name / version / description），都缺失时用文件名和 1.0.0 兜底；
- 页面提供当前启用 Skill（名称、版本、描述、来源、解析文件数）、上传并解析、设为当前、恢复默认；
- 恢复默认只切换启用项，不删除已上传 ZIP；`demo:reset` 会清空 `storage/skills` 并重建默认记录；
- Demo 阶段该模块负责记录与选择；具体任务运行时读取并执行 Skill 包的接入为下一步。

### 模块开放顺序（页面门禁）

| 模块 | 开放条件 | 未开放时 |
|---|---|---|
| 商机详情 | 始终可看 | — |
| 供应商匹配 | 立项审批通过（`SHORTLISTED`+） | 导航隐藏；直接访问显示锁定页 |
| 询价与报价 | 已发送询价（`SOURCING`+） | 同上 |
| 定商 | 询价页点击「完成询价」进入待定商（`QUOTED`+） | 同上，提示还差几家有效报价 |
| 核实 | 定商完成（`SUPPLIER_SELECTED`+） | 同上，提示先完成定商 |
| 报价文件 | 最终核价审批通过（`PRICED`+） | 同上 |

- 侧边模块 Tab、顶部快捷按钮、「下一步」步骤卡只展示已开放模块；
- 直接输入未开放模块 URL 时，布局层统一拦截并显示「暂未开放」锁定页，提供“去当前步骤”入口；
- 阶段切换后由 `OpportunityStageProvider` 重新拉取阶段，SPA 跳转不会停留在旧权限；
- `ABANDONED` / `FAILED` 仅保留商机详情与操作日志可查看。

## 7. 共享组件

| 组件 | Props | 说明 |
|---|---|---|
| `AppShell` | `{ children }` | 左侧菜单 + 顶部栏 |
| `PageHeader` | `{ title, subtitle?, actions? }` | 页面标题区 |
| `StatusTag` | `{ kind: 'match'\|'stage'\|'quote', value }` | 状态色块 |
| `DataTable` | `{ columns, rows, empty? }` | 统一表格 |
| `FilterBar` | `{ children }` | 筛选区容器 |
| `EmptyState` | `{ title, description?, action? }` | 空态 |
| `Money` | `{ value, currency? }` | 金额格式化 |
| `StageBar` | `{ stage }` | 阶段进度条 |
| `ScoreBreakdown` | `{ items: { label, score, max }[] }` | 评分明细 |

## 8. 种子数据

### 用户

| 账号 | 密码 | 角色 |
|---|---|---|
| `demo` | `demo123` | BIDDER（业务员） |
| `manager` | `demo123` | MANAGER（部门负责人） |
| `bidlead` | `demo123` | BID_LEAD（投标负责人） |

### 标讯

| 业务编号 | 类型 | match_status | 用途 |
|---|---|---|---|
| `DEMO-001` | 简单（劳保用品） | MATCHED | 主流程 |
| `DEMO-002` | 复杂（非标/图纸） | MATCHED | 展示缺失项 |
| `DEMO-003` | 不匹配 | UNMATCHED | 展示过滤 |

背景数据 50 条，`match_status` 为 `MATCHED` 或 `UNMATCHED` 混合。

> 种子不预建立“已立项”的商机：三条核心标讯初始都是 `stage = NEW`、`parsedJson.notice.status = NEW`，演示时现场点“提交立项”，再用 `bidlead` 在审批中心通过。

### 供应商

| 编号 | 说明 |
|---|---|
| `SUP-001`~`SUP-008` | 正常，覆盖主品类 |
| `SUP-009` | 资质过期 |
| `SUP-010` | 黑名单 |

### 报价（DEMO-001）

| 编号 | 供应商 | final_cost | 交期 | 特点 |
|---|---|---|---|---|
| `QUOTE-001` | SUP-001 | 118000 | 7 天 | 最低价，资质全 |
| `QUOTE-002` | SUP-002 | 121500 | 5 天 | 交期最快 |
| `QUOTE-003` | SUP-003 | 115000 | 15 天 | 最便宜，交期不满足 |

### 文件

```
public/demo/DEMO-001.pdf
public/demo/DEMO-002.pdf
public/demo/DEMO-003.pdf
public/demo/quotes/QUOTE-001.pdf
public/demo/quotes/QUOTE-002.pdf
public/demo/quotes/QUOTE-003.pdf
public/demo/templates/price-sheet.docx
```

## 9. 视觉规范

| 项目 | 值 |
|---|---|
| 主色 | `#2563eb` |
| 背景 | `#f8fafc` |
| 卡片 | `#ffffff`，圆角 8px，边框 `#e5e7eb` |
| 正文 | 14px，`#0f172a` |
| 次要文字 | 12–13px，`#64748b` |
| 状态色 | 灰 `#94a3b8`、蓝 `#2563eb`、橙 `#f59e0b`、绿 `#16a34a`、红 `#dc2626` |
| 表格行高 | 44px |
| 内容区最大宽度 | 1440px |

## 10. 变更记录

| 日期 | 版本 | 变更 | 变更人 |
|---|---|---|---|
| 2026-11-24 | v0.1 | 初版，冻结路由、Action、状态与种子 | orchestrator |
