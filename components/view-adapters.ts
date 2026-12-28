/**
 * 后端 DTO → 页面视图模型。
 *
 * 页面类型契约在 components/app-types.ts，
 * 这里把 lib/types.ts 的 Action 返回值映射成同一套形状，
 * 避免为了接真实数据去改 10 个页面的展示代码。
 */

import type {
  LogItem as ApiLogItem,
  NoticeDetail as ApiNoticeDetail,
  NoticeListItem as ApiNoticeListItem,
  OpportunityDetail as ApiOpportunityDetail,
  ParsedNotice as ApiParsedNotice,
  RequirementLine as ApiRequirementLine,
} from "@/lib/types";
import type {
  DemoFile,
  NoticeDetail as ViewNoticeDetail,
  NoticeListItem as ViewNoticeListItem,
  OperationLogItem,
  OpportunityDetail as ViewOpportunityDetail,
  ParsedJson,
  RequirementLine as ViewRequirementLine,
} from "@/components/app-types";

const ACTION_LABELS: Record<string, string> = {
  "notice.create_case": "立项",
  "notice.ignore": "忽略标讯",
  "notice.update": "人工修正标讯",
  "notice.manual_create": "手工录入标讯",
  "notice.update_ai_status": "修改 AI 状态",
  "notice.screen": "AI 筛选标讯",
  "notice.classify": "AI 分类标讯",
  "notice.submit_project": "提交立项",
  "approval.project_approved": "立项审批通过",
  "approval.project_rejected": "立项审批驳回",
  "cost.submit_approval": "提交核价",
  "approval.price_approved": "最终核价通过",
  "approval.price_corrected": "更正核价并通过",
  "approval.quote_adjust": "核价调整报价",
  "approval.price_reopened": "修改审批结果",
  "approval.price_rejected": "最终核价驳回",
  "opportunity.update_requirements": "修改需求",
  "opportunity.stage_change": "阶段流转",
  "opportunity.parse": "标书解析",
  "quote.create": "录入报价",
  "quote.update": "修改报价",
  "quote.select": "选定报价",
  "quote.select_group": "按物料组选定供应商",
  "quote.apply_plan": "采用供应商组合",
  "quote.create_inquiry": "已发送询价",
  "quote.advice": "生成报价建议",
  "margin.advice": "推荐目标毛利率",
  "inquiry.checklist": "生成询价清单",
  "material.groups_save": "保存物料分组",
  "material.acceptance_save": "保存验收方式",
  "material.groups_ai": "AI 物料分组",
  "bid.submit": "完成投标",
  "crawler.config.update": "更新爬虫配置",
  "crawl.crecgec": "采集公告",
  "crawl.backfill_attachments": "补抓原始附件",
  "crawl.crccep": "采集公告",
  "crawler.trigger": "手动触发爬虫",
  "skill.upload": "上传 Skill 包",
  "skill.activate": "启用 Skill",
  "skill.reset_default": "恢复默认 Skill",
  "cost.save": "保存最终确认卡",
  "cost.sign": "签署最终确认卡",
  "document.generate": "生成报价文件",
  "bid.review": "成交复盘",
  "supplier.create": "新增供应商",
  "category.create": "新增品类",
  "category.rename": "修改品类",
  "category.delete": "删除品类",
};

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function number(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toFieldRecord(
  fields: ApiParsedNotice["fields"] | undefined,
): Record<string, string> {
  if (!fields) return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === null || value === undefined || value === "") continue;
    result[key] = String(value);
  }
  return result;
}

function toParsedJson(parsed: ApiParsedNotice | null): ParsedJson {
  if (!parsed) {
    return {
      classification: "UNKNOWN",
      classificationReason: "未解析",
      confidence: 0,
      fields: {},
      missing: [],
    };
  }
  return {
    classification: parsed.classification,
    classificationReason: text(parsed.classificationReason, "AI 未给出分类理由"),
    confidence: number(parsed.confidence, 0),
    aiScreening:
      parsed.aiScreening === "PASSED" ||
      parsed.aiScreening === "FAILED" ||
      parsed.aiScreening === "UNKNOWN"
        ? parsed.aiScreening
        : undefined,
    screeningReason: parsed.screeningReason,
    screeningModel: parsed.screeningModel,
    screenedAt: parsed.screenedAt,
    screeningSource:
      parsed.screeningSource === "AI" || parsed.screeningSource === "RULE"
        ? parsed.screeningSource
        : undefined,
    classificationModel: parsed.classificationModel,
    classifiedAt: parsed.classifiedAt,
    classificationSource:
      parsed.classificationSource === "AI" || parsed.classificationSource === "RULE"
        ? parsed.classificationSource
        : undefined,
    fields: toFieldRecord(parsed.fields),
    missing: parsed.missing ?? [],
  };
}

function toFiles(files: DemoFile[] | undefined): DemoFile[] {
  return (files ?? []).map((file) => ({
    name: file.name,
    type: file.type,
    path: file.path,
    size: number(file.size, 0),
  }));
}

function requirementView(
  line: ApiRequirementLine,
  index: number,
): ViewRequirementLine {
  return {
    lineNo: line.lineNo ?? index + 1,
    name: line.name,
    spec: line.spec,
    unit: line.unit,
    quantity: number(line.qty, 0),
    remark: line.remark ?? undefined,
  };
}

export function toNoticeListItem(item: ApiNoticeListItem): ViewNoticeListItem {
  return {
    id: item.id,
    externalId: item.externalId ?? item.projectCode ?? item.id,
    source: item.source,
    sourceLabel: item.sourceLabel,
    projectCode: item.projectCode ?? "",
    tenderCode: item.tenderCode ?? null,
    title: item.title,
    purchaser: item.purchaser ?? "—",
    agency: item.agency ?? "—",
    region: item.regionName ?? item.regionCode ?? "—",
    regionCode: item.regionCode ?? "",
    category: item.categoryName ?? item.categoryCode ?? "—",
    categoryCode: item.categoryCode ?? "",
    budgetAmount: item.budgetAmount == null ? null : Number(item.budgetAmount),
    publishAt: item.publishAt ?? "",
    signupDeadline: "",
    bidDeadline: item.bidDeadline ?? "",
    stage: item.stage,
    opportunityId: item.noticeStatus === "PROJECT_CREATED" ? item.id : "",
    noticeStatus: item.noticeStatus,
    classification: item.classification ?? null,
    confidence: item.confidence ?? null,
    aiScreening: item.aiScreening,
    hasFiles: item.hasFiles,
    voidedAt: item.voidedAt ?? null,
    voidReason: item.voidReason ?? null,
    createdAt: item.createdAt ?? item.updatedAt,
  };
}

export function toNoticeDetail(item: ApiNoticeDetail): ViewNoticeDetail {
  return {
    ...toNoticeListItem(item),
    sourceUrl: item.sourceUrl ?? null,
    publishAt: item.publishAt ?? "",
    description: text(item.parsed?.classificationReason, "—"),
    procurementMethod: "公开招标",
    openAt: item.openAt ?? "",
    depositRequired: item.depositRequired,
    caRequired: item.caRequired,
    requirements: (item.requirements ?? []).map(requirementView),
    files: toFiles(item.files),
    fileSupplementedAt: item.fileSupplementedAt ?? null,
    fileSupplementNames: item.fileSupplementNames ?? [],
    filesCleanedAt: item.filesCleanedAt ?? null,
    parsedJson: toParsedJson(item.parsed),
    parsedAt: item.parsedAt ?? "",
    parseModel: item.parseModel ?? "demo-precomputed",
    rawText: item.rawText ?? "",
  };
}

export function toOpportunityDetail(
  item: ApiOpportunityDetail,
): ViewOpportunityDetail {
  return {
    id: item.id,
    externalId: item.externalId ?? item.projectCode ?? item.id,
    projectCode: item.projectCode ?? "",
    tenderCode: item.tenderCode ?? null,
    sourceUrl: item.sourceUrl ?? null,
    title: item.title,
    purchaser: item.purchaser ?? "—",
    agency: item.agency ?? "—",
    region: item.regionName ?? item.regionCode ?? "—",
    regionCode: item.regionCode ?? "",
    category: item.categoryName ?? item.categoryCode ?? "—",
    procurementMethod: "公开招标",
    budgetAmount: item.budgetAmount == null ? null : Number(item.budgetAmount),
    publishAt: item.publishAt ?? "",
    bidDeadline: item.bidDeadline ?? "",
    stage: item.stage,
    owner: {
      id: item.ownerId ?? "",
      name: item.ownerName ?? "未分配",
      role: "BIDDER",
    },
    nextDueAt: item.nextDueAt,
    description: text(item.parsed?.classificationReason, "—"),
    requirements: (item.requirements ?? []).map(requirementView),
    parsedFields: toFieldRecord(item.parsed?.fields),
    files: toFiles(item.files),
  };
}

function toPlainObject(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

export function toLogItem(item: ApiLogItem): OperationLogItem {
  return {
    id: item.id,
    createdAt: item.createdAt,
    userName: item.userName ?? "系统",
    action: item.action,
    actionLabel: ACTION_LABELS[item.action] ?? item.action,
    bizType: item.bizType,
    bizId: item.bizId ?? "",
    summary: item.summary ?? "—",
    beforeJson: toPlainObject(item.before),
    afterJson: toPlainObject(item.after),
  };
}
