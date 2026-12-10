/**
 * 招标文件格式解析结果：类型定义、归一化与读取。
 */
import { parseJson } from "./json";

export type BidDocumentContentType =
  | "FORM"
  | "TABLE"
  | "TEXT"
  | "ATTACHMENT"
  | "OTHER";

export interface BidDocumentTable {
  title: string;
  columns: string[];
  /** 表格前紧邻的固定模板文字 */
  headerText: string | null;
  /** 表格后紧邻的备注/说明 */
  footerText: string | null;
  notes: string | null;
}

export interface BidDocumentChapter {
  title: string;
  purpose: string | null;
  contentType: BidDocumentContentType;
  required: boolean;
  /** 是否属于投标人需要编制的报价文件内容 */
  partOfBid: boolean;
  /** 章节表格之外的固定模板文字 */
  templateText: string | null;
  tables: BidDocumentTable[];
  requiredAttachments: string[];
}

export interface BidDocumentSpec {
  opportunityId: string;
  documentTitle: string | null;
  sourceFile: string | null;
  chapters: BidDocumentChapter[];
  quoteTable: BidDocumentTable | null;
  requiredAttachments: string[];
  submissionRequirements: string[];
  source: "AI";
  model: string;
  promptVersion: string;
  generatedAt: string;
}

const MAX_CHAPTERS = 60;
const MAX_TABLES = 20;
const MAX_COLUMNS = 60;
const MAX_ITEMS = 60;

const CONTENT_TYPES: BidDocumentContentType[] = [
  "FORM",
  "TABLE",
  "TEXT",
  "ATTACHMENT",
  "OTHER",
];

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function nullText(value: unknown): string | null {
  if (Array.isArray(value)) {
    const joined = value.map((item) => text(item)).filter(Boolean).join("；");
    return joined || null;
  }
  const valueText = text(value);
  return valueText || null;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value
        .map((item) => text(item))
        .filter(Boolean)
        .slice(0, MAX_ITEMS),
    ),
  );
}

function normalizeTable(value: unknown): BidDocumentTable | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const title = text(row.title);
  const columns = stringList(row.columns).slice(0, MAX_COLUMNS);
  if (!title && columns.length === 0) return null;
  return {
    title: title || "未命名表格",
    columns,
    headerText: nullText(row.headerText),
    footerText: nullText(row.footerText),
    notes: nullText(row.notes),
  };
}

function inferPartOfBid(
  title: string,
  templateText: string | null,
  tables: BidDocumentTable[],
): boolean {
  // 旧版解析结果没有 partOfBid 字段：公告、一览表等只用于了解项目，不写入报价文件。
  if (/公告/.test(title)) return false;
  if (/(一览表|采购清单)$/.test(title.replace(/\s+/g, "")) && !templateText) {
    return tables.length === 0;
  }
  return true;
}

function normalizeChapter(value: unknown): BidDocumentChapter | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const title = text(row.title);
  if (!title) return null;
  const contentType = CONTENT_TYPES.includes(
    text(row.contentType) as BidDocumentContentType,
  )
    ? (text(row.contentType) as BidDocumentContentType)
    : "OTHER";
  const tables = Array.isArray(row.tables)
    ? row.tables
        .map(normalizeTable)
        .filter((item): item is BidDocumentTable => Boolean(item))
        .slice(0, MAX_TABLES)
    : [];
  const templateText = nullText(row.templateText);
  const partOfBid =
    typeof row.partOfBid === "boolean"
      ? row.partOfBid
      : inferPartOfBid(title, templateText, tables);
  return {
    title,
    purpose: nullText(row.purpose),
    contentType,
    required: row.required !== false,
    partOfBid,
    templateText,
    tables,
    requiredAttachments: stringList(row.requiredAttachments),
  };
}

function findQuoteTable(
  chapters: BidDocumentChapter[],
  explicit: BidDocumentTable | null,
): BidDocumentTable | null {
  if (explicit) return explicit;
  for (const chapter of chapters) {
    for (const table of chapter.tables) {
      if (/报价|单价|价格/.test(`${chapter.title} ${table.title}`)) {
        return table;
      }
    }
  }
  return null;
}

/** 把模型输出归一化为页面结构；没有章节且没有报价表时返回 null。 */
export function normalizeBidDocumentSpec(
  value: unknown,
  opportunityId: string,
  options: {
    sourceFile?: string | null;
    model: string;
    promptVersion: string;
    generatedAt?: string;
  },
): BidDocumentSpec | null {
  if (!value || typeof value !== "object") return null;
  const root = value as Record<string, unknown>;
  const chapters = Array.isArray(root.chapters)
    ? root.chapters
        .map(normalizeChapter)
        .filter((item): item is BidDocumentChapter => Boolean(item))
        .slice(0, MAX_CHAPTERS)
    : [];
  const explicitQuoteTable = normalizeTable(root.quoteTable);
  const quoteTable = findQuoteTable(chapters, explicitQuoteTable);

  if (chapters.length === 0 && !quoteTable) return null;

  return {
    opportunityId,
    documentTitle: nullText(root.documentTitle),
    sourceFile: options.sourceFile ?? null,
    chapters,
    quoteTable,
    requiredAttachments: stringList(root.requiredAttachments),
    submissionRequirements: stringList(root.submissionRequirements),
    source: "AI",
    model: options.model,
    promptVersion: options.promptVersion,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
  };
}

/** 读取 opportunity.bidDocumentSpecJson。 */
export function readBidDocumentSpec(
  raw: string | null | undefined,
  opportunityId: string,
): BidDocumentSpec | null {
  const value = parseJson<Partial<BidDocumentSpec> | null>(raw, null);
  if (!value || typeof value !== "object" || !Array.isArray(value.chapters)) {
    return null;
  }
  return {
    opportunityId,
    documentTitle: typeof value.documentTitle === "string" ? value.documentTitle : null,
    sourceFile: typeof value.sourceFile === "string" ? value.sourceFile : null,
    chapters: (value.chapters as Partial<BidDocumentChapter>[]).map((chapter) => ({
      title: chapter.title ?? "",
      purpose: chapter.purpose ?? null,
      contentType: CONTENT_TYPES.includes(chapter.contentType as BidDocumentContentType)
        ? (chapter.contentType as BidDocumentContentType)
        : "OTHER",
      required: chapter.required !== false,
      partOfBid:
        typeof chapter.partOfBid === "boolean"
          ? chapter.partOfBid
          : inferPartOfBid(
              chapter.title ?? "",
              chapter.templateText ?? null,
              chapter.tables ?? [],
            ),
      templateText: chapter.templateText ?? null,
      tables: chapter.tables ?? [],
      requiredAttachments: chapter.requiredAttachments ?? [],
    })),
    quoteTable: value.quoteTable ?? null,
    requiredAttachments: Array.isArray(value.requiredAttachments)
      ? value.requiredAttachments
      : [],
    submissionRequirements: Array.isArray(value.submissionRequirements)
      ? value.submissionRequirements
      : [],
    source: "AI",
    model: typeof value.model === "string" ? value.model : "",
    promptVersion: typeof value.promptVersion === "string" ? value.promptVersion : "",
    generatedAt:
      typeof value.generatedAt === "string"
        ? value.generatedAt
        : new Date().toISOString(),
  };
}
