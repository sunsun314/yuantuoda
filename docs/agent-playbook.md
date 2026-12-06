# Demo 多 Agent 协作手册

> **数据库口径**：正式交付使用 MySQL 8.0；`sqlite-prisma` 技能仅用于 Demo 阶段的 SQLite 实现，交付前完成迁移。

## 1. 角色

| Agent | 模式 | 负责 | 可写目录 | 不碰 |
|---|---|---|---|---|
| `demo-orchestrator` | primary | 契约、拆分、集成、验收 | `docs/`、根配置、`.opencode/` | 业务代码 |
| `demo-backend` | subagent | schema、seed、Action、状态流转 | `prisma/`、`lib/`、`scripts/` | 页面与样式 |
| `demo-frontend` | subagent | 10 个页面、组件、交互 | `app/`、`components/`、`public/`、`styles/` | schema 与规则 |
| `demo-qa` | subagent | 6 条链路、死链、reset 验证 | `tests/`、`e2e/`、`playwright.config.ts` | 产品代码 |

## 2. Skill

| Skill ID | 用途 | 主要使用者 |
|---|---|---|
| `demo-page-scaffold` | 列表/详情页骨架、三态、禁用提示 | frontend |
| `sqlite-prisma` | SQLite 适配、迁移、单例、WAL、reset | backend |
| `seed-fixtures` | 3 标 / 10 供应商 / 3 报价，幂等 | backend |
| `flow-guard` | 阶段流转、门禁、中文错误、事务 | backend + frontend |
| `demo-acceptance` | 6 条链路、Playwright、缺陷格式 | qa |

Agent 是“谁做”，Skill 是“怎么做”。Skill 不绑定 Agent，任何 Agent 都可以按 ID 调用。

## 3. 调用方式

在对话里直接点名：

```text
用 demo-orchestrator 开始 D1：先检查契约，再拆分任务
```

或让主 Agent 启动子 Agent：

```text
让 demo-backend 按契约实现 notice 相关 Action
让 demo-frontend 用 demo-page-scaffold 做 /notices
让 demo-qa 跑 flow 1 并输出缺陷清单
```

如果自定义 Agent 没出现在列表里，执行 `/reload` 重新加载配置。

## 4. 开发顺序

```
D1 上午  orchestrator：冻结 docs/demo-contracts.md
D1 下午  backend：schema + seed        ┐
         frontend：布局 + 登录 + 列表  ┘ 并行
D2       backend：详情/立项 Action     frontend：标讯详情、商机详情
D3       backend：匹配/询价            frontend：匹配页、询价页      qa：flow 1
D4       backend：报价/比价/推荐       frontend：报价页、比价页      qa：flow 2-3
D5       backend：成本/文件/日志       frontend：成本页、文件页、日志 qa：全链路
D6       orchestrator：集成与彩排      backend/frontend：修问题      qa：回归
```

## 5. 三条硬规则

1. **一个目录同一时间只有一个 Agent 写。**
2. **跨边界需求走 orchestrator**，执行 Agent 不互相直接改对方目录。
3. **QA 不修产品代码**，只报缺陷；否则验收失效。
4. **依赖安装由 backend 执行**（`npm i`），但必须在回报里列出新增依赖；`package.json` 的 scripts 由 orchestrator 统一维护。

## 6. 契约变更

任何路由、Action 签名、状态、种子 ID、组件 Props 的变更：

1. 先改 `docs/demo-contracts.md`；
2. 在变更记录里写日期、版本、原因；
3. 通知受影响的 Agent；
4. 再改代码。

## 7. 交付与验收

每个 Agent 完成任务后按固定格式回报：

```text
完成：...
验证：...
阻塞：...
```

orchestrator 只在以下条件满足时宣布 Demo 通过：

- 10 个页面可打开；
- 6 条链路可点通；
- 刷新状态保留；
- 暂不做的按钮置灰有提示；
- `npm run demo:reset` 可恢复；
- 无 P0 缺陷；
- 1440×900 布局正常。

## 8. 文件位置

```
.opencode/
├── agents/
│   ├── demo-orchestrator.md
│   ├── demo-backend.md
│   ├── demo-frontend.md
│   └── demo-qa.md
└── skills/
    ├── demo-page-scaffold/SKILL.md
    ├── sqlite-prisma/SKILL.md
    ├── seed-fixtures/SKILL.md
    ├── flow-guard/SKILL.md
    └── demo-acceptance/SKILL.md

docs/
└── demo-contracts.md
```

Agent 与 Skill 修改后自动生效；如未刷新，执行 `/reload`。
