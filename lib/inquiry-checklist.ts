/**
 * 询价沟通清单：结果归一化与规则兜底。
 *
 * 提示词见 lib/ai/prompts/inquiry-checklist/。
 * 新格式：按商品/大类分组，每组包含多条需要和供应商确认的点。
 */
import { parseJson } from "./json";
import type { InquiryChecklistContext } from "./ai/prompts/inquiry-checklist";
import type {
  InquiryChecklist,
  InquiryChecklistGroup,
  InquiryChecklistItem,
  RequirementLine,
} from "./types";

export type { InquiryChecklistContext };

const MAX_GROUPS = 10;
const MAX_POINTS_PER_GROUP = 12;

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function nullText(value: unknown): string | null {
  const valueText = text(value);
  return valueText || null;
}

function normalizePoints(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => text(item))
    .filter(Boolean)
    .slice(0, MAX_POINTS_PER_GROUP);
}

/** 把大模型返回的 JSON 归一化为分组清单；没有有效分组时返回 null。 */
export function normalizeAiChecklist(
  value: unknown,
  opportunityId: string,
  model: string,
  generatedAt = new Date().toISOString(),
): InquiryChecklist | null {
  if (!value || typeof value !== "object") return null;
  const root = value as Record<string, unknown>;
  const rawGroups = Array.isArray(root.groups) ? root.groups : [];
  const groups: InquiryChecklistGroup[] = [];

  for (const raw of rawGroups) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const title = text(row.title);
    const points = normalizePoints(row.points);
    if (!title || points.length === 0) continue;
    groups.push({
      id: `group-${groups.length + 1}`,
      title,
      points,
    });
    if (groups.length >= MAX_GROUPS) break;
  }

  if (groups.length === 0) return null;

  return {
    opportunityId,
    summary: nullText(root.summary),
    groups,
    items: [],
    source: "AI",
    model,
    generatedAt,
  };
}

interface ProductGroup {
  title: string;
  rows: RequirementLine[];
}

/** 按商品名称聚合需求行；同一商品不同规格归到同一组。 */
function groupRequirements(requirements: RequirementLine[]): ProductGroup[] {
  const map = new Map<string, ProductGroup>();
  for (const row of requirements) {
    const name = text(row.name);
    if (!name) continue;
    const key = name.toLowerCase();
    const existing = map.get(key);
    if (existing) {
      existing.rows.push(row);
    } else {
      map.set(key, { title: name, rows: [row] });
    }
  }
  return [...map.values()].slice(0, 6);
}

function pointsForGroup(
  group: ProductGroup,
  ctx: InquiryChecklistContext,
): string[] {
  const rows = group.rows;
  const names = group.title;
  const specs = rows.map((row) => text(row.spec)).filter(Boolean);
  const units = Array.from(new Set(rows.map((row) => text(row.unit)).filter(Boolean)));
  const qtyTotal = rows.reduce((sum, row) => sum + (row.qty || 0), 0);
  const specText = specs.length
    ? `已列规格：${specs.slice(0, 5).join("；")}`
    : "招标文件未写明具体规格";
  const qtyText =
    qtyTotal > 0
      ? `${qtyTotal}${units[0] ?? ""}`
      : ctx.fields.quantity && ctx.fields.unit
        ? `${ctx.fields.quantity}${ctx.fields.unit}`
        : "数量待确认";
  const delivery = text(ctx.fields.delivery) || "按招标文件要求";
  const acceptance = text(ctx.fields.acceptance) || "按招标文件及国家标准";
  const payment = text(ctx.fields.payment) || "按招标文件约定";

  const points = [
    `请确认「${names}」的具体型号、材质/成分和执行标准。${specText}；如规格有替代或升级方案，请逐项说明差异。`,
    `请确认可供数量、计量单位、最小起订量和包装规格。本组需求约为 ${qtyText}，如同一商品包含多个规格，请按规格分别报价。`,
    "请按含税含运口径报价，并说明税率、发票类型、运费承担方式、报价有效期，以及原材料波动时是否调价。",
    `请确认交货周期、能否分批送货、送货地址和卸货要求。招标文件交付要求：${delivery}。`,
    `请确认验收标准、抽检比例、检测报告由谁提供及费用承担方式。招标文件验收要求：${acceptance}。`,
    `请确认质保期限、售后响应时间和备件供应周期；出现不合格品时的补发、换货、退货及运费责任。付款口径：${payment}。`,
  ];

  if (/劳保|防护|安全|手套|安全帽|工作服|口罩|鞋/.test(`${names}${ctx.categoryName ?? ""}`)) {
    points.push(
      "劳保/防护类产品请提供生产许可证、LA 标志（如适用）、第三方检测报告和合格证，并确认报告在投标及交付时均有效。",
    );
  }
  if (/电气|电缆|低压|开关|配电/.test(`${names}${ctx.categoryName ?? ""}`)) {
    points.push(
      "电气类产品请提供 CCC 等强制认证证书、检测报告，并说明质保期限和故障响应方式。",
    );
  }

  return points;
}

/** 大模型不可用时的规则兜底：按商品聚合，生成分组确认点。 */
export function buildFallbackChecklist(
  ctx: InquiryChecklistContext,
  opportunityId: string,
  generatedAt = new Date().toISOString(),
): InquiryChecklist {
  const requirements = ctx.requirements.filter((row) => text(row.name));
  let groups: InquiryChecklistGroup[];

  if (requirements.length > 0) {
    const productGroups = groupRequirements(requirements);
    groups = productGroups.map((group, index) => ({
      id: `rule-group-${index + 1}`,
      title: group.title,
      points: pointsForGroup(group, ctx),
    }));
  } else {
    const fallbackTitle = text(ctx.fields.product) || ctx.title;
    groups = [
      {
        id: "rule-group-1",
        title: fallbackTitle,
        points: pointsForGroup(
          {
            title: fallbackTitle,
            rows: [
              {
                lineNo: 1,
                name: fallbackTitle,
                spec: text(ctx.fields.specification),
                unit: text(ctx.fields.unit),
                qty: ctx.fields.quantity ?? 0,
              },
            ],
          },
          ctx,
        ),
      },
    ];
  }

  const pointCount = groups.reduce((sum, group) => sum + group.points.length, 0);
  const categoryText = ctx.categoryName ?? text(ctx.fields.product) ?? "本项目";

  return {
    opportunityId,
    summary: `已按${categoryText}梳理 ${groups.length} 组商品、共 ${pointCount} 条询价确认点，重点确认规格、数量口径与含税含运价格。`,
    groups,
    items: [],
    source: "RULE",
    model: null,
    generatedAt,
  };
}

/** 读取 opportunity.inquiryChecklistJson；兼容旧版 items 格式。 */
export function readInquiryChecklist(
  raw: string | null | undefined,
  opportunityId: string,
): InquiryChecklist | null {
  const value = parseJson<Partial<InquiryChecklist> | null>(raw, null);
  if (!value || typeof value !== "object") return null;

  const groups: InquiryChecklistGroup[] = [];
  if (Array.isArray(value.groups)) {
    for (const group of value.groups) {
      if (!group || typeof group !== "object") continue;
      const title = typeof group.title === "string" ? group.title.trim() : "";
      const points = Array.isArray(group.points)
        ? group.points
            .map((point) => (typeof point === "string" ? point.trim() : ""))
            .filter(Boolean)
            .slice(0, MAX_POINTS_PER_GROUP)
        : [];
      if (!title || points.length === 0) continue;
      groups.push({
        id:
          typeof group.id === "string" && group.id
            ? group.id
            : `group-${groups.length + 1}`,
        title,
        points,
      });
      if (groups.length >= MAX_GROUPS) break;
    }
  }

  const items = Array.isArray(value.items)
    ? value.items.filter(
        (item): item is InquiryChecklistItem =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof item.title === "string" &&
          typeof item.question === "string",
      )
    : [];

  if (groups.length === 0 && items.length === 0) return null;

  return {
    opportunityId,
    summary: typeof value.summary === "string" ? value.summary : null,
    groups,
    items: items.slice(0, 8),
    source: value.source === "AI" ? "AI" : "RULE",
    model: typeof value.model === "string" ? value.model : null,
    generatedAt:
      typeof value.generatedAt === "string"
        ? value.generatedAt
        : new Date().toISOString(),
  };
}
