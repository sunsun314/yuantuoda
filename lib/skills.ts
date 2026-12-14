/**
 * 技能管理：Skill 类型配置与页面 DTO。
 * 纯前端/服务端共用，不依赖 Node 文件系统。
 */

export const SKILL_TYPES = [
  {
    type: "NOTICE_CLASSIFY",
    slug: "notice-classify",
    label: "招标内容识别划分Skill管理",
    shortLabel: "招标识别",
    description:
      "解析招标文件，识别项目信息、采购内容与标的明细，并划分简单 / 复杂 / 未知；同时为 AI 筛选提供业务规则。",
    defaultDescription:
      "系统内置规则与提示词：识别招标内容，输出分类、字段、缺失项与标的明细；AI 筛选取当前启用版本的规则。",
    defaultVersion: "1.0.0",
  },
  {
    type: "NOTICE_SCREENING",
    slug: "notice-screening",
    label: "标讯筛选规则Skill管理",
    shortLabel: "标讯筛选",
    description:
      "按业务规则判断标讯是否通过 AI 筛选（通过 / 不通过），与招标识别分类分开维护。",
    defaultDescription:
      "系统内置规则：默认按分类、置信度与截止时间判断；可上传业务规则覆盖。",
    defaultVersion: "1.0.0",
  },
  {
    type: "MATERIAL_GROUP",
    slug: "material-group",
    label: "物料明细分组Skill管理",
    shortLabel: "物料分组",
    description:
      "立项前对附件物料明细做 AI 预分组：按品类/用途拆组，便于后续按组询价；可上传公司自定义分组规则。",
    defaultDescription:
      "系统内置提示词：按名称/规格体现的品类拆组；简单清单可整表一组，复杂清单拆多组，失败时回落规则聚类。",
    defaultVersion: "1.0.0",
  },
  {
    type: "SUPPLIER_MATCH",
    slug: "supplier-match",
    label: "供应商匹配选择Skill管理",
    shortLabel: "供应商匹配",
    description:
      "按品类、地区、资质、评分与历史合作筛选候选供应商，并标记缺失能力与资质风险。",
    defaultDescription:
      "系统内置规则：品类 + 地区 + 资质 + 评分 + 历史合作加权，黑名单不进入候选。",
    defaultVersion: "1.0.0",
  },
  {
    type: "INQUIRY_CHECKLIST",
    slug: "inquiry-checklist",
    label: "询价沟通清单生成Skill管理",
    shortLabel: "询价清单",
    description:
      "根据标讯解析结果和采购清单，生成询价前需要确认的细节与可直接复制的话术。",
    defaultDescription:
      "系统内置提示词：从规格、数量、交期、验收、税费、包装、质保和资质维度生成沟通清单。",
    defaultVersion: "1.0.0",
  },
  {
    type: "QUOTE_ADVICE",
    slug: "quote-advice",
    label: "报价推荐Skill管理",
    shortLabel: "报价推荐",
    description:
      "对有效报价做综合比较，给出推荐报价、核心取舍和需要确认的风险。",
    defaultDescription:
      "系统内置提示词：规则评分先排序，再结合价格、交期、评分、资质与报价有效期给出建议。",
    defaultVersion: "1.0.0",
  },
  {
    type: "MARGIN_ADVICE",
    slug: "margin-advice",
    label: "目标毛利率推荐Skill管理",
    shortLabel: "毛利率推荐",
    description:
      "按招标方、付款周期、商品类型、地点和已选供应商，结合毛利率规则推荐目标毛利率并说明理由。",
    defaultDescription:
      "系统内置规则：暂无细分业务条款时目标毛利率取 12%，并依据本次招标信息说明；上传规则后优先执行规则。",
    defaultVersion: "1.0.0",
    defaultRules:
      "目标毛利率推荐规则（当前为默认规则，尚无细分业务条款）：\n1. 基准目标毛利率为 12%。\n2. 必须结合本次招标的招标方、付款周期、商品类型、项目地点和已选供应商写出推荐理由。\n3. 上述信息有缺失时仍取 12%，并在理由中标明缺失项，不得编造付款周期、地点、商品或供应商。\n4. 在未配置更细的账期、品类、地区或客户加成规则前，不要因为主观判断偏离 12%。\n5. 若后续启用的规则给出明确比例、区间或加减点，以该规则为准，结果仍须落在 0%–90%。",
  },
  {
    type: "DOCUMENT_GENERATE",
    slug: "document-generate",
    label: "报价文件生成Skill管理",
    shortLabel: "文件生成",
    description: "管理报价文件的生成规则、版本和启用状态。",
    defaultDescription:
      "系统内置规则：优先按招标文件解析出的章节、表格和固定模板文字生成报价文件，再填充公司、报价和资质数据。",
    defaultVersion: "1.0.0",
  },
] as const;

export type SkillType = (typeof SKILL_TYPES)[number]["type"];
export type SkillTypeMeta = (typeof SKILL_TYPES)[number];

export const SKILL_TYPE_CODES = SKILL_TYPES.map((item) => item.type) as SkillType[];
export const DEFAULT_SKILL_PACKAGE_KEY_PREFIX = "builtin:";

export function isSkillType(value: unknown): value is SkillType {
  return (
    typeof value === "string" &&
    SKILL_TYPE_CODES.includes(value as SkillType)
  );
}

export function skillTypeMeta(type: SkillType): SkillTypeMeta {
  const meta = SKILL_TYPES.find((item) => item.type === type);
  if (!meta) throw new Error(`未知 Skill 类型：${type}`);
  return meta;
}

export function skillTypeBySlug(slug: string): SkillTypeMeta | null {
  return SKILL_TYPES.find((item) => item.slug === slug) ?? null;
}

export interface SkillPackageSummary {
  id: string;
  type: SkillType;
  /** 所属功能名称（用于展示与审计） */
  typeLabel: string;
  name: string;
  version: string;
  description: string | null;
  fileName: string;
  fileUrl: string | null;
  fileSize: number | null;
  isBuiltin: boolean;
  isActive: boolean;
  uploadedByName: string | null;
  createdAt: string;
  activatedAt: string | null;
  /** ZIP 内解析到的文件数 */
  entryCount: number;
  /** AI 解析出的业务规则 */
  rulesText: string | null;
  rulesModel: string | null;
  rulesParsedAt: string | null;
  rulesError: string | null;
}

export interface SkillPackageList {
  type: SkillType;
  label: string;
  shortLabel: string;
  description: string;
  defaultDescription: string;
  active: SkillPackageSummary | null;
  items: SkillPackageSummary[];
}

export interface SkillOverviewItem {
  type: SkillType;
  slug: string;
  label: string;
  shortLabel: string;
  description: string;
  activeName: string | null;
  activeVersion: string | null;
  packageCount: number;
}
