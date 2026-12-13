# Demo 开发进度

> **数据库口径**：正式交付使用 MySQL 8.0；本文件记录 Demo 阶段基于 SQLite 的开发进度，交付前完成迁移。

## D1 已完成（2026-11-24）

| 项 | 状态 | 说明 |
|---|---|---|
| 根脚手架 | 完成 | Next 15 + React 19 + Tailwind 3 + Prisma 6 + SQLite |
| 数据库 | 完成 | 5 表：sys_user / opportunity / supplier / supplier_quote / operation_log |
| 种子数据 | 完成 | 用户 2 / 标讯 53（核心 3）/ 供应商 10 / 报价 3 |
| 一键重置 | 完成 | `npm run demo:reset`，已修复 PRAGMA 锁竞争 |
| 标讯列表 | 完成 | 接 `listNotices`，筛选、分页、核心标讯置顶 |
| 标讯详情 | 完成 | 接 `getNotice`，PDF 预览、解析字段、缺失项 |
| 立项 | 完成 | 接 `createCaseFromNotice`，原地立项、写日志、跳商机 |
| 商机详情 | 完成 | 接 `getOpportunity`，阶段条、需求行、项目信息 |
| 操作日志 | 完成 | 接 `listLogs`，支持对象/编号/关键词 |
| 构建验证 | 通过 | `npm run typecheck`、`npm run build` |

### 浏览器实测

- `/notices`：53 条，DEMO-001~003 置顶；
- `/notices/1`：PDF + 解析结果正常；
- 点击「立项」→ `/opportunities/1`，项目编号 `BID-20261124-0001`，阶段「待询价（入围）」；
- `/logs`：能看到立项与初始化记录。

### D1 已知简化

- `/notices` 列表由客户端调用 Server Action，首屏有骨架屏；
- 工作台仍用 mock 数据；
- 匹配/报价/成本/文件四页仍是占位；
- 登录只做 localStorage 演示态，不做真实鉴权；
- 表单录入报价尚未实现（D2 补）。

## D2 已完成（2026-11-24）

| 项 | 负责 | 状态 |
|---|---|---|
| `matchSuppliers` / `createInquiry` / `listQuotes` / `upsertQuote` / `selectQuote` / `transition` | demo-backend | 已完成 |
| 匹配页、报价比价页、商机下一步卡片 | demo-frontend | 已完成 |
| D2 冒烟脚本 | demo-backend | 已完成 |

后端 D2 验证：

- DEMO-001 匹配返回 6 家，SUP-001 95 分、SUP-002 92 分、SUP-003 87 分；
- SUP-009 标记资质过期，SUP-010 黑名单不返回；
- 报价按落地成本排序 115000 / 118000 / 121500；
- 选定 QUOTE-001 后 `stage=SUPPLIER_SELECTED`、`bidPrice=118000`；
- 日志含 `quote.create_inquiry`、`opportunity.stage_change`、`quote.select`。

浏览器实测：

- `/opportunities/1/match`：6 行候选、默认勾选 3 家、资质过期不可选；
- 发送询价 → `/opportunities/1/quotes`，阶段变「询价中」；
- 3 行比价、最低价高亮；
- 选定 QUOTE-001 → 阶段变「已定商」，页面头部与阶段条同步。

已知：`录入报价` 按钮暂为禁用，演示使用种子里的 3 家报价；如需现场录入，D3 之后再补。

## D3 已完成（2026-11-24）

| 项 | 负责 | 状态 |
|---|---|---|
| 成本卡 getCost / saveCost / signCost、文件生成、合规自检 | demo-backend | 已完成 |
| 成本页、报价文件页、下一步 4 步卡片 | demo-frontend | 已完成 |

浏览器实测（干净数据起）：

- 立项 → `/opportunities/1`；
- 匹配 6 家 → 发送询价 → `/quotes`；
- 选定 QUOTE-001 → 阶段「已定商」；
- 成本卡落地成本 ¥118,000，签署后阶段「已定价」，投标价 ¥134,091；
- 生成 `public/demo/generated/BID-20261124-0001.html`；
- 合规自检 6 项全过 → 标记文件就绪，阶段「文件就绪」。

修复：签署成本卡时把 `bidPrice` 写成建议报价（原先是成本价），避免“成本 118,000、投标价 118,000”的语义错误。

## QA 已完成（2026-11-24）

Playwright 7 条用例全部通过（`npx playwright test`）：

1. 标讯 → 立项；
2. 匹配 → 发送询价；
3. 报价 → 定商；
4. 成本 → 签署定价；
5. 文件 → 自检 → 标记就绪；
6. 操作日志回查；
7. 关键页面无横向溢出、无「未找到」页。

过程中修复：

- 工作台待办与临近截止链接从 `externalId` 改为数字 `id`，消除软死链；
- 日志动作补中文映射：发送询价、保存/签署成本卡、生成报价文件；
- 统一阶段文案：`SHORTLISTED=待询价`、`VERIFIED=已核实`、`WON=中标`、`FAILED=流标`；
- Playwright 用例改为显式 `goto`，并等待真实内容而不是骨架屏。

## 演示初始状态

已执行 `demo:reset` 并核对：

| 项 | 值 |
|---|---|
| 标讯/商机 | 53 |
| 供应商 | 10 |
| 报价 | 3 |
| 操作日志 | 1（仅初始化） |
| 已推进/已选商/已签署 | 0 |
| 生成文件 | 0（目录已清空） |

服务地址：<http://localhost:3100>

## 标讯来源字段（2026-11-24）

- `opportunity.source` 继续存来源 code，DTO 新增 `sourceLabel`；
- 映射：`ccgp` 中国政府采购网、`ggzy` 全国公共资源交易平台、`gd_zfcg` 广东省政府采购网、`demo` 演示数据；
- 标讯列表新增「标讯来源」列，详情摘要新增「标讯来源」；
- 种子分布：ccgp 18 / ggzy 18 / gd_zfcg 17；核心标讯分别来自 ccgp / gd_zfcg / ggzy；
- Playwright Flow 1 增加来源列断言，7 条用例仍全部通过。

## 供应商管理（已完成）

需求：左侧新增「供应商」入口，支持人工 CRUD、拉黑、历史报价/成交次数、备注。

| 项 | 负责 | 状态 |
|---|---|---|
| list/get/create/update/setBlacklist/delete 六个 Action + 冒烟 | demo-backend | 已完成 |
| 左侧导航、/suppliers 列表、新增/编辑弹窗、拉黑/删除 | demo-frontend | 已完成 |

后端验证：

- `listSuppliers` 10 家，按报价次数排序；
- 新建自动编号 `SUP-011`；
- 编辑报价/成交次数、评分生效；
- 拉黑 → `BLACKLISTED`，取消 → `ACTIVE`；
- 删除 SUP-001 被拒绝（已有报价），删除测试供应商成功；
- 日志含 `supplier.create/update/blacklist/delete`。

前端与验收：

- 左侧「供应商」入口、面包屑正常；
- 列表 11 列：供应商/类型/品类/覆盖地区/联系人/报价次数/成交次数/评分/状态/备注/操作；
- 新增、编辑、拉黑（填原因）、取消拉黑、删除全部通过 Playwright；
- 删除 SUP-001 显示「已有报价记录，不能删除，可改为停用/拉黑」；
- 1440×900 下「操作」列刚好在视口内，无页面横向滚动；
- 全套 Playwright 9 条用例通过（6 条主流程 + 2 条供应商 + 1 条溢出检查）。

## 标讯人工编辑（已完成）

AI 识别失败或字段缺失时，详情页可人工修正：

- 基本信息：标题、项目编号、采购人、代理机构、地区、品目、预算、发布/报名/投标/开标时间、保证金、CA；
- AI 解析结果：分类、分类理由、9 个解析字段、缺失项；
- 需求行：新增/删除、品名/规格/单位/数量/单价，金额服务端重算；
- 采集来源只读；
- 保存写 `notice.update` 日志，含改前/改后。

验收：`e2e/notice-edit.spec.ts` 通过——修改“验收方式”后详情页立即显示，日志可查到“人工修正标讯”。

## 标书文件生成（已完成）

除报价单外，报价文件页新增「标书文件」：

- 生成物：`public/demo/generated/{caseNo}-bid.html`；
- Demo 内容：封面、目录、投标函、资格证明、商务响应、技术响应、报价明细、附件清单；
- 依赖：已定商 + 成本卡已签署；
- 合规自检从 6 项扩到 7 项，新增「标书文件已生成」；
- 与报价文件分开存储：`DemoFile.type` 为 `QUOTE` / `BID_DOC`，重新生成互不覆盖；
- 日志动作：`document.generate_bid`。

验收：Flow 5 先生成报价文件，再生成标书文件，7 项自检全过后标记文件就绪，通过。

## 进行中投标（已完成）

左侧新增「进行中投标」，路由 `/opportunities`。

- 阶段范围：`SHORTLISTED`（入围）→ `DOC_READY`（文件就绪）；
- 排除：`NEW`、`SUBMITTED`、`WON/LOST/ABANDONED/FAILED`；
- **投标截止时间必须晚于当前时间**，过期项目不返回；
- 列表列：项目/编号、采购人/地区、阶段、截止与剩余天数、负责人、有效报价/总报价、选定供应商、投标价、进入/日志；
- 支持关键词、阶段筛选、分页；
- 空态说明“已过截止或未入围的项目不会显示”。

验收：

- `scripts/smoke-active-bids.ts`：入围未过期→出现；过期→不出现；NEW/SUBMITTED→不出现；
- Flow 2 发询价后跳转 `/opportunities`，能看到该项目；
- 1440×900 下操作列完整可见；
- 全套 10 条 Playwright 用例通过。

## 报价录入与作废（已完成）

### 报价录入

- 询价页「录入报价」按钮开放，弹窗字段：供应商、货值、运费、税费、其他、交期、有效期、付款方式；
- 落地成本实时汇总，保存时服务端重算；
- 已有报价可点行内「编辑」，已选定的报价禁止直接修改；
- 更新报价时保留原明细 `items`，不会因为未传明细被清空；
- 保存后刷新比价表与有效报价数，写 `quote.create/update` 日志。

### 作废

- 商机详情顶部「作废」按钮开放；
- 必须填写作废原因并二次确认；
- 调用 `transition(to: ABANDONED, reason)`，阶段变「已放弃」；
- 作废后自动返回「进行中投标」，该项目不再出现；
- 终态项目按钮自动置灰。

验收：Playwright 11 条用例全部通过（含新增报价、作废后从列表移除）。

## 历史投标（已完成）

左侧新增「历史投标」，路由 `/history`。

- 已完成：已投标、中标、未中标；
- 已过期：仍在入围→文件就绪，但投标截止已过；
- 已作废、流标；
- 正常进行中的项目不会出现在历史列表；
- 状态筛选：全部历史 / 已完成投标 / 已过期 / 已作废 / 流标；
- 列：项目、采购人/地区、历史状态、原阶段、截止、负责人、选定供应商、投标价、查看/日志。

验收：

- `smoke-bid-history.ts`：进行中不出现；过期→EXPIRED；作废→ABANDONED；已投标→SUBMITTED；
- Flow 5 进行中项目在 `/history` 查不到；
- 作废后能在 `/history` 查到并显示「已作废」；
- 1440×900 操作列完整可见；
- 全套 11 条 Playwright 用例通过。

## 用户管理（已完成）

- 左侧新增「用户管理」，仅负责人/管理员可见；
- 列表：账号、姓名、角色、状态、最近登录、创建时间；
- 新增用户：账号、姓名、角色、初始密码、状态；
- 编辑：账号、姓名、角色、状态；重置密码单独入口；
- 删除：二次确认；不能删除自己；不能删除最后一个启用状态的负责人/管理员；
- 登录改为数据库校验（sha256 + 启用状态），演示账号仍为 `demo/demo123`、`manager/demo123`；
- 所有用户操作写 `user.create/update/reset_password/delete` 日志，不记录密码。

验收：Playwright 13 条用例全部通过（新增用户、编辑、重置密码、删除、业务员无权限、13 条全链路）。

## 爬虫记录（已完成）

- 新增表 `crawl_run`：来源、开始/结束时间、状态、扫描数、新增数、新增明细 JSON、错误说明；
- 左侧新增「爬虫记录」，仅负责人/管理员可见；
- 列表：开始时间、来源、状态、结束时间、耗时、扫描数、新增数、错误说明、明细；
- 明细弹窗展示本轮新增标讯，可直接跳转 `/notices/[id]`；
- 支持来源、状态筛选与分页；
- 种子 6 轮记录：成功/部分成功/失败/已停止，共 9 条新增标讯；
- 接口 `listCrawlRuns` 使用 `actorId` 校验角色，业务员直接访问显示无权限。

验收：Playwright 15 条用例全部通过（含负责人查询明细、业务员无权限）。

## 报价推荐流程调整（已完成）

- 报价页移除手动「选定」，只保留录入/编辑，并新增「下一步：报价推荐」；
- 成本页在未定商时展示「最终报价推荐」：
  - 综合分 = 落地成本 50 + 交期 20 + 供应商评分 15 + 资质 15；
  - 推荐理由：最低成本、最短交期、评分高、资质有效；
  - 第一名标「推荐」，点「采用推荐报价」后定商并进入成本卡；
- 黑名单供应商、无效报价不参与推荐；
- Flow 3 改为：录入报价 → 下一步 → 采用推荐 → 成本页。

验收：Flow 1–7 全过，报价推荐链路可用。

## 供应商资质档案（已完成）

- 匹配页候选供应商新增「档案」入口；
- 弹窗展示：营业执照、厂区照片（2 张）、完税证明、店面门头照片、其他资质；
- 每项显示编号、有效期、状态（待核验/已核验/已过期），点击图片查看原图；
- 「确认资质已核验」写入 `verified_at` 与 `supplier.credentials_verified` 日志；
- 种子数据为 10 家供应商补齐资质材料，图片为 `public/demo/cred/*.svg` 演示占位。

验收：Playwright 16 条用例全部通过（新增档案浏览与核验用例）。

## 文件分栏与完成投标（已完成）

修复：

- `BID_DOC` 在 cost-data 里被错误归一为 `OTHER`，导致标书出现在报价文件表；
- 现在按 `QUOTE` / `BID_DOC` 严格分栏，重新生成互不覆盖。

新增：

- 报价文件页新增「投标递交」区块；
- 阶段为「文件就绪」且 7 项自检全过时，可点「完成投标」；
- 后端 `submitBid` 再次校验阶段、合规项，成功后阶段变「已投标」、写 `bidAt` 与 `bid.submit` 日志；
- 已投标项目从进行中移除，进入历史投标。

验收：Flow 5 现在包含「标记文件就绪 → 完成投标 → 历史投标可见」；全套 16 条用例通过。

## 中铁鲁班后台采集（实施中）

- 目标：`www.crecgec.com` / `eproport.crecgec.com`；
- 登录有图片验证码，采用「人工登录一次 → 保存 storageState → 定时复用」，不破解验证码；
- `npm run crawler:login`：打开真实 Chrome，账号密码自动填入，人工完成验证码后保存会话；
- `npm run crawler:crecgec`：每轮只处理 1 条数据库中没有的公告，抽取字段、下载附件、写 `opportunity` 与 `crawl_run`；
- 附件保存到 `public/demo/crecgec/`；
- 无会话或会话失效时，记录一轮 `FAILED` 并给出中文原因；
- 定时建议：`*/30 * * * *` + `flock`，Linux 无桌面用 `xvfb-run`；
- 运维说明：`docs/crawler.md`。

当前状态：已启动人工登录窗口，等待完成图片验证码。

## PDF 预览修复（已完成）

- 原因：`next start` 启动后新增到 `public/` 的文件不会自动提供，`/demo/crecgec/*.pdf` 返回 404；
- 修复：爬虫附件改存 `storage/crecgec/`，新增动态路由 `/files/[...path]` 读取并返回正确 Content-Type；
- 已验证：`/notices/56` 的招标文件 iframe 正常渲染 3 页 PDF，HTTP 200、`application/pdf`；
- 后续爬虫下载的附件无需重启服务即可预览。

## 询价标的明细与自动 PDF（已完成）

- 爬虫解析询价详情页「标的明细」表，写入 `requirements` 与解析字段；
- 没有原始附件时，基于明细自动生成 `{项目ID}-标的明细.pdf`，作为招标文件；
- 历史两条无附件询价公告已用 `crawler:backfill` 补录：1 行 / 2 行；
- PDF 存 `storage/crecgec/`，通过 `/files/crecgec/...` 预览；
- 已验证 `/notices/54`、`/notices/55` 能显示生成的 PDF 与解析字段。

## AI 异步解析（已完成）

- 新增 `ai_parse_job` 任务表与 `ai_run` 调用记录表；
- 爬虫入库后只投递 PENDING 任务，不阻塞采集；
- 独立 worker：取 PDF → 本地提取文本 → DeepSeek `json_object` 抽取 → 回写 `parsed_json` / 需求行；
- 字段覆盖页面上的 9 项解析字段、分类、缺失项与标的明细；
- 失败重试 3 次，扫描件标记 SKIPPED；
- Key 已配置在 `.env`，`.env` 已加入 `.gitignore`；
- 真实 DeepSeek 调用 6/6 成功，平均耗时约 1.6 秒；
- 解析结果已回写：种子 3 条 + 爬虫 3 条；
- 缺失项已与已有字段做二次校准，避免“已有值仍报缺失”；
- 文档：`docs/ai-pipeline.md`。

## 已知简化（演示时可主动说明）

- 报价录入按钮暂为禁用，演示使用种子里的 3 家报价；
- 工作台统计仍来自前端 mock，但链接已全部指向有效页面；
- 登录只做 localStorage 演示态，不做真实鉴权；
- 爬虫、CA、自动递交不在 Demo 范围。

## 后续

- 工作台接真实统计；
- QA 全链路回归 + `demo:reset` 验证；
- 演示彩排。

## 关键约定

- 商机表兼任标讯与项目，立项是原地提升；
- 比价只看 `supplier_quote.finalCost`；
- 所有写操作写 `operation_log`；
- 契约变更先改 `docs/demo-contracts.md`。

## 角色与审批门禁（2026-11-26）

### 角色扩展

| 角色 | 代码 | 说明 |
|---|---|---|
| 业务员 | `BIDDER` | 采集/立项申请、询价、报价、成本卡、文件 |
| 寻源 | `SOURCING` | 供应商匹配与询价 |
| 投标负责人 | `BID_LEAD` | 把关立项审批与最终核价，审批中心唯一业务角色 |
| 部门负责人 | `MANAGER` | 用户管理、爬虫记录、作废等管理权限 |
| 管理员 | `ADMIN` | 全部权限，可代审批 |

演示账号新增 `bidlead / demo123`（王专家，投标负责人）。

### 立项审批

- 业务员在标讯详情点「提交立项」→ 写 `approval(PROJECT_CREATE, PENDING)`，标讯状态 `PROJECT_PENDING`；
- 投标负责人在 `/approvals` 通过 → 生成 `BID-YYYYMMDD-0001`、阶段 `SHORTLISTED`、状态 `PROJECT_CREATED`，仍是同一条商机；
- 驳回 → `PROJECT_REJECTED`，记录驳回原因，可重新提交；
- 重复提交幂等：已立项返回 `APPROVED`，待审批返回同一审批单。

### 最终核价审批

- 成本卡保存后点「提交核价审批」→ 阶段 `SUPPLIER_SELECTED → VERIFIED`，写 `approval(FINAL_PRICE, PENDING)`；
- 审批中成本卡只读，`saveCost` 返回「核价审批中，不能修改成本卡」；
- 投标负责人通过 → 签署成本卡、写入 `bidPrice = suggestedPrice`，阶段经 `applyTransition` 进入 `PRICED`；
- 驳回 → 阶段留在 `VERIFIED`，业务员修改成本后可重新提交；
- `VERIFIED → PRICED` 门禁新增“最终核价未审批通过”，旧版 `signCost` 不再能绕过。

### 页面与权限

- 新增 `/approvals` 审批中心（立项审批 / 最终核价两个 Tab），仅 `BID_LEAD` / `ADMIN` 可见与可操作；
- 成本页按钮改为「提交核价审批 / 等待投标负责人核价 / 核价已通过」；
- 标讯详情按钮改为「提交立项 / 审批中 / 重新提交立项」；
- 用户管理角色下拉、`ROLE_LABELS`、导航可见性同步新增角色；
- 职责分离：`BID_LEAD` 不能提交立项/核价；任何人都不能审批自己提交的申请。

### 验证

- `npm run build` 通过；
- `scripts/smoke-d1` / `d2` / `d3` / `smoke-approvals` 全部通过；
- Playwright 7 条用例全过（含立项审批、核价审批两个门禁）；
- 验收前先 `npm run demo:reset`，保持干净种子。

## AI 询价沟通清单（2026-11-26）

### 背景

询价无法完全自动化，仍需业务员人工联系供应商。系统在发送询价前用大模型梳理「这个商品还有哪些细节必须确认」，并给出可直接复制的话术，降低漏问和报价口径不一致的风险。

### 实现

- 新增 `opportunity.inquiry_checklist_json / _at / _model` 三个字段，按商机缓存最近一次结果；
- 新增 `lib/actions/inquiry.ts`：
  - `getInquiryChecklist` 读取已生成清单；
  - `generateInquiryChecklist` 基于标讯解析字段、缺失项、需求行调用 DeepSeek，输出 5-8 条要点；
  - 模型不可用（无 Key、超时、输出不合格）时自动使用规则兜底，页面标记「规则兜底」；
- 新增 `lib/inquiry-checklist.ts`：提示词、结果归一化、规则兜底与回读；
- 新增 `components/inquiry-checklist.tsx`：在匹配页与报价页展示，支持单条复制、复制全部、重新生成、收起/展开；
- 匹配页位置在候选供应商表上方，报价页以紧凑模式展示；
- 日志新增 `inquiry.checklist`，记录条数、来源（AI/规则）与模型。

### 验证

- `scripts/smoke-inquiry.ts`：无 Key 规则兜底 7 项；配置 Key 后 AI 生成 8 项，回读一致；
- Playwright Flow 2 增加「AI 生成沟通清单」步骤，Flow 2-3 通过；
- `npm run build` 通过。

## 流程模块门禁（2026-11-26）

### 问题

商机下的模块 Tab、顶部快捷按钮和「下一步」步骤卡全部可点，导致还在询价阶段就能打开最终核价/报价文件，容易误操作。

### 实现

- `lib/flow.ts` 新增 `OpportunityModule` 与 `isModuleUnlocked` / `moduleLockHint` / `currentWorkflowStep` / `moduleFromPath`；
- 开放顺序：
  - 供应商匹配：立项审批通过（`SHORTLISTED`+）；
  - 询价与报价：已发送询价（`SOURCING`+）；
  - 推荐与成本：在询价页点击「下一步：报价推荐」后（`QUOTED`+）；
  - 报价文件：最终核价审批通过（`PRICED`+）；
- 新增 `startQuoteRecommendation`：有效报价 ≥ 3 时显式执行 `SOURCING → QUOTED`，不再由直接访问成本页触发；
- 新增 `OpportunityStageProvider`：路径切换时重新拉取阶段与有效报价数，解决布局缓存导致的门禁滞后；
- 新增 `OpportunityModuleGuard`：直接输入未开放 URL 时显示锁定页，并给出“去当前步骤”；
- 模块 Tab、顶部按钮、商机详情「下一步」四张卡片全部按开放状态渲染，未开放只显示“待开放”；
- 报价页的「下一步：报价推荐」改为按钮，点击后完成阶段推进再跳转；未满 3 家有效报价时禁用并提示差几家。

### 验证

- Playwright 新增断言：立项后未发送询价时直接访问 `/cost` 显示锁定；未定价时直接访问 `/documents` 显示锁定；询价中即使已有 3 家报价，成本模块仍不显示入口；
- 全量 16 条用例通过；
- `npm run build` 通过。

## AI 与规则边界（2026-11-26）

统一口径：

- **真实调用大模型**：标讯解析/分类/需求行拆分、AI 询价沟通清单、报价推荐中的 AI 综合建议；
- **规则或模板实现**：供应商匹配、报价文件/标书文件生成；报价推荐采用「规则评分 + AI 建议」；
- 页面不再把规则能力标为 AI：
  - 「AI 推荐报价」改为「最终报价推荐」并保留「规则评分」标识；
  - 「下一步：AI 推荐」改为「下一步：报价推荐」；
  - 「可进入 AI 推荐」改为「可进入报价推荐」；
  - 后续接入报价建议模型，新增「AI 综合建议」标识。

后续若接入大模型，优先做「解释层」而不是替代确定性排序；详见 `docs/demo-contracts.md` 的 AI 与规则边界表。

## AI 报价建议（2026-11-26）

- 新增 `opportunity.quote_advice_json / _at / _model`，缓存最近一次报价建议；
- 新增 `lib/quote-advice.ts`：提示词、输出归一化、规则兜底；
- 新增 `lib/actions/quote-advice.ts`：
  - `getQuoteAdvice` 读取缓存；
  - `generateQuoteAdvice` 先调用 `recommendQuotes` 得到规则排序，再把项目、需求行、报价明细、交期、资质传给 DeepSeek；
  - 模型必须从有效报价中选择 quoteId，输出摘要与逐条理由/风险；
  - 无 Key、超时、输出不合格时自动使用规则建议，页面标记「规则兜底」；
- 成本页进入「最终报价推荐」时自动生成；有缓存则直接读取；
- 报价新增/修改、定商后清空建议缓存；
- 页面展示「规则评分」「AI 综合建议」，AI 推荐项标「AI 推荐」，规则最高项标「规则分最高」；
- 日志新增 `quote.advice`。

### 验证

- `scripts/smoke-quote-advice.ts`：规则兜底推荐 QUOTE-003；真实 DeepSeek 推荐 QUOTE-001 并说明价格、交期、评分取舍；
- Playwright Flow 3 等待 AI 综合建议后采用推荐报价，全量 16 条用例通过；
- `npm run build` 通过。

## 标讯列表 AI 分类筛选（2026-11-26）

- 标讯列表新增「AI 分类」筛选：全部 / 简单 / 复杂 / 未知；
- 列表标题下方展示「AI 分类」标签，空解析结果显示「待解析」；
- `listNotices` 新增 `classification` 参数，按 `parsedJson.classification` 过滤；
- URL 支持 `?classification=SIMPLE|COMPLEX|UNKNOWN`，翻页与重置保留/清除该条件；
- Playwright Flow 1 增加筛选断言：复杂筛选下 DEMO-001 不出现、DEMO-002 出现，重置后恢复；
- 全量 16 条用例通过。

## 技能管理模块（2026-11-26）

- 左侧新增「技能管理」，仅负责人/管理员可见；
- `/skills` 概览 5 类 Skill，`/skills/[slug]` 管理具体类型；
- 新增 `skill_package` 表，`type` 区分 5 类：NOTICE_CLASSIFY / SUPPLIER_MATCH / INQUIRY_CHECKLIST / QUOTE_ADVICE / DOCUMENT_GENERATE；
- 每类 Seed 一个系统内置默认版本，同类只保留一个启用版本；
- 支持上传 ZIP（最大 10MB）、解析 `manifest.json` / `skill.json` / `package.json` / `SKILL.md` frontmatter，记录名称、版本、描述、文件清单与本地存储路径；
- 支持设为当前、下载 ZIP、恢复默认设置；恢复默认只切换启用项，不删除历史包；
- 新增 `/api/skills/upload`，仅负责人/管理员可上传；日志记录 `skill.upload` / `skill.activate` / `skill.reset_default`；
- `demo:reset` 会清空 `storage/skills` 并重新生成 5 个默认 Skill；
- 新增 `scripts/smoke-skill.ts` 验证 manifest、SKILL.md、兜底三种解析；
- 新增 `e2e/skills.spec.ts` 验证上传解析 → 设为当前 → 刷新保持 → 恢复默认，以及业务员无权限；
- 全量用例通过，`npm run build` 通过。

## 管理智能仓：公司资质信息管理（2026-12-07）

- 管理智能仓新增第三个入口「公司资质」，与用户管理、爬虫管理平行；
- 新增 `company_qualification` 表：类型、名称、编号、发证机构、发证日期、有效期、状态、备注；
- 新增 `/company-qualifications` 页面：汇总卡（总数 / 有效 / 30 天内到期 / 已过期）、关键词 / 类型 / 状态筛选、分页、新增 / 编辑 / 删除；
- 有效期派生为长期有效 / 有效 / 30 天内到期 / 已过期，不单独存状态字段；
- 仅负责人 / 管理员可维护，操作写入 `operation_log`（company_qualification.create / update / delete）；
- Seed 增加 5 条公司资质，覆盖长期、有效、临期、过期；
- `tsc` 与 `npm run build` 通过。

## 管理智能仓：多公司主体与资质归属（2026-12-07）

- 公司资质改为「公司主体 + 公司资质」两级：新增 `company` 表，`company_qualification` 增加 `company_id`；
- 一个投标方可维护多家公司，每家分别维护营业执照、体系认证与行业资质；
- 公司卡片支持筛选、新增、编辑、删除；公司下仍有资质时禁止删除，避免资质悬空；
- 资质新增/编辑必须选择归属公司，列表增加「归属公司」列，汇总卡按当前公司统计；
- Seed 增加 3 家公司，5 条资质分别归属，覆盖长期、有效、临期、过期；
- 操作日志新增 `company.create / update / delete`；
- `tsc` 与页面全流程（新增公司 → 新增资质 → 删除）验证通过。

## 管理智能仓：公司公章上传（2026-12-07）

- 公司弹窗按「基础信息 / 联系方式与地址 / 公司公章」三块分区；
- `company` 表新增 `seal_path / seal_name / seal_size`，保存公章图片存储键；
- 新增 `POST /api/companies/seal`：仅负责人/管理员，支持 PNG / JPG / WEBP / SVG，最大 5MB；
- 公司卡片展示公章缩略图，未上传显示「无公章」；弹窗支持上传、更换、移除并实时预览；
- 更换或删除公司时自动清理旧公章文件（仅清理 `company-seal/` 下的上传文件）；
- Seed 为 3 家演示公司配置统一公章示例 `public/demo/cred/company-seal.svg`；
- `tsc`、`npm run build` 与浏览器上传→保存→回显流程验证通过。

## 管理智能仓：公司资质收敛为公司主体（2026-12-07）

- 确认维护范围为「公司主体 + 基础信息 + 联系人/地址/电话 + 公司公章」，下方资质记录列表超出范围，予以移除；
- 删除 `company_qualification` 表及对应 Action、弹窗、类型、字典与 Seed 数据；
- 公司页面只保留公司卡片：公章缩略图、公司全称、简称、信用代码、联系人/电话、地址、法人、状态；
- 支持关键词 / 状态筛选与新增、编辑、删除；公章上传、更换、移除保留；
- `tsc`、`npm run build` 与页面新增/删除流程验证通过。

## 报价文件与标书文件合并（2026-12-07）

- 生成文件收敛为一个「报价文件」，移除标书文件的生成入口、模板与列表；
- 删除 `generateBidDocument`、`buildBidHtml`，`DemoFile` 类型移除 `BID_DOC`；
- 合规自检从 7 项调整为 6 项，去掉「标书文件已生成」；
- 文件页只保留报价文件列表、生成按钮、合规自检与投标递交；
- `smoke-d3` 脚本同步调整为 1 个文件 / 6 项自检，本地执行通过；
- `tsc`、`npm run build` 与页面验证通过，标书相关文案已清理。

## 报价文件升级：投标公司 + 公章 + PDF（2026-12-07）

- 生成报价文件前，业务员在文件页选择投标公司；选择结果保存到 `opportunity.document_company_id`，下次默认带出；
- 公司选项通过 `listCompanyOptions` 提供，业务员可读、仅负责人/管理员可维护；
- 报价文件改为 PDF：用 Playwright Chromium 渲染 A4，新增 `lib/pdf.ts` 复用浏览器实例；
- PDF 内容包含项目信息、投标人信息、报价明细（按投标价等比例换算行金额）、合计、人民币大写、签字盖章区；
- 公章从公司档案读取并内嵌到盖章区，无公章时页面提示；
- 输出 `storage/generated/{id}-{caseNo}.pdf`，重新生成会清理旧报价文件；
- `next.config.ts` 将 `playwright` 设为 server external，部署脚本安装 Chromium 与中文字体；
- `smoke-d3` 通过（PDF 1 页、372KB），生产构建页面验证通过。

## 爬虫管理：手动触发采集（2026-12-07）

- 爬虫管理概览每个来源卡片新增「立即采集」按钮，点击后后台触发一次对应爬虫脚本；
- 新增 `triggerCrawlerRun`：校验负责人/管理员、来源支持情况与是否已有 RUNNING 任务；
- 采集进程 detached 启动，日志写入 `.data/crawler-logs/<source>-<时间>.log`，页面不阻塞；
- 支持来源：crecgec（Linux 下自动用 xvfb-run）、crccep；daqihui 尚未接入，按钮禁用；
- 同来源 10 分钟内有 RUNNING 记录或正在触发时拒绝重复点击；
- 操作日志新增 `crawler.trigger`；部署脚本补充 xvfb 安装；
- 实测触发 crccep 成功新增 3 条公告，测试数据已清理。

## 技能管理：业务规则实装（2026-12-07）

- 技能管理支持直接上传 `.md`（保留 ZIP 上传），上传后调用 AI 提取「业务执行规则」，存入 `skill_package.rules_text`；
- 新增 `rules_model / rules_parsed_at / rules_error`，未配置 Key 或解析失败时提取「业务规则」标题段落兜底；
- 运行时按 Skill 类型取当前启用版本的规则，追加到系统提示词，并声明为业务执行规则、不得改变输出 JSON 结构；
- 已接入：标讯解析（NOTICE_CLASSIFY）、询价清单（INQUIRY_CHECKLIST）、报价建议（QUOTE_ADVICE）、供应商推荐（SUPPLIER_MATCH）；DOCUMENT_GENERATE 暂未接 AI；
- 技能页新增「业务规则」列、当前 Skill 规则预览、上传文案与文件类型更新；
- 实测上传 md → DeepSeek 解析出 4 条规则 → 启用后 `systemPromptWithSkillRules` 正确追加；测试数据已清理并恢复内置版本。

## 爬虫管理：大企汇采集框架（2026-12-07）

- 新增 `scripts/crawler/daqihui.ts` 框架：读取 `crawler_config`、启动 Chromium、检查首页连通性、保存调试截图、写 `crawl_run`；
- 框架阶段固定标记 `STOPPED`，错误信息说明列表/详情解析待实现；
- 预留 `fetchCandidates / parseDetail / persistNotice` 三个 TODO 函数与类型；
- 手动触发映射新增 `daqihui`，按钮文案为「测试框架」；
- 支持 `DQH_BASE_URL / DQH_LIMIT / DQH_HEADLESS / DQH_TIMEOUT_MS` 环境变量与 `.data/daqihui-state.json` 会话；
- 新增 `docs/crawler-daqihui.md`，包含实现清单、登录方案、验收标准与合规注意；
- `tsc` 通过，脚本实际运行完成连通性检查。

## 大企汇：账号密码改用爬虫管理配置（2026-12-08）

- 大企汇登录不再读取 `.env`，统一从 `crawler_config`（管理智能仓 → 爬虫管理 → 大企汇）的账号密码读取；
- 新增 `scripts/crawler/daqihui-auth.ts`：配置加载、会话校验、自动登录、保存 `storageState`；
- 新增 `scripts/crawler/daqihui-login.ts` 与 `npm run crawler:daqihui-login`；
- `daqihui.ts` 触发时自动校验会话，失效则用配置账号密码重新登录，登录失败写入 `FAILED` 运行记录；
- 框架连通性检查改为打开真实商机页 `qcs.daqihui.com/.../sourcing_supplier_opportunity_market_new`；
- 已用数据库中的账号密码实测登录成功，`.env` 中的临时账号密码已移除。

## 爬虫去重与 AI 任务幂等（2026-12-08）

- 新增 `lib/crawler-dedup.ts`：按 `source+externalId`、`sourceUrl`、标准化标题三层判重；
- 标题标准化处理全半角、空白、标点与“询价公告/采购公告”等后缀，支持跨来源识别同一标的；
- `crccep`、`crecgec` 在拉取详情/生成 PDF 之前先判重，命中直接跳过；
- `daqihui` 的 `persistNotice` 已按同一规则实现，重复公告直接跳过；
- AI 解析任务改为 `enqueueAiParseJobOnce`，已有 PENDING/RUNNING/SUCCESS 任务时不再重复投递；
- 新增 `scripts/smoke-crawler-dedup.ts`，验证 externalId、标题标准化、不同标题不误判、任务幂等全部通过。

## 移除 mock 数据与前端 mock 代码（2026-12-08）

- 主看板改为真实数据库聚合（`lib/dashboard.ts`），统计待处理标讯、进行中商机、临近截止与待办/截止列表；
- 删除 `components/mocks/` 全部 mock 数据模块；类型迁到 `components/app-types.ts`，标讯展示字典迁到 `lib/notice-display.ts`；
- AI 标讯地区筛选改用 `REGION_OPTIONS` 的 code，修复原来按名称筛选不生效的问题；
- 移除侧边栏“演示数据/一键重置”、主看板“重置演示数据”和错误页 demo:reset 文案；
- 新增 `scripts/clear-demo-data.ts` 与 `npm run data:clear-demo`，已清理 53 条演示标讯、10 家供应商、3 条报价、3 家演示公司与全部演示日志；
- 部署脚本移除 `SEED_DEMO`，不再自动写入演示数据；README 与部署文档同步更新；
- 爬虫管理详情页新增「立即采集 / 测试框架」按钮，复用 `CrawlerTriggerButton`。

## 大企汇爬虫：完整采集实现（2026-12-08）

- 列表改为调用 `mainSearchV2`：近三天 + `INQUIRY_ORDER` + 目标公司 `companyId`，按公司分别分页；
- 默认目标公司 7 个，支持 `DQH_COMPANY_IDS` 覆盖；日志输出每家公司候选数；
- 详情调用 `queryDetail`：解析标题、采购人、商机编号、发布时间、截止时间、采购清单与报价要求；
- 附件从物料 `attachments` 下载到 `storage/daqihui/{id}/`，写入 `opportunity.files`，有附件才投递 AI 任务；
- 接入统一去重：入库前跳过已存在公告，重复不请求详情、不下载附件；
- 每轮新增上限取配置与 `DQH_LIMIT` 较小值，失败单条不影响其他公告；运行记录记录扫描/新增/失败原因；
- 已实测：7 家公司共 220 条候选，首轮新增 1 条；第二轮正确跳过已有并新增下一条；含附件商机下载 10 个附件并创建 AI 任务；
- 爬虫管理按钮恢复为「立即采集」，文档更新为已实现状态。

## 大企汇采集条数上限修正（2026-12-08）

- 确认每轮只采 1~3 条是配置 `crawler_config.maxItemsPerRun`（默认 3）导致，运行状态为 SUCCESS，不是报错；
- 修正 `DQH_LIMIT` 的默认行为：未显式设置时使用爬虫管理页面的配置，不再默认压到 3；
- 运行日志增加“候选公告数 / 本轮新增上限 / 上限来源”；
- 页面配置范围 1~50，`DQH_LIMIT` 仅在调试时临时覆盖。

## 大企汇：取消每轮条数限制，改为单条间隔（2026-12-08）

- 大企汇不再使用 `maxItemsPerRun`，一轮会处理完所有去重后的新公告；
- 每条公告入库后等待：无附件 10 秒，带附件 10~30 秒随机；最后一条不再等待；
- 支持 `DQH_DELAY_MS / DQH_DELAY_MIN_MS / DQH_DELAY_MAX_MS` 调试覆盖，`DQH_LIMIT` 仅用于调试限流；
- 爬虫管理配置页对大企汇隐藏“每轮最多入库”，展示入库节奏说明；
- 触发器的 RUNNING 判定窗口对大企汇放宽到 6 小时，避免长任务被误判为僵死；
- 已用 1 秒/1~2 秒的调试间隔验证：新增 2 条，间隔日志与去重均正常。

## 模块更名：成交跟踪 → AI成交反馈（2026-12-08）

- 左侧菜单、面包屑、页面标题统一改为「AI成交反馈」；
- 商机完成投标后的跳转文案、确认弹窗、标讯空状态说明同步更新；
- 后端列表错误提示与状态注释同步改名；路由仍为 `/history`。

## AI 标讯解析新增字段（2026-12-08）

- 新增解析字段：项目联系人、联系电话、付款周期、运输批次、运输周期；
- 付款方式与付款周期分开提取，运输批次与运输周期分开提取；
- 提示词版本升级为 `document-extract-v2`，系统规则与 JSON 结构同步更新；
- 解析归一化、missing 白名单、worker 字段映射、标讯详情/编辑弹窗展示全部接入；
- 实测解析映射与页面展示正常，旧数据缺少新字段时显示为空。

## AI 标讯筛选接入（2026-12-08）

- 新增 `lib/actions/notice-screening.ts`：根据「招标内容识别划分」Skill 的启用规则判断 AI 筛选通过 / 不通过；
- 输出 `passed / reason / confidence`，写回 `parsedJson.aiScreening / screeningReason / screeningModel / screenedAt / screeningSource`；
- 无规则、无 Key 或模型失败时，回落到分类 + 置信度 + 截止时间规则；
- AI 解析 worker 成功后自动执行筛选；无 PDF 的爬虫入库后直接执行；
- 标讯详情页新增「重新 AI 筛选」按钮，并展示筛选理由、来源、模型与时间，便于人工补充数据后重新判定；
- 新增提示词 `lib/ai/prompts/notice-screening`，业务规则通过 `NOTICE_CLASSIFY` Skill 追加；
- 实测：上传筛选规则 Skill → 规则解析 → 启用 → AI 判定并返回命中规则理由；测试 Skill 已清理并恢复内置版本。

## 清理爬虫采集数据脚本（2026-12-08）

- 新增 `scripts/clear-crawled-data.ts` 与 `npm run data:clear-crawled`；
- 默认清理 crecgec / crccep / daqihui 三个来源，可用 `--source=daqihui` 指定；
- 删除标讯（级联报价、审批、AI 任务）、ai_run、crawl_run、附件文件与相关操作日志；
- 保留用户、供应商、公司、Skill 与爬虫配置；
- 本次清理：216 条大企汇标讯、6 条运行记录、48 个附件文件，数据库业务数据归零，等待重新触发验证。

## AI 标讯新增 AI 筛选过滤器（2026-12-08）

- 列表筛选新增「AI 筛选」：全部 / AI 识别通过 / AI 识别不通过；
- `listNotices` 新增 `screening` 参数，按 `parsedJson` 中的 `aiScreening` 精确过滤；
- URL 支持 `?screening=PASSED|FAILED`，翻页与重置保留该条件；
- 实测：全部 267 条、通过 1 条、不通过 264 条，页面筛选与分页正常。

## AI 标讯分类接入 Skill（2026-12-08）

- 新增独立 Skill 类型 `NOTICE_SCREENING`（标讯筛选），AI 筛选改用它；`NOTICE_CLASSIFY` 只负责分类；
- 新增 `lib/actions/notice-classify.ts` 与 `lib/ai/prompts/notice-classify`：按分类 Skill 规则输出 SIMPLE / COMPLEX / UNKNOWN；
- 无 PDF 的爬虫入库后自动先分类、再筛选；有 PDF 的由 worker 解析时分类、解析后筛选；
- 标讯详情新增「重新 AI 分类」按钮，显示分类来源、模型与时间；
- 技能管理自动补全新增类型的系统内置版本，当前共 6 类；
- 已将用户上传的 `test_filter_skill` 规则迁移为 NOTICE_SCREENING 的启用版本，NOTICE_CLASSIFY 恢复内置；
- 实测：分类规则 Skill → AI 输出 SIMPLE 及理由；筛选规则 Skill → 山东高速标讯 PASSED。

## 技能管理：按功能隔离与上传来源记录（2026-12-08）

- 每类 Skill 页面只展示本类型的上传记录，`listSkillPackages` 严格按 `type` 过滤；
- 清理迁移产生的重复记录：`test_filter_skill` 只保留在「标讯筛选」下，「招标识别」只保留 `test_split_skill` 与内置版本；
- 上传接口新增 `sourcePage` 参数，校验页面 slug 与 `type` 一致，避免跨功能上传；
- 上传日志记录 `typeLabel` 与 `sourcePage`，方便追溯该 Skill 属于哪个功能；
- 版本列表新增「所属功能」列，显示该记录归属的 Skill 类型；
- 实测两个页面互不可见对方上传的记录。

## 供应商管理：Excel 批量导入（2026-12-08）

- 新增 `POST /api/suppliers/import`，支持 .xlsx / .xls / .csv，最大 10MB、5000 行；
- 按「供应商全称」作为唯一键 upsert，重复上传只更新，不产生重复记录；
- Supplier 新增 `province / city / primaryCategory / mainProducts / supplyCategorySummary` 字段，name 加唯一约束；
- 「贸易商/厂家」自动映射供应商类型：厂家→MANUFACTURER，贸易商→TRADER；
- 省份/城市尝试映射地区码，一级品类尝试映射品类字典，匹配不到保留文本；
- 供应商页新增「批量导入」按钮，导入后自动刷新并提示新增/更新/跳过数量；
- 供应商详情展示新增字段，列表在无品类/地区码时回退展示导入文本；
- 实测首次导入新增 2、跳过重复 1；二次导入更新 2、无重复记录；测试数据已清理。

## 供应商推荐：取消营业执照有效期应用（2026-12-08）

- AI 推荐候选不再包含 `hasBusinessLicense` / `licenseExpired`；
- 推荐提示词不再按营业执照有效性加减优先级，并明确说明不使用营业执照/资质有效期；
- 推荐侧规则打分忽略营业执照过期，其他资质过期仍保留判断；
- 推荐面板说明、规则兜底理由与文档同步更新；
- 供应商匹配页（matchSuppliers）行为保持不变。

## 供应商推荐：立项后自动生成（2026-12-09）

- `createCaseFromNotice` 在立项事务完成后自动调用 `recommendSuppliersWithAi`，不再需要人工点击「AI 推荐供应商」；
- 推荐结果持久化到 `opportunity.supplier_recommendation_json / at / model`，匹配页打开时直接读取展示；
- 阶段保持 `SHORTLISTED`（待询价），不自动发送询价、不自动推进到询价中；
- 自动推荐失败（无供应商、无候选、模型异常）不影响立项结果，页面仍可手动重新推荐；
- 匹配页 AI 推荐面板先加载已保存结果，没有结果时才显示生成入口；
- 实测：临时标讯立项后阶段为 SHORTLISTED，推荐结果成功落库并可回读（规则兜底 10 家），测试数据已清理。

## 商机详情：移除底部重复流程入口（2026-12-09）

- 删除商机详情页底部的「下一步」四步卡片与按钮（匹配供应商 / 询价报价 / 成本定价 / 报价文件）；
- 保留顶部阶段条、阶段提示与模块页签，用户统一从对应模块进入操作；
- 移除页面中重复的 flowSteps 计算与相关未使用导入；
- 仅保留需求明细、采购要求、项目信息等展示内容。

## 供应商匹配：移除冗余规则卡片（2026-12-09）

- 删除匹配页顶部「匹配规则：品类匹配 + 地区覆盖」整块说明卡片；
- 移除对应的加减分描述、黑名单/资质说明与重复的品类/地区展示；
- 页面直接从 AI 推荐面板与候选表格开始。

## 询价沟通清单：分组输出 + 立项自动生成（2026-12-09）

- 标讯立项后与供应商推荐并行自动生成询价沟通清单，不再需要进入匹配页手动点击；
- 输出改为按商品/大类分组：同一商品（含不同规格）聚合为一组，不同大类拆成多组；每组 points 分行列出确认点；
- 提示词升级为 `inquiry-checklist-v2`，要求每组 3~8 条、按重要程度排序；
- 规则兜底同步改为分组格式：按需求行商品名称聚合，同商品不同规格合并；
- 页面改为分组展示，新增「一键复制清单」按钮，复制文本为「分组标题 + 1. 2. 3.」格式；
- 旧版 items 格式仍可读取展示，兼容历史数据；
- 实测：立项后自动生成 2 组（钢板聚合两个规格、角钢单独一组）；AI 与规则兜底均验证通过。

## 询价清单：确认点合并为段落（2026-12-09）

- 提示词升级为 `inquiry-checklist-v3`：每组 2~5 条，能合并的确认点直接合并，不拆碎；
- 页面每组不再逐条编号展示，改为把组内确认点合并成一段话；
- 「一键复制清单」同步输出“分组标题 + 合并段落”，去掉 1./2./3. 展开；
- 规则兜底的确认点也压缩为 4 条并合并展示；
- 实测复制文本格式：分组标题下一行直接是一段合并后的确认内容。

## 询价报价页：移除重复的 AI 沟通文案（2026-12-09）

- 删除询价与报价页内嵌的 `InquiryChecklistPanel`；
- 沟通清单统一保留在供应商匹配页，避免同一功能在多处重复展示。

## 阿里云升级：tar 包升级脚本（2026-12-09）

- 新增 `scripts/upgrade-aliyun.sh`：从 `bidops-deploy.tar.gz` 升级现有 `/opt/bidops`；
- 升级前自动备份数据库、旧代码和 `.env`，并检查 `Supplier.name` 重名；
- 在临时目录完成依赖安装、Prisma 同步和构建，成功后才停服切换，健康检查失败自动回滚代码；
- 保留 `.env`、`.data`、`storage`，支持 `SKIP_DB_BACKUP`、`SKIP_BROWSER_INSTALL`、`APP_NAME`、`APP_DIR` 等参数；
- 新增 `docs/upgrade-aliyun.md` 说明上传、升级、备份与回滚流程；
- 已生成 `bidops-deploy.tar.gz` 及 SHA256 校验文件。

## 阿里云全量升级脚本（2026-12-09）

- 开发阶段改为全量升级：不保留旧数据库和旧附件；
- `scripts/upgrade-aliyun.sh` 改为 `prisma db push --force-reset` 重建数据库；
- 新增 `scripts/seed-baseline.ts`：清库后只创建 demo / manager / bidlead 三个登录账号和内置 Skill 默认版本；
- 默认清空共享存储历史附件，保留 `.data` 大企汇登录态（可用 `RESET_CRAWLER_STATE=yes` 清除）；
- 默认不备份旧数据库，可用 `DB_BACKUP=yes` 在清空前备份；
- 原保留数据脚本改名为 `scripts/upgrade-aliyun-keepdata.sh`；
- 更新 `docs/upgrade-aliyun.md`：打包、上传、执行、MySQL 权限、失败处理与升级后重新配置清单。

## 全量升级脚本：修复提前退出（2026-12-09）

- 修复 `parse_db_url()` 在端口不是默认值时返回 1，导致 `set -e` 在打印前几行日志后静默退出的问题；
- 函数末尾补充 `return 0`，并给 `storage_dir_from_env()` 同样补上；
- 脚本增加版本号 `2026-12-09.2`，启动日志会打印，便于确认执行的是修复后的脚本。

## Playwright：补装 Chromium Headless Shell（2026-12-09）

- 爬虫 headless 模式依赖 `chromium_headless_shell`，只安装完整 Chromium 时会报 Executable doesn't exist；
- `deploy-aliyun.sh`、`upgrade-aliyun.sh`、`upgrade-aliyun-keepdata.sh` 统一改为安装 `chromium chromium-headless-shell`；
- 服务器现场可用 `npx playwright install chromium chromium-headless-shell` 补装。

## Chromium 依赖：补充系统库兜底安装（2026-12-09）

- 部分系统 Playwright `install-deps` 无法识别，导致 `libatk-1.0.so.0` 等库缺失；
- 部署/升级脚本增加兜底：apt 先试 Ubuntu 24.04 的 t64 包，再试旧包名；RHEL 系使用 dnf 安装 atk 等常用库；
- 已安装浏览器本体时，只需补系统库即可，无需重新下载 Chromium。

## DeepSeek Key 本地到线上同步脚本（2026-12-09）

- 新增 `scripts/sync-deepseek-key.sh`：读取本地 `.env`，通过 SSH 同步 DeepSeek 配置到线上并重启服务；
- Key 走 SSH 标准输入，不出现在命令行参数中，终端只打印长度；
- 线上 `.env` 自动备份到 `/opt/bidops-backups`，原子替换并保持 600 权限；
- 支持 `--dry-run`、`--no-restart`、`--test-api`、自定义目录/用户/服务；
- 新增 `docs/sync-deepseek-key.md` 使用说明。

## 爬虫服务器兼容：浏览器自动回退（2026-12-10）

- 新增 `scripts/crawler/browser.ts`：优先系统 Chrome，缺失时自动回退 Playwright Chromium；
- `crecgec`、`crecgec-login`、`crecgec-backfill`、`crccep`、`items-pdf` 统一改用该启动器；
- 服务器只安装 Playwright Chromium / Headless Shell 也能运行，不再强制要求 Google Chrome；
- 支持 `CRAWLER_BROWSER=chromium|chrome` 强制选择浏览器；
- 三个爬虫的后续迭代统一以服务器可运行为验收标准。

## 中建云采：登录态采集框架（2026-12-10）

- 停用 `www.crccep.cn` 公开接口采集，改为登录 `bid.crccep.cn` 后进入 `ManageInfo`；
- 新增 `scripts/crawler/crccep-auth.ts`：账号密码从 `crawler_config` 读取，身份固定选择「客户及供应商」（`gys`）并校验；
- 登录态保存到 `.data/crccep-state.json`，失效自动重登；
- 新增 `npm run crawler:crccep-login`，支持 `CRCCEP_HEADLESS=0` 人工完成滑块验证；
- `scripts/crawler/crccep.ts` 改为登录框架：复用会话、校验入口、保存管理页调试快照、写 `crawl_run`；
- 列表/详情/附件/入库留待下一轮接入，当前运行状态为 `PARTIAL`；
- 爬虫配置页中建云采只允许「账号密码」，并展示身份固定说明；旧 PUBLIC 配置自动升级；
- 默认平台地址改为 `https://bid.crccep.cn/`。

## 中建云采：登录后列表筛选（2026-12-10）

- 新增 `scripts/crawler/crccep-filters.ts`，在登录后 ManageInfo 页应用筛选：
  - 状态：进行中；
  - 采购方式：快速询价 + 询比采购；
  - 仅显示可报名的；
  - 自动点击查询/搜索（如果存在）。
- 筛选控件按文字标签 + Element/Ant Design 常见结构做多级兜底，找不到时保存截图并报错；
- 已处理幂等：开关已勾选不重复点击，采购方式已选中不取消；
- `crccep.ts` 在筛选前后各保存一份 HTML/PNG 调试快照；
- `crawl_run` 状态为 `PARTIAL`，错误信息会记录已应用的筛选条件；
- 列表数据解析仍待下一轮接入。

## 中建云采：零费用自动报名（2026-12-10）

- 新增 `scripts/crawler/crccep-register.ts`；
- 点击列表中每行「报名」按钮，读取弹窗中的「标书费用」「保证金」；
- 只有两项都为 0 元时才勾选报名选项并提交底部报名按钮；
- 无弹窗、金额缺失、任意一项非零，一律跳过，不报名也不进入采集；
- 已处理幂等：已报名行跳过；复选框已勾选不重复点击；
- 支持 `CRCCEP_REGISTER_DRY_RUN=1` 只检查不提交；
- `crccep.ts` 在报名前后保存调试快照，`crawl_run` 记录扫描/成功/跳过统计；
- 后续数据采集只允许处理 `REGISTERED` 状态的标书。

## 中建云采：劳务标书排除（2026-12-10）

- 列表标题/内容包含「劳务」的标书整条跳过，不报名、不采集；
- 排除规则常量 `CRCCEP_EXCLUDED_KEYWORDS` 与 `containsExcludedKeyword()` 放在 `crccep-register.ts`；
- 报名统计新增 `skippedExcluded`，并写入 `crawl_run` 错误摘要；
- 后续列表/详情采集继续复用该排除规则。

## 中建云采：租赁标书排除（2026-12-10）

- 排除关键词从「劳务」扩展为「劳务」「租赁」；
- 标题/内容包含任一关键词的标书整条跳过：不报名、不采集；
- 报名统计和 `crawl_run` 摘要继续记录为「排除 N」；
- 模拟页面验证：租赁标书跳过，普通材料标书正常报名。

## 中建云采：报名后详情与采购文件下载（2026-12-10）

- 报名成功后刷新列表并重新应用筛选，等待行按钮变为「查看」；
- 只处理本轮 `REGISTERED` 的标书，非本轮报名或非成功记录不采集；
- 点击「查看」打开详情，定位「采购文件」区域并下载附件；
- 附件保存到 `storage/crccep/<externalId>/`，写入 `opportunity.files`；
- 支持登录态 request 下载和按钮触发的 Playwright download；
- 单附件失败不阻塞整条标书；没有附件则不创建 opportunity；
- 有 PDF 时投递 AI 解析任务；
- 新增 `scripts/crawler/crccep-collect.ts`，完善 `crawl_run` 采集统计；
- 模拟本地详情页验证：附件下载、入库、AI 任务投递均通过。

## 中建云采：报名后刷新与详情采集修正（2026-12-10）

- 报名成功后刷新列表时，只重新应用「进行中 + 快速询价/询比采购」，不再勾选「仅显示可报名的」，避免已报名标书被过滤；
- 修复列表行容器识别：无标准行 class 时向上找包含标题的最近祖先，避免多行被识别成同一行；
- 详情采集只处理本轮报名成功且按钮变为「查看」的标书；
- 模拟两行列表验证：两条分别进入详情，不会重复/遗漏。

## 中建云采：真实页面联调（2026-12-10）

- 使用本地登录态实际打开 bid.crccep.cn ManageInfo 页面并抓取真实 DOM；
- 确认真实结构：
  - 状态：`el-tabs`（进行中 / 邀请中 / 已参与 / 已结束 / 费用查询）；
  - 采购方式：单选 `el-select`，选项包含快速询价、询比采购；
  - 「仅显示可报名」：`el-switch`；
  - 搜索按钮文字：「搜索」；
- 因此采购方式改为分两轮执行：询比采购、快速询价；
- 确认报名弹窗是「报名信息」表格，表头含标书费用（元）、保证金（元）、状态；
- 弹窗表格表头与表体是分开的 table，已按 `.el-table` 容器分别读取；
- 只有勾选行内 `el-checkbox` 后底部「报名/响应」按钮才会启用；
- 劳务/租赁排除、零费用判断、dry-run 均已在真实页面验证。

## 中建云采：真实详情页与附件下载联调（2026-12-10）

- 实际打开登录态详情页，确认点击「查看」是当前页切换详情视图，URL 仍为 ManageInfo；
- 详情页关闭方式为点击「返回列表」；
- 采购文件位于 `.file-box`，每个附件为 `.file-preview-group`；
- 文件名没有 href，右侧 `.file-preview-icon` 触发下载；
- 已支持点击下载图标并通过 Playwright download 事件保存附件；
- 修复详情标题误取列表隐藏 h1 的问题，改为优先使用列表行标题；
- 真实页面验证：3 个采购文件成功下载、入库、附件路径正确；
- 真实 dry-run 验证：筛选、两轮采购方式、零费用识别、非零费用跳过均正常。

## 中建云采：单条全流程测试入口（2026-12-10）

- 新增 `CRCCEP_REGISTER_TARGET=标题片段`，只处理匹配的标书，避免全量报名；
- 新增 `CRCCEP_REGISTER_LIMIT=N`，限制调试扫描条数；
- 用于真实全流程验证：报名 → 列表变查看 → 下载采购文件 → 入库。

## 中建云采：真实全流程测试成功（2026-12-10）

- 使用真实登录态选择「ZTSSJ-YQTL--WZXJ20261103 柴油询价」做单条全流程测试；
- 页面筛选：询比采购 + 进行中 + 仅显示可报名；
- 弹窗读取：标书费用 0.00、保证金 0.00、状态未响应；
- 实际勾选并提交报名成功，列表按钮变为「查看」；
- 通过「查看」进入详情，下载采购文件：
  `柴油采购询价文件(ZTSSJ-YQTL-WZXJ20261103）.docx`
- 写入 opportunity id=821，附件写入 `storage/crccep/crccep-62bc01e45e28890b/`；
- 采购人、项目编号已按真实详情页校正；
- docx 附件当前不投递 AI 解析任务，仅 PDF 触发；
- crawl_run id=15 状态 SUCCESS，扫描 4 条，新增 1 条。

## AI 解析：支持 DOCX / XLSX（2026-12-10）

- 新增 `scripts/ai/document-text.ts`，统一提取 PDF / DOCX / XLSX / XLS / TXT / CSV 文本；
- DOCX 直接解压 `word/document.xml` 提取段落和表格文本；
- XLSX/XLS 使用 `xlsx` 转为工作表 CSV 文本；
- AI worker 从“只找 PDF”改为“优先 TENDER 附件中的可解析文档”；
- 中建云采采购文件为 docx 时也会投递 AI 解析任务；
- 已用真实柴油询价 docx 验证：解析出柴油、0#、85 吨、交付/验收/付款/联系人等字段，页面需求明细正常展示；
- 旧版 .doc 和扫描 PDF 仍不支持，会标记 SKIPPED 并提示原因。

## 页面预览：支持 DOCX / XLSX（2026-12-10）

- 新增 `/preview/<storage-key>` 路由；
- DOCX 使用 `mammoth` 转 HTML，XLSX/XLS 使用 `xlsx` 转 HTML 表格，PDF/图片重定向到 `/files`；
- AI 标讯详情页的招标文件 iframe 改为 `/preview/...`，DOCX 可直接在页面内查看；
- 增加「新窗口预览」和「下载」两个入口；
- 采购文件为 docx 的柴油询价已实测：iframe 正常显示正文，下载链接正确；
- 旧版 `.doc` 和扫描件仍需下载或 OCR，不支持在线预览。

## AI 解析：补充投标截止时间（2026-12-10）

- `ParsedFields` 新增 `bidDeadline`；
- 提示词升级为 `document-extract-v3`，要求输出 ISO 8601（+08:00）；
- AI worker 将解析结果写回 `opportunity.bidDeadline`；
- 采购要求字段展示新增「投标截止时间」；
- 柴油询价实测：从 docx 中提取 `2026-12-11T17:00:00+08:00`，DB 存为 UTC，页面显示 `2026-12-11 17:00`。

## 供应商：新增“供应商选择依据”预留子页面（2026-12-10）

- 新增 `/suppliers/selection` 子页面，用于后续维护供应商选择的基础信息与知识依据；
- 供应商页新增两个页签：供应商档案 / 供应商选择依据；
- 新页面明确区分：供应商档案仍维护供应商本身，选择依据页维护维度、准入规则、评分权重和知识依据；
- 当前为预留模块，不影响现有供应商列表、匹配和 AI 推荐流程。

## 供应商选择依据：字段与 Excel 导入（2026-12-10）

- 新增 Prisma 模型 `SupplierSelectionBasis`（表 `supplier_selection_basis`），字段：类型、市场、所在地、主营产品；
- 新增 `/api/supplier-selection/import`：支持 xlsx/xls/csv，表头校验，重复行按四字段哈希 upsert；
- 新增 `/api/supplier-selection/template`：下载导入模板；
- `/suppliers/selection` 改为真实数据列表 + 分页 + 导入按钮 + 模板下载；
- 四个字段完全相同的记录更新原行，不重复新增；
- 已本地验证：首次导入新增 2 条，重复导入更新 2 条，空行/文件内重复正确统计。

## 供应商推荐：拆分为货品来源 + 供应商推荐两阶段（2026-12-10）

- 新增 `lib/supplier-sourcing.ts`：根据商机商品、项目所在地和供应商选择依据，确定每个商品的来源；
- 阶段 1 规则：附近集散地优先，其次产地；没有依据时返回未配置；
- 阶段 2：按来源所在地区 + 商品匹配供应商，再执行原有规则评分和 AI 推荐；
- 推荐结果新增 `sourcing` 字段，并在匹配页展示「阶段 1 · 货品来源」；
- 来源地无匹配供应商时回退全部供应商，并在备注说明；
- 新增 `docs/supplier-selection-two-stage.md` 说明当前口径和限制。

## 供应商推荐：明确两阶段与 Skill 边界（2026-12-10）

- 阶段 1（货品来源选择）固定规则，不读取 Skill、不调用 AI；
- 阶段 2（供应商推荐）使用 `SUPPLIER_MATCH` Skill，Skill 规则注入 AI 推荐提示词；
- 阶段 2 的候选预筛选与规则评分仍是确定性代码，Skill 只影响模型重排；
- 推荐面板显示「阶段 1 · 货品来源（固定规则）」并注明阶段 2 由 Skill 管理；
- 文档补充两阶段职责边界。

## 中铁鲁班：数据库凭据、自动登录与频率控制（2026-12-10）

- 新增 `scripts/crawler/crecgec-auth.ts`：账号密码优先从 `crawler_config` 读取，兼容旧 `.env`；
- 会话有效直接复用；失效时自动登录；遇到图片验证码转为 `NEED_MANUAL_LOGIN` 并保存截图，不自动破解；
- 人工执行 `npm run crawler:login` 一次后可继续自动复用会话；
- 新增 `NEED_MANUAL_LOGIN` 运行状态并在爬虫记录中展示；
- 中铁鲁班最小调度间隔 30 分钟，页面触发和脚本都做频率检查；
- 脚本更新 `crawler_config.lastRunAt`，支持 `CRECGEC_FORCE_RUN=1` 调试绕过；
- 配置页增加自动登录/验证码说明和 30 分钟最小间隔提示。

## AI 标讯：数据来源下拉精简（2026-12-10）

- 「AI 标讯」数据来源下拉只保留 3 个已接入爬虫来源：中建云采、中国中铁采购电子商务平台、大企汇；
- 额外保留「全部来源」选项；
- 移除中国政府采购网、全国公共资源交易平台、广东省政府采购网、演示数据等冗余选项。

## 中铁鲁班：验证码自动识别全流程联调（2026-12-10）

- 合并 `cursor/crecgec-captcha-login` 到 main；
- 系统 Python 3.9.6 已具备 ddddocr 1.5.6 / onnxruntime 1.19.2；
- 自动登录首次识别验证码成功（f4pz），会话保存；
- 发现本机系统代理导致 eproport 首页超时，浏览器启动增加 `--no-proxy-server`；
- 完整采集成功：crawl_run 17，扫描 8 条，新增 1 条；
- 新商机 id=823，附件 PDF 1 个，AI 解析成功；
- 再次运行被 30 分钟频率限制拦截，验证通过；
- AI 筛选本轮返回 FAILED，爬虫和 AI 解析本身正常，筛选需单独排查。

## AI 标讯列表：projectCode 为空被误过滤（2026-12-10）

- 现象：主看板待处理 3 条，AI 标讯列表只显示 1 条；
- 原因：`listNotices` 使用 `NOT (projectCode LIKE 'BID-%' OR parsedJson LIKE ...)`，MySQL 中 NULL 的 NOT LIKE 结果仍为 NULL，导致 projectCode 为空的标讯被整体排除；
- 修复：显式保留 `projectCode IS NULL` 和 `parsedJson IS NULL`，再排除 BID- / PROJECT_CREATED；
- 验证：默认「进行中」列表现在返回 3 条，与看板一致。

## 商机：新增「原始信息」模块（2026-12-10）

- 商机页签新增「原始信息」，立项后仍可回看采集时的原始标讯；
- 新增 `/opportunities/[id]/original` 页面；
- 展示原始标讯字段、来源、编号、采购人、预算、时间、地区、品类；
- 展示原始公告文件 PDF / DOCX / XLSX 预览和下载；
- 展示原始解析字段、需求明细和原始公告正文；
- 原始信息模块始终开放，终态商机也可查看。

## 标讯截止时间：支持旧版 .doc 附件（2026-12-10）

- 现象：`/notices/826` 没有截止时间，附件是旧版 `.doc`；
- 原因：AI 文档解析之前只支持 PDF/DOCX/XLSX，`.doc` 没有投递 AI 任务，也没有解析截止时间；
- 新增 `word-extractor`，支持旧版 `.doc` 文本提取；
- AI worker 和爬虫入库都支持 `.doc`，自动投递解析；
- `/preview` 页面支持 `.doc` 以文本形式预览；
- 826 重新解析后，从文档中提取 `2026-12-14 14:30` 并写入 `bidDeadline`；
- 同时解析出运输服务、送桩器规格、付款方式、联系人和 1 行需求。

## 公司资质：新增营业执照与银行账户图片（2026-12-10）

- Company 新增 `business_license_path/name/size` 和 `bank_account_path/name/size` 字段；
- 新增 `/api/companies/image`，按 `kind=seal|business_license|bank_account` 上传到不同目录；
- 公司新增/编辑弹窗改为统一图片上传组件，支持公章、营业执照、公司银行账户三张图片；
- 公司列表卡片展示营业执照和银行账户缩略图；
- 更新/删除公司时同步清理被替换或删除的图片文件；
- 已验证图片上传、字段保存、列表展示和删除流程。

## 招标文件格式解析：第一版（2026-12-10）

- 新增 `lib/ai/prompts/bid-document-spec`：从招标文件提取章节、报价表列、必交附件和提交要求；
- 新增 `lib/actions/bid-document-spec.ts`：解析并保存到 `opportunity.bidDocumentSpecJson`；
- 商机「原始信息」页新增「招标文件格式」面板，可手动解析和查看章节/报价表结构；
- 826 实测：识别第二章「供应商报价」、12 列报价表、附件 1~4、提交要求；
- 修复 `pdf-parse` 在 Next Server Action 中被打包时读取测试 PDF 的问题，改为直接引用 `pdf-parse/lib/pdf-parse.js`；
- 当前只解析格式，不生成正文、不计算金额。

## 招标文件格式解析：保留固定模板文字（2026-12-10）

- 提示词升级为 `bid-document-spec-v2`；
- 章节新增 `templateText`，逐字保留章节固定表述；
- 表格新增 `headerText` / `footerText`，保留表格前后的固定文字和备注；
- 826 实测已保留“致：中国铁建港航局……现将报价情况如下：”等原文；
- 页面展示固定模板文字、表格前文字和表格后备注，便于人工确认。

## 报价文件生成：接入格式解析固定文本（2026-12-11）

- 原因定位：`generateDocument()` 之前只使用固定 `buildHtml` 模板，从未读取 `bidDocumentSpecJson`，因此生成 PDF 没有招标文件固定文本；
- 生成时读取格式解析结果，将 `quoteTable.headerText` 插入报价明细表前，将 `quoteTable.footerText` 插入表格后；
- 没有报价表结构时保持原模板行为；
- 当前只接入固定文本，报价表列结构和报价数据映射仍待下一步。

## 报价文件生成：改为招标文件格式驱动（2026-12-11）

- 定位：`generateDocument()` 未读取 `bidDocumentSpecJson`，仍走固定模板；
- 新增 `partOfBid`：区分写入报价文件的章节与仅项目参考的公告/一览表；
- 生成时按解析章节输出固定模板文字、表格列、附件清单；
- 章节与表格固定文字去重，避免同一段「致：……」出现两次；
- 12 列报价表使用紧凑字号；
- 营业执照、银行账户图片限宽转码，避免 PDF 膨胀到 10MB+；
- 826 实测：生成内容包含第二章固定文字、12 列报价表、附件 1~4。

### 826 重新生成验证

- 4 页 PDF，约 1.0 MB（此前资质原图直嵌为 10 MB+）；
- 固定文字「致：……」只出现一次；
- 第一章公告、拟运输服务一览表不再写入报价文件（`partOfBid=false`）；
- 12 列报价表完整生成，含税总价已填，缺少税率的列显示「—」；
- 附件 1~4 原固定文字保留；
- `tsc`、`npm run build` 通过。


## 报价文件生成：改为原 Word 版式驱动（2026-12-11）

- 新增 `lib/docx-template.ts`：调用 LibreOffice 与 python-docx，按招标文件原 DOCX 生成 PDF；
- 新增 `scripts/document/fill_bid_docx.py`：
  - 从“第二章 供应商报价”开始裁剪，保留原章节和附件；
  - 填充公司名称、法人、地址、联系人、日期；
  - 按列填充 12 列报价表，保留原列宽和边框；
  - 公章使用浮动锚定，不挤占正文行高；
  - 营业执照、银行账户插入 4.2 资质材料位置；
  - 宋体/黑体/仿宋统一映射到 Noto CJK，保证 Linux 渲染；
- 826 实测：8 页，版式与原文基本一致，固定文字、报价表、附件 1~4 均保留；
- 不可用时自动回退 HTML 模板；
- 部署脚本新增 LibreOffice、Noto CJK、python-docx venv 安装。

## 中建云采：补录平台侧已报名、本地缺失的标书（2026-12-11）

- 原逻辑只采集本轮新报名的标书，本地库清理后，平台已报名的标书不会回补；
- 现在每轮报名阶段结束后都会刷新列表、取消「仅显示可报名」，扫描所有「查看」行；
- 平台已报名但本地不存在时，进入详情、下载采购文件、创建 opportunity；
- 本地已存在时按重复跳过，不重复下载；
- 劳务/租赁标书仍按原规则跳过；
- 新增 `CRCCEP_COLLECT_LIMIT`，用于限制单轮补录数量，便于测试；
- 文档更新：`docs/crawler.md`。


### 验证：已报名补录（2026-12-11）

- 旧逻辑把 `ManageInfo` 列表 URL 当详情 URL，所有行都匹配到 826，出现“重复 17”；
- 修复后按 `externalId` / 标题去重，列表 URL 不再参与；
- 实测补录成功：`CRCC-16J-CFDZG-2026-012` → 商机 `830`，附件 1 个；
- 采集上限 `CRCCEP_COLLECT_LIMIT=1` 生效；
- 劳务/租赁仍跳过。

## 物料报价与报价文件原版式完善（2026-12-11）

- 商机详情新增只读「物料明细」，从招标附件 DOCX/DOC 表格解析并缓存；
- 报价录入支持物料级录入、Excel 导入、按物料明细添加、部分填写、分项合计；
- 报价总额自动计算并可人工修改；选定报价可编辑，投标价以成本卡审核价为准；
- 品牌「必填」改为报价时必须填写实际品牌；
- 交货日期字段按物料录入明确日期，并写入 Word 报价表；
- 修复 Word 报价表公式行/合计行识别及合并单元格覆盖问题；
- 修复 AI执行列表空截止时间、已定价项目搜不到的问题，关键词支持数字 ID。

## 正式版占位功能清理（2026-12-13）

界面上挂着「正式版支持」的入口，按项处理。已删除的不再保留按钮。

| 位置 | 功能 | 处理 |
|---|---|---|
| AI 投标标讯列表 | 导入标讯 | 已删除 |
| 操作日志 | 导出日志 | 已删除 |
| 主看板 | 新建标讯 | 已删除 |
| 标讯详情 | 确认字段 | 已开放手动更正 |
| 商机详情 · 物料明细 | 调整分组 / 保存 | 已接（与标讯详情共用组件） |
| 商机详情 · 物料明细 | 导出清单 | 待定 |

仍写着「正式版」的文案，不是按钮：

- 报价页：定商后更换供应商，需先在正式版取消选定。
- 供应商匹配页：无匹配时提示去正式版维护供应商库。
- 爬虫配置页：密码旁写着「演示环境明文保存，正式版应加密」。

顶栏「演示环境」和侧栏「DEMO v0.2」是环境标识，不在这张清单里。
