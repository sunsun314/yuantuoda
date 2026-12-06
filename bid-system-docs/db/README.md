# BidOps 数据库设计（P0 精简版）

对应文档：`../投标作业系统-需求文档-v0.2.md`

> **数据库口径**：正式交付使用 MySQL 8.0；下方 `schema.prisma` / `schema-simple.sql` 为早期 PostgreSQL 基线，交付前需转换为 MySQL DDL（部分唯一索引、自动更新触发器等需改写）。

## 文件

| 文件 | 用途 |
|---|---|
| `schema.prisma` | **当前生效**，5 张表，Prisma 模型 |
| `schema-simple.sql` | 可直接执行的 PostgreSQL DDL（Prisma 生成 + 手工补充） |
| `schema-full.prisma` | 完整版参考（38 表），不参与当前开发，后续按需拆表时查阅 |

## 两个已确认的决策

1. **一个商机 = 一个投标项目**，不拆 `project`，暂不支持多标段。
2. **比价只看总价**（`supplier_quote.final_cost`），`items` 仅作明细留档。

## 表一览

| 表 | 说明 | 关键字段 |
|---|---|---|
| `sys_user` | 用户与登录 | `username` `password_hash` `role` `status` |
| `opportunity` | 商机，兼任投标项目，核心流转表 | `match_status` `stage` `owner_id` `parsed_json` `selected_quote_id` |
| `supplier` | 供应商档案 | `categories` `regions` `qualifications` `quote_count` `deal_count` |
| `supplier_quote` | 一个商机的多条报价 | `opportunity_id` `final_cost` `items` `is_selected` |
| `operation_log` | 操作留痕，只追加 | `action` `biz_type` `biz_id` `before_json` `after_json` |

## 状态取值

| 字段 | 取值 |
|---|---|
| `sys_user.role` | `BIDDER` `SOURCING` `MANAGER` `ADMIN` |
| `opportunity.match_status` | `PENDING` `MATCHED` `UNMATCHED` `IGNORED` |
| `opportunity.stage` | `NEW` `SHORTLISTED` `SOURCING` `QUOTED` `SUPPLIER_SELECTED` `VERIFIED` `PRICED` `DOC_READY` `SUBMITTED` `WON` `LOST` `ABANDONED` `FAILED` |
| `opportunity.bid_result` | `WON` `LOST` `ABANDONED` `FAILED` |
| `supplier.status` | `ACTIVE` `INACTIVE` `BLACKLISTED` |
| `supplier_quote.status` | `DRAFT` `RECEIVED` `NORMALIZED` `INVALID` |

状态字段用 `VARCHAR` 而不是数据库枚举，新增状态不需要改表。取值校验放在应用层，变更时写 `operation_log`。

## JSONB 字段约定

```jsonc
// opportunity.files / bid_files
[{ "name": "招标文件.pdf", "type": "TENDER", "path": "case/123/a.pdf", "size": 1048576 }]

// supplier.categories
[{ "code": "0101", "name": "手动工具" }]

// supplier.qualifications
[{ "type": "BUSINESS_LICENSE", "file_path": "sup/1/license.pdf", "number": "9144...", "expires_at": "2028-01-01", "verified_at": "2026-11-24" }]

// supplier_quote.items（仅留档，不参与比价）
[{ "line_no": 1, "name": "防护手套", "spec": "12双/包", "unit": "包", "qty": 200, "unit_price": 18.5, "amount": 3700, "lead_days": 7 }]
```

## 建库

方式一：直接执行 SQL（推荐 MVP）

```bash
createdb bidops
psql -d bidops -f schema-simple.sql
```

方式二：使用 Prisma 迁移

```bash
DATABASE_URL="postgresql://u:p@localhost:5432/bidops" \
  npx prisma migrate dev --name init --schema bid-system-docs/db/schema.prisma
```

Prisma 无法表达以下对象，迁移后需要单独执行 `schema-simple.sql` 末尾「手工补充」段：

- `uq_opportunity_source_ext`：同平台同公告唯一；
- `uq_quote_selected`：一个商机只能选一条报价；
- `fk_opportunity_selected_quote`：商机指向选中报价；
- `idx_supplier_categories` / `idx_supplier_regions`：JSONB / 数组索引；
- `idx_opportunity_title_trgm`：标题模糊搜索；
- `updated_at` 触发器。

## 业务规则落点

| 规则 | 实现 |
|---|---|
| 不匹配的商机不进入流程 | `match_status != 'MATCHED'` 时页面隐藏，`stage` 不动 |
| 至少 3 家有效报价才能进下一步 | `count(quotes where status in ('RECEIVED','NORMALIZED')) >= 3` |
| 比价 | `select * from supplier_quote where opportunity_id = ? order by final_cost` |
| 选中供应商 | 事务：清空旧 `is_selected` → 设置新记录 → 回写 `opportunity.selected_quote_id`、`bid_price` |
| 报价次数 / 成交次数 | 建议查询统计；若用缓存字段，在报价新增/选中/取消时同事务更新 |
| 资质过期 | `qualifications` 内 `expires_at` 每日扫描（应用层） |
| 操作留痕 | 每个写操作写一条 `operation_log`，含 before/after |
| 重新解析 | 覆盖 `parsed_json` 前，先把旧值写入 `operation_log.after_json` 或另存快照 |

## 索引说明

- `(source, external_id)` 部分唯一：保证采集去重；
- `(stage, bid_deadline)`：作战室按阶段和截止时间排序；
- `(owner_id, stage)`：我的待办；
- `(opportunity_id, final_cost)`：比价页；
- `(opportunity_id, supplier_id, round)` 唯一：同一轮同一供应商只有一条；
- `operation_log (biz_type, biz_id, created_at)`：按对象查历史。

## 什么时候需要拆表

| 触发条件 | 加表 |
|---|---|
| 要逐行比价、按需求行核对 | `quote_item` |
| 一个商机多个标段/包 | `package` |
| 投标文件要版本、审批、hash | `document_version` |
| 多人分阶段待办、SLA、升级 | `task` |

在这四条出现之前，5 张表够用，JSONB 拆表是机械迁移。

## 后续可补

- 登录失败锁定、会话表（如果需要强制下线）；
- 采集源配置表（当前策略参数还可以先写在配置文件）；
- 附件表（当前文件路径放在 JSONB，量大后再独立）；
- 审计日志归档与只追加触发器。
