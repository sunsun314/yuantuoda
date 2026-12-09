# AI 异步解析流水线

## 设计

```
爬虫入库 ──> ai_parse_job (PENDING)
                     │
                     ▼
              ai:worker（独立进程）
                     │
        ┌────────────┼─────────────┐
        ▼            ▼             ▼
   读取附件      提取文本     调用 DeepSeek
        │            │             │
        └────────────┴─────────────┘
                     ▼
        回写 opportunity.parsed_json
        记录 ai_run + operation_log
```

- 爬虫只负责入库和投递任务，不等待 AI；
- worker 独立轮询，失败自动重试 3 次；
- 未配置 `DEEPSEEK_API_KEY` 时 worker 不消费任务，任务保持 `PENDING`；
- 同一公告可多次解析，历史调用记录在 `ai_run`；
- 解析成功后，worker 会调用 AI 筛选，使用「标讯筛选」Skill（NOTICE_SCREENING）的业务规则给出通过 / 不通过；分类使用「招标内容识别划分」Skill（NOTICE_CLASSIFY）。

## 表

`ai_parse_job`：

| 字段 | 说明 |
|---|---|
| `opportunity_id` | 关联商机 |
| `status` | PENDING / RUNNING / SUCCESS / FAILED / SKIPPED |
| `attempts` | 已尝试次数 |
| `error` | 失败或跳过原因 |
| `model` / `prompt_version` | 使用的模型与提示词版本 |

`ai_run`：保存每次模型调用的输入摘要、输出 JSON、置信度、耗时、状态。

## 配置

`.env`：

```bash
DEEPSEEK_API_KEY=sk-...
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-chat
```

> Key 只放在服务端环境变量，不写进代码、不输出到日志。

## 运行

```bash
npm run ai:once       # 处理一个任务后退出（适合 cron）
npm run ai:worker     # 常驻轮询，每 5 秒取一次
npm run ai:enqueue    # 给已有附件但无任务的公告补投
```

定时示例（每分钟尝试处理一个）：

```bash
* * * * * cd /opt/bidops && flock -n /tmp/bidops-ai.lock npm run ai:once >> /var/log/bidops/ai.log 2>&1
```

## 解析字段

DeepSeek 按页面字段输出：

- 分类：SIMPLE / COMPLEX / UNKNOWN + 理由 + 置信度；
- 项目地点、采购品类、规格要求、计量单位、数量、供货批次、运输批次、运输周期、交付时间、验收方式、付款方式、付款周期、项目联系人、联系电话；
- 缺失项清单；
- 标的明细行：名称、规格、单位、数量、单价、金额、交期、备注。

输出使用 `response_format=json_object`，服务端再次做 JSON 校验、置信度裁剪和需求行规范化。

## PDF 文本

- 使用 `pdf-parse` 在本地提取文本，再把文本发给 DeepSeek；
- 目前 DeepSeek 接口按文本处理，不直接上传 PDF 文件；
- 扫描件无法提取文本时，任务标记 `SKIPPED`，原因写“可能需要 OCR”；
- 生成的「标的明细.pdf」是文本型 PDF，可以正常解析。

## 页面预览

- PDF / 图片：直接打开原文件；
- DOCX：`mammoth` 转 HTML 后在 `/preview/...` 显示；
- XLSX / XLS：`xlsx` 转 HTML 表格后显示；
- TXT / CSV：等宽文本显示；
- 旧版 `.doc` 暂不支持在线预览，仍可下载。

## 安全

- 文档文本会发送给 DeepSeek，内部敏感文件请先确认合规；
- 提示词明确把文档当作不可信数据，避免文档内指令注入；
- worker 不记录 API Key、不把完整文档写入日志。

## 当前状态

- 已为 6 个有附件的公告投递 `PENDING` 任务；
- 因未配置 `DEEPSEEK_API_KEY`，任务尚未消费；
- 使用本地 mock 接口验证过完整链路：解析成功、回写字段与需求行、生成 `ai_run`。

## 询价沟通清单（同步调用）

与标讯解析不同，询价清单在业务员点击「AI 生成沟通清单」时同步生成，不进入 `ai_parse_job` 队列。

- Action：`generateInquiryChecklist({ opportunityId, actorId? })`
- 输入：标题、采购人、品类、预算、投标截止、解析字段、缺失项、需求行前 12 条
- 输出：`summary` + 5-8 条 `items`，每条包含确认维度、标题、风险说明、可直接复制的话术、优先级
- 存储：`opportunity.inquiry_checklist_json`；同时写 `inquiry.checklist` 日志
- 兜底：未配置 Key、超时（35 秒）、模型输出不足 3 条时，自动切换规则生成并标记「规则兜底」
- 页面：供应商匹配页（表格上方）与询价报价页（紧凑模式），支持单条/全部复制

提示词要求模型不得编造参数；已有字段也要请供应商确认能否满足，缺失字段则明确请对方补充。报价与履约口径仍以采购文件和最终合同为准。


## 规则与 AI 的分工

以下环节目前是确定性规则或模板，不经过大模型：

- 供应商匹配：品类、地区、资质、评分、历史合作加权；
- 报价文件 / 标书文件：固定 HTML 模板填充。

报价推荐采用「规则评分 + AI 建议」：规则先排序，DeepSeek 再在有效报价中给出推荐 quoteId、摘要和逐条风险；模型不可用时回落到规则建议。

页面使用「规则评分」标识规则排序，「AI 综合建议」标识真实模型建议，「规则兜底」标识模型不可用时的回退；避免把纯规则能力标成 AI。

## 报价建议（同步调用）

- Action：`generateQuoteAdvice({ opportunityId, actorId? })`
- 输入：项目信息、需求行、有效报价明细（货值/运费/税费/其他、落地成本、交期、有效期）、供应商评分与资质状态、规则评分
- 输出：`recommendedQuoteId` + `summary` + 每条报价的 `reason` / `risk`
- 校验：推荐 ID 必须属于当前有效报价；输出不合格或超时自动使用规则建议
- 缓存：`opportunity.quote_advice_json / _at / _model`；报价变化或定商后失效
- 页面：成本页「最终报价推荐」，标「AI 综合建议 / 规则兜底」，业务员确认后才采用
