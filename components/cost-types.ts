/**
 * DEMO_MIRROR: 前端本地镜像类型，逐字对齐 `docs/demo-contracts.md` 第 4 节
 * 「成本与文件 DTO」与第 5 节对应 Action 签名。
 *
 * 为什么单独放一份：
 * - 后端 lib/actions/cost.ts、document.ts 与本轮前端并行开发，直接 import lib/types
 *   会在后端类型尚未落地时阻塞编译；
 * - 这里只做「形状镜像」，不引用 lib/ 下任何模块，后端就绪后本文件可整体删除，
 *   改为 import type { CostSheet, ComplianceItem } from "@/lib/types"。
 */

/** 与契约一致的统一返回结构 */
export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string };

/** opportunity.files / bidFiles / 报价文件元素 */
export type DemoFileType = "TENDER" | "QUOTE" | "TEMPLATE" | "OTHER";

export interface DemoFile {
  name: string;
  type: DemoFileType;
  path: string;
  size: number;
  /** 演示扩展：生成时间，后端返回时展示，缺失显示「—」 */
  generatedAt?: string | null;
}

/** getCost / saveCost 返回 */
export interface CostSheet {
  opportunityId: string;
  supplierId: string | null;
  supplierName: string | null;
  quoteId: string | null;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  /** 货值 + 运费 + 税费 + 其他 */
  landedCost: number;
  /** 0-1 */
  targetMargin: number;
  /** landed / (1 - margin)，保留 2 位 */
  suggestedPrice: number;
  signedAt: string | null;
  signedBy: string | null;
  /** 是否已落库 */
  persisted?: boolean;
  /** 待审批的核价单 */
  pendingApprovalId?: string | null;
}

/** 成本卡入参（saveCost） */
export interface SaveCostInput {
  opportunityId: string;
  goodsCost: number;
  freightCost: number;
  taxCost: number;
  otherCost: number;
  /** 0-1 */
  targetMargin: number;
}

/** signCost 返回 */
export interface SignCostResult {
  stage: string;
  signedAt: string | null;
}

/** runCompliance 元素 */
export interface ComplianceItem {
  key: string;
  label: string;
  pass: boolean;
  hint?: string;
}

/** runCompliance 返回 */
export interface ComplianceResult {
  items: ComplianceItem[];
  passed: boolean;
}

/** generateDocument 返回 */
export interface GenerateDocumentResult {
  fileUrl: string;
  fileName: string;
  generatedAt: string;
}

/** getDocuments 返回 */
export interface DocumentsState {
  files: DemoFile[];
  compliance: ComplianceItem[];
  passed: boolean;
  documentCompanyId: string | null;
}

/** 演示文件大小展示：B / KB / MB */
export function formatFileSize(bytes: number | null | undefined): string {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "—";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}
