/**
 * 供应商推荐第一阶段：货品来源选择。
 *
 * 输入：
 * - 商机需求行中的商品名称；
 * - 项目所在地（优先取 AI 解析出的 projectLocation）；
 * - 「供应商选择依据」表中的类型 / 市场 / 所在地 / 主营产品。
 *
 * 注意：本模块是固定规则，不读取 Skill、不调用 AI，也不加载任何规则文档。
 * 第二阶段（供应商推荐）才使用 SUPPLIER_MATCH Skill。
 *
 * 规则（当前 Demo 口径）：
 * 1. 先在依据表中找主营产品覆盖该商品的记录；
 * 2. 类型为「集散地 / 市场 / 批发」且所在地与项目所在地匹配时，优先集散地；
 * 3. 附近没有集散地时，选择「产地 / 生产 / 厂家 / 工厂」；
 * 4. 都没有时，返回未配置来源，交给第二阶段按品类/地区兜底。
 */
import type { SupplierSelectionBasis } from "@prisma/client";

export type SourcingKind = "DISTRIBUTION" | "ORIGIN" | "UNKNOWN";

export interface SupplierSourcingItem {
  /** 对应需求行商品名称 */
  product: string;
  kind: SourcingKind;
  /** 类型原文，例如集散地、产地 */
  typeLabel: string;
  /** 市场名称 */
  market: string | null;
  /** 所在地 */
  location: string | null;
  /** 主营产品 */
  mainProducts: string | null;
  /** 选择理由 */
  reason: string;
  /** 0~1 */
  confidence: number;
}

export interface BuildSourcingPlanInput {
  requirements: Array<{ name: string }>;
  fallbackProduct?: string | null;
  projectLocation?: string | null;
  basisRows: Array<
    Pick<
      SupplierSelectionBasis,
      "type" | "market" | "location" | "mainProducts"
    >
  >;
}

function normalize(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\u3000]+/g, "")
    .replace(/[（）()【】\[\]「」『』《》〈〉<>:：,，.。;；、\-—_/\\|·•]/g, "");
}

function productTokens(value: string | null | undefined): string[] {
  return (value ?? "")
    .split(/[、,，;；/|\n]+/)
    .map((item) => normalize(item))
    .filter(Boolean);
}

function productMatches(product: string, mainProducts: string | null): boolean {
  const target = normalize(product);
  if (!target) return false;
  const normalizedMain = normalize(mainProducts);
  if (!normalizedMain) return false;
  if (normalizedMain.includes(target) || target.includes(normalizedMain)) {
    return true;
  }
  return productTokens(mainProducts).some(
    (token) =>
      token.includes(target) ||
      target.includes(token) ||
      (token.length >= 2 && target.includes(token.slice(0, 2))),
  );
}

function locationScore(
  projectLocation: string | null | undefined,
  location: string | null | undefined,
): number {
  const project = normalize(projectLocation);
  const target = normalize(location);
  if (!project || !target) return 0;
  if (project.includes(target) || target.includes(project)) return 3;

  // 退一步：去掉“省/市/区/县”后，再看是否互相包含。
  const strip = (value: string) =>
    value.replace(/省|市|区|县|自治区|自治州|地区|盟|旗/g, "");
  const projectShort = strip(project);
  const targetShort = strip(target);
  if (
    projectShort &&
    targetShort &&
    (projectShort.includes(targetShort) || targetShort.includes(projectShort))
  ) {
    return 2;
  }
  return 0;
}

function classify(row: Pick<SupplierSelectionBasis, "type" | "market">): {
  kind: SourcingKind;
  typeLabel: string;
} {
  const raw = `${row.type ?? ""} ${row.market ?? ""}`;
  if (/集散|批发|交易市场|市场/.test(raw)) {
    return { kind: "DISTRIBUTION", typeLabel: row.type?.trim() || "集散地" };
  }
  if (/产地|生产|厂家|工厂|制造/.test(raw)) {
    return { kind: "ORIGIN", typeLabel: row.type?.trim() || "产地" };
  }
  return { kind: "UNKNOWN", typeLabel: row.type?.trim() || "来源" };
}

function uniqueProducts(input: BuildSourcingPlanInput): string[] {
  const names = input.requirements
    .map((item) => item.name?.trim())
    .filter((item): item is string => Boolean(item));
  if (names.length === 0 && input.fallbackProduct?.trim()) {
    names.push(input.fallbackProduct.trim());
  }
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = normalize(name);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function buildSupplierSourcingPlan(
  input: BuildSourcingPlanInput,
): SupplierSourcingItem[] {
  const products = uniqueProducts(input);
  if (products.length === 0) return [];

  return products.map((product) => {
    const matching = input.basisRows.filter((row) =>
      productMatches(product, row.mainProducts),
    );

    if (matching.length === 0) {
      return {
        product,
        kind: "UNKNOWN" as const,
        typeLabel: "未配置",
        market: null,
        location: null,
        mainProducts: null,
        reason: "供应商选择依据中没有覆盖该商品的来源记录，第二阶段按品类/地区兜底",
        confidence: 0.2,
      };
    }

    const withKind = matching.map((row) => ({
      row,
      ...classify(row),
      near: locationScore(input.projectLocation, row.location),
    }));

    const distributions = withKind
      .filter((item) => item.kind === "DISTRIBUTION")
      .sort((a, b) => b.near - a.near);
    const origins = withKind
      .filter((item) => item.kind === "ORIGIN")
      .sort((a, b) => b.near - a.near);

    const nearDistribution = distributions.find((item) => item.near > 0);
    const chosen = nearDistribution ?? origins[0] ?? distributions[0] ?? withKind[0];

    if (!chosen) {
      return {
        product,
        kind: "UNKNOWN" as const,
        typeLabel: "未配置",
        market: null,
        location: null,
        mainProducts: null,
        reason: "未找到可用来源记录",
        confidence: 0.2,
      };
    }

    let reason: string;
    let confidence: number;
    if (chosen.kind === "DISTRIBUTION" && chosen.near > 0) {
      reason = `附近存在集散地：${chosen.row.location ?? chosen.row.market ?? "未知地点"}，优先走集散地`;
      confidence = 0.9;
    } else if (chosen.kind === "ORIGIN") {
      reason = `附近没有可用集散地，优先走产地：${chosen.row.location ?? "未知地点"}`;
      confidence = chosen.near > 0 ? 0.85 : 0.7;
    } else if (chosen.kind === "DISTRIBUTION") {
      reason = `未识别到附近项目地，暂选集散地：${chosen.row.location ?? "未知地点"}`;
      confidence = 0.55;
    } else {
      reason = `依据表来源类型不明确，暂按记录选择：${chosen.row.location ?? "未知地点"}`;
      confidence = 0.4;
    }

    return {
      product,
      kind: chosen.kind,
      typeLabel: chosen.typeLabel,
      market: chosen.row.market || null,
      location: chosen.row.location || null,
      mainProducts: chosen.row.mainProducts || null,
      reason,
      confidence,
    };
  });
}

/** 供应商地区是否命中来源所在地。 */
export function supplierMatchesSourcingLocation(
  supplier: {
    province?: string | null;
    city?: string | null;
    regions?: string | null;
  },
  location: string | null,
): boolean {
  const target = normalize(location);
  if (!target) return true;
  const province = normalize(supplier.province);
  const city = normalize(supplier.city);
  if (
    (province && (province.includes(target) || target.includes(province))) ||
    (city && (city.includes(target) || target.includes(city)))
  ) {
    return true;
  }
  // regions 是 JSON 字符串，做一次保守的文本包含判断。
  const regions = normalize(supplier.regions);
  return Boolean(regions && (regions.includes(target) || target.includes(regions)));
}

/** 供应商主营/品类文本是否覆盖商品。 */
export function supplierMatchesSourcingProduct(
  supplier: {
    primaryCategory?: string | null;
    mainProducts?: string | null;
    supplyCategorySummary?: string | null;
  },
  product: string,
): boolean {
  const target = normalize(product);
  if (!target) return true;
  const text = normalize(
    [supplier.primaryCategory, supplier.mainProducts, supplier.supplyCategorySummary]
      .filter(Boolean)
      .join(" "),
  );
  if (!text) return false;
  if (text.includes(target) || target.includes(text)) return true;
  return productTokens(
    [supplier.primaryCategory, supplier.mainProducts, supplier.supplyCategorySummary]
      .filter(Boolean)
      .join("、"),
  ).some(
    (token) =>
      token.includes(target) ||
      target.includes(token) ||
      (token.length >= 2 && target.includes(token.slice(0, 2))),
  );
}
