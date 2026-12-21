# BidOps Demo

投标作业系统 Demo，用于与业务方对齐页面与流程。

## 运行

本项目使用 MySQL 8.4。先复制环境变量并配置数据库连接：

```bash
cp .env.example .env
# 编辑 .env 中的 DATABASE_URL
npm install
npm run db:push
npm run dev
```

打开 http://localhost:3000。业务数据通过爬虫采集或页面录入产生，不再自动写入演示数据。

本机开发 MySQL 的安装与启停见 `docs/local-mysql.md`；ECS 部署见 `docs/deploy-aliyun-mysql.md`。

初始账号：

| 账号 | 密码 | 角色 |
|---|---|---|
| `demo` | `demo123` | 业务员 |
| `bidlead` | `demo123` | 投标负责人（立项/核价审批） |
| `manager` | `demo123` | 部门负责人 |

## 技能管理

左侧「技能管理」仅负责人/管理员可见，分 8 类管理 Skill：分类规则、筛选规则、产品明细分组、潜在供应商推荐、商品来源匹配规则、产品规则、供应商推荐规则、利润点建议规则。每类页面只展示本类上传记录，支持上传解析、设为当前、恢复系统默认。

## AI 与规则边界

- 真实调用大模型：标讯解析/分类/需求行拆分、询价沟通清单、报价推荐中的 AI 综合建议；
- 规则或模板：供应商匹配；报价文件按招标文件原 Word 版式填充；报价推荐采用「规则评分 + AI 建议」；
- 页面使用「AI 解析」「AI 生成沟通清单」「AI 综合建议」以及「规则评分」「规则兜底」等文案，不把纯规则能力标成 AI。

## 文档

- `bid-system-docs/投标作业系统-Demo需求文档-v0.2.md` — Demo 范围与 7 幕脚本
- `bid-system-docs/投标作业系统-需求文档-v0.2.md` — 正式版需求
- `docs/demo-contracts.md` — 路由、Action、状态、种子、视觉规范
- `docs/agent-playbook.md` — 多 Agent 协作手册

## 多 Agent

- `demo-orchestrator`（primary）：契约、拆分、集成、验收
- `demo-backend`：数据库（开发 MySQL 8.4，ECS 自建 MySQL）、seed、Server Action、状态流转
- `demo-frontend`：页面、组件、交互
- `demo-qa`：6 条链路、死链、reset 验证

## Demo 范围

16 个页面、6 条链路、3 条核心标讯、10 家供应商、3 条报价；含投标负责人的立项审批、最终核价门禁、按阶段开放的模块门禁，以及 AI 询价沟通清单。
