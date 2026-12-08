# AI 调用点与提示词清单

> 用途：代码 review 时的对照表。
> 仓库根目录：项目根。所有行号以当前 `main` 为准。

## 1. 总览

```text
                    ┌─────────────────────────────┐
                    │ lib/ai/deepseek.ts:41        │
                    │ chatJson()  ★ 唯一出网点     │
                    └──────────────┬──────────────┘
                                   │
        ┌──────────────┬───────────┴───────────┬──────────────┐
        │              │                       │              │
   [1] 标讯解析   [2] 询价清单           [3] 报价建议    [4] 供应商推荐
   worker.ts:135  inquiry.ts:101  quote-advice.ts:150  supplier.ts:347
   异步 worker     页面按钮 / 同步        页面按钮 / 同步      页面按钮 / 同步
```

| 序号 | 能力 | 调用方式 | 模型调用位置 | 失败兜底 |
|---|---|---|---|---|
| 1 | 标讯文档解析 | 异步任务队列 | `scripts/ai/worker.ts:135` | 任务重试 3 次，失败记 FAILED |
| 2 | 询价沟通清单 | 同步 Server Action | `lib/actions/inquiry.ts:101` | 规则清单 `buildFallbackChecklist` |
| 3 | 报价建议 | 同步 Server Action | `lib/actions/quote-advice.ts:150` | 规则建议 `buildFallbackQuoteAdvice` |
| 4 | 供应商推荐 | 立项后自动 / 手动重跑 | `lib/actions/supplier.ts:347` | 规则排序 `buildFallbackSupplierRecommendation` |
| 5 | Skill 业务规则解析 | 上传 Skill 时同步 | `lib/skill-rules.ts:64` | 标题段落提取兜底 |
| 6 | AI 标讯筛选 | 同步 / worker 后置 | `lib/actions/notice-screening.ts:143` | 分类+置信度规则兜底 |

除以上 6 处，代码里没有任何其他大模型调用。

## 2. 统一网关

文件：`lib/ai/deepseek.ts`

| 方法 | 行号 | 作用 |
|---|---|---|
| `getDeepSeekConfig()` | `:12` | 读取 `DEEPSEEK_API_KEY / BASE_URL / MODEL`；无 Key 返回 `null` |
| `stripCodeFence()` | `:30` | 去掉模型返回的 ```json 包裹 |
| `chatJson()` | `:41` | 发请求、校验 HTTP、解析外层 JSON、解析内容 JSON |
| `DeepSeekJsonResult` | `:34` | 返回 `json / raw / latencyMs / usage` |

固定参数（当前不可按调用覆盖）：

```text
temperature   0.1
max_tokens    4096
response_format  json_object
messages      system + user 两条
timeout       默认 180s（调用方可传 timeoutMs）
```

配置项：`.env` 的 `DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL`。

## 3. 调用点明细

### 3.1 AI 标讯文档解析（异步）

| 项目 | 内容 |
|---|---|
| 业务入口 | 爬虫入库后自动投递；也可 `npm run ai:enqueue` 补投 |
| 任务表 | `ai_parse_job`（`prisma/schema.prisma:375`） |
| 执行进程 | `scripts/ai/worker.ts`，systemd 单元 `bidops-ai-worker` |
| 触发代码 | `scripts/crawler/crecgec.ts:476`、`crccep.ts:341`、`crecgec-backfill.ts:133`、`scripts/ai/enqueue.ts:23` |
| 取任务 | `worker.ts:229` `claimJob()`：`PENDING → RUNNING`，`attempts+1`，条件更新防并发 |
| 主循环 | `worker.ts:249` `main()`：5 秒轮询、`--once`、SIGINT 优雅退出 |
| 单任务处理 | `worker.ts:94` `processJob()` |
| PDF 取文 | `scripts/ai/pdf-text.ts:35` `extractPdfText()` |
| 模型调用 | `worker.ts:135` |
| 结果解析 | `scripts/ai/extract-document.ts:38` `parseExtraction()` |
| 回写 | `opportunity.parsed_json / ai_missing / parse_confidence / parse_model / parsed_at` |
| 调用记录 | `ai_run`（`schema.prisma:394`），`taskType=EXTRACT` |
| 操作日志 | `operation_log.action = ai.parse_document` |
| 提示词版本 | `document-extract-v1`（`lib/ai/prompts/document-extract/index.ts:9`） |
| 重试 | `attempts < 3` 回 `PENDING`，否则 `FAILED`（`worker.ts:281`） |
| 跳过条件 | 无 PDF、PDF 抽不出文本（<80 字符，疑似扫描件）→ `SKIPPED` |

输入限制：文档文本截断 5 万字符（`worker.ts:27` `MAX_DOCUMENT_CHARS`）。

#### 提示词方法

| 方法 | 位置 | 说明 |
|---|---|---|
| `PROMPT_VERSION` | `lib/ai/prompts/document-extract/index.ts:9` | `document-extract-v1` |
| `SYSTEM_PROMPT` | `:11` | 解析规则、注入防护、只输出 JSON |
| `buildUserPrompt(documentText)` | `:22` | 固定 JSON 结构 + 文档文本 |
| `parseExtraction(value)` | `scripts/ai/extract-document.ts:38` | 模型输出 → `ParsedNotice`，逐字段兜底 |

#### 输出契约

```json
{
  "classification": "SIMPLE | COMPLEX | UNKNOWN",
  "classificationReason": "一句话理由",
  "confidence": 0.0,
  "fields": {
    "projectLocation": null, "product": null, "specification": null,
    "unit": null, "quantity": 1, "batch": null,
    "delivery": null, "acceptance": null, "payment": null
  },
  "missing": ["项目地点", "数量"],
  "requirements": [{ "lineNo": 1, "name": "", "spec": "", "unit": "", "qty": 1, "remark": null }]
}
```

硬约束：

- `missing` 只保留 9 个白名单标签；
- `classification` 非法 → `UNKNOWN`；
- `confidence` clamp 到 0-1；
- `requirements` 最多 100 行；
- 未知字段静默丢弃。

---

### 3.2 AI 询价沟通清单（同步）

| 项目 | 内容 |
|---|---|
| 业务入口 | `components/inquiry-checklist.tsx:160` |
| Server Action | `lib/actions/inquiry.ts:62` `generateInquiryChecklist()` |
| 读取 | `lib/actions/inquiry.ts:28` `getInquiryChecklist()` |
| 模型调用 | `lib/actions/inquiry.ts:101` |
| 超时 | 35s |
| 结果归一化 | `lib/inquiry-checklist.ts:53` `normalizeAiChecklist()` |
| 规则兜底 | `lib/inquiry-checklist.ts:97` `buildFallbackChecklist()` |
| 读取函数 | `lib/inquiry-checklist.ts:267` `readInquiryChecklist()` |
| 存储 | `opportunity.inquiry_checklist_json / at / model` |
| 操作日志 | `operation_log.action = inquiry.checklist` |
| 提示词版本 | `inquiry-checklist-v1`（仅代码内标记，未入库） |

#### 提示词方法

| 方法 | 位置 | 说明 |
|---|---|---|
| `PROMPT_VERSION` | `lib/ai/prompts/inquiry-checklist/index.ts:10` | `inquiry-checklist-v1` |
| `INQUIRY_CHECKLIST_SYSTEM_PROMPT` | `:12` | 角色、5-8 条、9 类分类、JSON 结构 |
| `buildInquiryChecklistPrompt(ctx)` | `:49` | 项目信息 + 缺失字段 + 最多 12 行需求 |
| `InquiryChecklistContext` | `:37` | 提示词输入契约 |
| `normalizeAiChecklist(...)` | `lib/inquiry-checklist.ts:53` | 校验并排序，**少于 3 条返回 null** |
| `buildInquiryChecklistPrompt` 输入 | `lib/ai/prompts/inquiry-checklist/index.ts:50` | `requirements.slice(0, 12)` |

#### 输出契约

```json
{
  "summary": "2-3 个风险点",
  "items": [
    {
      "category": "规格型号 | 数量单位 | 交付安排 | 验收标准 | 价格税费 | 包装运输 | 质保售后 | 资质文件 | 其他",
      "title": "确认项标题",
      "detail": "为什么必须确认",
      "question": "可直接发给供应商的话术",
      "priority": "HIGH | MEDIUM | LOW"
    }
  ]
}
```

硬约束：

- `category` 不在 9 个白名单 → `其他`；
- `priority` 非法 → `MEDIUM`；
- 有效条目 < 3 → 整份结果作废，走规则兜底；
- 条目 > 8 → 截断；
- 需求行只取前 12 行。

---

### 3.3 AI 报价建议（同步）

| 项目 | 内容 |
|---|---|
| 业务入口 | `app/opportunities/[id]/cost/page.tsx:282` |
| Server Action | `lib/actions/quote-advice.ts:58` `generateQuoteAdvice()` |
| 读取 | `lib/actions/quote-advice.ts:31` `getQuoteAdvice()` |
| 模型调用 | `lib/actions/quote-advice.ts:150` |
| 超时 | 35s |
| 候选报价 | 全部有效报价（未限制条数），黑名单/失效状态过滤 |
| 规则排序 | `recommendQuotes()` 结果作为候选顺序与兜底 |
| 结果归一化 | `lib/quote-advice.ts:83` `normalizeQuoteAdvice()` |
| 规则兜底 | `lib/quote-advice.ts:55` `buildFallbackQuoteAdvice()` |
| 读取函数 | `lib/quote-advice.ts:144` `readQuoteAdvice()` |
| 存储 | `opportunity.quote_advice_json / at / model` |
| 操作日志 | `operation_log.action = quote.advice` |
| 提示词版本 | `quote-advice-v1`（仅代码内标记，未入库） |

#### 提示词方法

| 方法 | 位置 | 说明 |
|---|---|---|
| `PROMPT_VERSION` | `lib/ai/prompts/quote-advice/index.ts:9` | `quote-advice-v1` |
| `QUOTE_ADVICE_SYSTEM_PROMPT` | `:11` | 只能选候选、必须恰好推荐一家、JSON 结构 |
| `buildQuoteAdvicePrompt(ctx)` | `:67` | 项目信息 + 候选报价（含成本拆解、规则分） |
| `QuoteAdviceCandidate / QuoteAdviceContext` | `:33` / `:50` | 提示词输入契约 |
| `normalizeQuoteAdvice(...)` | `lib/quote-advice.ts:83` | 校验 quoteId，补齐缺失条目 |
| `buildQuoteAdvicePrompt` 输入 | `lib/ai/prompts/quote-advice/index.ts:78` | `requirements.slice(0, 12)` |

#### 输出契约

```json
{
  "recommendedQuoteId": "候选 quoteId",
  "summary": "最终建议与核心取舍",
  "items": [{ "quoteId": "候选 quoteId", "reason": "理由", "risk": "风险或 null" }]
}
```

硬约束：

- `recommendedQuoteId` 不在候选集合 → 静默用规则第一名（不报错）；
- `items` 强制覆盖全部候选，模型缺的用规则理由补；
- 候选报价数量无上限；
- 需求行只取前 12 行。

---

### 3.4 AI 供应商推荐（同步）

| 项目 | 内容 |
|---|---|
| 业务入口 | `app/opportunities/[id]/match/page.tsx` → `components/supplier-ai-recommend.tsx` |
| Server Action | `lib/actions/supplier.ts:287` `recommendSuppliersWithAi()` |
| 模型调用 | `lib/actions/supplier.ts:347` |
| 超时 | 45s |
| 候选范围 | 规则评分前 30 家（`AI_CANDIDATE_LIMIT`），黑名单已排除 |
| 结果归一化 | `lib/supplier-recommend.ts:66` `normalizeAiSupplierRecommendation()` |
| 规则兜底 | `lib/supplier-recommend.ts:120` `buildFallbackSupplierRecommendation()` |
| 存储 | 推荐结果写入 `opportunity.supplier_recommendation_json / at / model`，页面直接读取 |
| 操作日志 | `operation_log.action = supplier.ai_recommend` |
| 提示词版本 | `supplier-recommend-v1`（仅代码内标记，未入库） |

#### 提示词方法

| 方法 | 位置 | 说明 |
|---|---|---|
| `PROMPT_VERSION` | `lib/ai/prompts/supplier-recommend/index.ts:10` | `supplier-recommend-v1` |
| `SUPPLIER_RECOMMEND_SYSTEM_PROMPT` | `:12` | 排序优先级、只能选候选、照片仅数量 |
| `buildSupplierRecommendPrompt(ctx)` | `:70` | 项目信息 + 候选结构化信号 |
| `SupplierRecommendCandidate / Context` | `:37` / `:61` | 提示词输入契约 |
| `normalizeAiSupplierRecommendation(...)` | `lib/supplier-recommend.ts:66` | 校验 supplierId，去重，最多 10 家 |
| `buildFallbackSupplierRecommendation(...)` | `lib/supplier-recommend.ts:120` | 按规则分取前 10 家 |

#### 输入信号

必需三项：

- `hasDealHistory`：`dealCount > 0`
- `coversDeliveryProvince`：`supplier.regions` 覆盖 `opportunity.regionCode`（支持省级码兜底）
- `photoCount`：`photos` 数组长度，最多 10，**只传数量**

补充结构化信号（用于提高区分度）：

- `categoryHit`、`rating`、`quoteCount`、`dealCount`、`ruleScore`、`missing`

**不使用**：营业执照 / 资质有效期。推荐侧规则打分也会忽略营业执照过期，仅其他资质过期仍参与规则判断。

**不传**：资质文件内容/路径、图片本身、联系人信息、备注自由文本。

#### 输出契约

```json
{
  "summary": "整体推荐思路",
  "recommendations": [
    { "supplierId": "候选中的 id", "reason": "关键依据", "risk": "风险或 null" }
  ]
}
```

硬约束：

- 只接受候选集合内的 `supplierId`，非法或重复直接丢弃；
- 最多保留 10 家，按模型顺序重新编号；
- 有效条目为 0 → 走规则兜底；
- 推荐不落库，刷新后需重新生成。

---

### 3.5 Skill 业务规则解析（上传时同步）

| 项目 | 内容 |
|---|---|
| 触发 | 技能管理上传 `.md` 或 `.zip` 后 |
| 调用 | `lib/skill-rules.ts:49` `analyzeSkillRules()` → `:64` `chatJson()` |
| 超时 | 60s |
| 输入 | SKILL.md 正文，最多 3 万字符 |
| 输出 | `{ rules: string }`，最多 8000 字 |
| 存储 | `skill_package.rules_text / rules_model / rules_parsed_at / rules_error` |
| 兜底 | 未配置 Key 或解析失败时，提取「业务规则」标题段落，`rules_model=rule:fallback` |
| 运行时 | `systemPromptWithSkillRules(base, type)` 取当前启用版本的 `rules_text`，追加到系统提示词 |

Skill 类型与调用点对应：

| Skill 类型 | 运行时调用点 |
|---|---|
| `NOTICE_CLASSIFY` | `scripts/ai/worker.ts` 标讯解析、`lib/actions/notice-classify.ts` |
| `NOTICE_SCREENING` | `lib/actions/notice-screening.ts` |
| `INQUIRY_CHECKLIST` | `lib/actions/inquiry.ts` |
| `QUOTE_ADVICE` | `lib/actions/quote-advice.ts` |
| `SUPPLIER_MATCH` | `lib/actions/supplier.ts` |
| `DOCUMENT_GENERATE` | 暂无 AI 调用，规则仅保存 |

提示词方法：

| 方法 | 位置 |
|---|---|
| `SKILL_RULES_SYSTEM_PROMPT` | `lib/ai/prompts/skill-rules-extract/index.ts:10` |
| `buildSkillRulesPrompt(markdown)` | `:25` |
| `appendSkillRules(base, rules)` | `lib/skill-rules.ts:119` |

### 3.6 AI 标讯筛选（同步）

| 项目 | 内容 |
|---|---|
| 触发 | 详情页「重新 AI 筛选」；AI 解析 worker 成功后自动执行；无 PDF 的爬虫入库后执行 |
| 调用 | `lib/actions/notice-screening.ts:143` `chatJson()` |
| 业务规则 | 「标讯筛选」Skill（NOTICE_SCREENING）当前启用版本的 `rules_text` |
| 输出 | `{ passed, reason, confidence }`，写回 `parsed_json` 的 `aiScreening / screeningReason / screenedAt` |
| 兜底 | 无规则、无 Key 或模型失败时，按分类 + 置信度 + 截止时间规则判定 |
| 手动重跑 | `components/notice-rescreen-action.tsx` → `screenNotice()` |

提示词：

| 方法 | 位置 |
|---|---|
| `NOTICE_SCREENING_SYSTEM_PROMPT` | `lib/ai/prompts/notice-screening/index.ts:12` |
| `buildNoticeScreeningPrompt(ctx)` | `:54` |

### 3.7 AI 标讯分类（同步）

| 项目 | 内容 |
|---|---|
| 触发 | 详情页「重新 AI 分类」；无 PDF 的爬虫入库后执行 |
| 调用 | `lib/actions/notice-classify.ts` |
| 业务规则 | 「招标内容识别划分」Skill（NOTICE_CLASSIFY）当前启用版本 |
| 输出 | `SIMPLE / COMPLEX / UNKNOWN` + 理由 + 置信度，写回 parsedJson |
| 兜底 | 无规则 / 无 Key / 模型失败时保留原分类 |

## 4. 提示词目录与方法总表

提示词统一放在 `lib/ai/prompts/`，按接入点分子目录：

```text
lib/ai/prompts/
├── README.md              目录约定
├── document-extract/      index.ts
├── inquiry-checklist/     index.ts
├── quote-advice/          index.ts
├── supplier-recommend/    index.ts
├── skill-rules-extract/   index.ts
└── notice-screening/      index.ts
```

| 能力 | System Prompt | User Prompt 构造 | 归一化 | 规则兜底 |
|---|---|---|---|---|
| 标讯解析 | `lib/ai/prompts/document-extract/index.ts:11` | `:22` `buildUserPrompt` | `scripts/ai/extract-document.ts:38` `parseExtraction` | 无（任务重试） |
| 询价清单 | `lib/ai/prompts/inquiry-checklist/index.ts:12` | `:49` `buildInquiryChecklistPrompt` | `lib/inquiry-checklist.ts:53` `normalizeAiChecklist` | `lib/inquiry-checklist.ts:97` `buildFallbackChecklist` |
| 报价建议 | `lib/ai/prompts/quote-advice/index.ts:11` | `:67` `buildQuoteAdvicePrompt` | `lib/quote-advice.ts:83` `normalizeQuoteAdvice` | `lib/quote-advice.ts:55` `buildFallbackQuoteAdvice` |
| 供应商推荐 | `lib/ai/prompts/supplier-recommend/index.ts:12` | `:70` `buildSupplierRecommendPrompt` | `lib/supplier-recommend.ts:66` `normalizeAiSupplierRecommendation` | `lib/supplier-recommend.ts:120` `buildFallbackSupplierRecommendation` |
| Skill 规则解析 | `lib/ai/prompts/skill-rules-extract/index.ts:10` | `:25` `buildSkillRulesPrompt` | `lib/skill-rules.ts:49` `analyzeSkillRules` | 标题段落提取 |
| AI 标讯筛选 | `lib/ai/prompts/notice-screening/index.ts:12` | `:54` `buildNoticeScreeningPrompt` | `lib/actions/notice-screening.ts:34` `screenNotice` | 分类 + 置信度规则 |

共性：提示词是 `.ts` 模板字符串，改文案必须改代码并重新构建；只有标讯解析把 `prompt_version` 写进 `ai_run`。

## 5. 非模型实现（勿混淆）

| 能力 | 位置 | 实现方式 |
|---|---|---|
| 供应商规则匹配 | `lib/actions/supplier.ts:218` | 规则加权：品类/地区/资质/评分/历史 + 黑名单（AI 推荐的候选来源与兜底） |
| 报价文件生成 | `lib/actions/document.ts:154` | HTML 模板填充 |
| 标书文件生成 | `lib/actions/document.ts:460` | HTML 模板填充 |
| 合规自检 | `lib/actions/document.ts:671` | 6 项规则检查 |

## 6. Skill 管理现状

- 定义：`lib/skills.ts`，6 类 `NOTICE_CLASSIFY / NOTICE_SCREENING / SUPPLIER_MATCH / INQUIRY_CHECKLIST / QUOTE_ADVICE / DOCUMENT_GENERATE`；
- 上传与解析：`app/api/skills/upload/route.ts`、`lib/skill-package.ts`；
- 状态管理：`lib/actions/skill.ts`；
- **运行时未加载**：worker 与三个 Server Action 都使用内置提示词，不读取启用的 Skill 包。

## 7. 配置与运维

| 项目 | 位置 |
|---|---|
| 环境变量 | `.env.example:12-14` |
| worker systemd | `scripts/deploy-aliyun.sh:358-379` |
| 部署写入 Key | `scripts/deploy-aliyun.sh:266` |
| 任务补投 | `npm run ai:enqueue` |
| 单次执行 | `npm run ai:once` |
| 常驻执行 | `npm run ai:worker` |
| 健康检查 | `npm run health:check`（含 `ai_parse_job` 状态统计） |
| 设计文档 | `docs/ai-pipeline.md` |

## 8. 已知刚性点与风险

| 编号 | 位置 | 问题 |
|---|---|---|
| R1 | `lib/ai/deepseek.ts:41` | `temperature`、`max_tokens`、消息结构硬编码，无法按场景调整 |
| R2 | `worker.ts:27` + `max_tokens=4096` | 5 万字符输入 + 4096 输出，清单项目易截断导致 JSON 解析失败 |
| R3 | `lib/inquiry-checklist.ts:83` | 有效条目 < 3 整份作废，模型稍有波动即降级为规则 |
| R4 | `lib/quote-advice.ts:97` | 非法 `recommendedQuoteId` 静默替换为规则第一名，AI 与兜底难区分 |
| R5 | `lib/actions/quote-advice.ts:78` | 候选报价无上限，报价多时提示词与输出膨胀 |
| R6 | 询价/报价/供应商推荐 | `PROMPT_VERSION` 已定义但未写库，无法追溯提示词变更 |
| R7 | `lib/skills.ts` | Skill 包只管理不加载，页面能力与运行时不符 |
| R8 | 询价/报价 | 需求行固定截取 12 行，大项目会静默丢行 |
| R9 | `lib/ai/prompts/supplier-recommend/index.ts` | 只传结构化信号，四类旗舰信号同质时区分度有限，主要靠评分/历史补充 |
| R10 | `lib/actions/supplier.ts:288` | 立项时自动推荐会让立项响应多等一次模型调用；无供应商时自动跳过 |
| R11 | `lib/skill-rules.ts` | 业务规则最多 8000 字；上传后暂不支持重新解析，需重新上传 |
| R12 | `lib/skill-rules.ts:119` | 规则追加到系统提示词后可能影响输出风格，需小范围验证后再启用 |
