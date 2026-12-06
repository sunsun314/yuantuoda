/**
 * DEMO_MOCK: 报价比价数据（只读契约字段，形状见 components/quote-types.ts）。
 *
 * 数值与 scripts/seed.ts 的 QUOTES 完全一致（DEMO-001 / QUOTE-001~003），
 * 便于后端 `listQuotes` 就绪前后页面表现一致。选择结果由 localStorage 记忆，
 * 用于演示「刷新后已选定状态保留」。
 */

import type { QuoteSummary } from "@/components/quote-types";

const DAY = 86_400_000;

function validUntil(): string {
  return new Date(Date.now() + 30 * DAY).toISOString();
}

function laborItems(priceScale: number): QuoteSummary["items"] {
  const rows = [
    { name: "防护手套", spec: "12 双/包，棉线浸胶", qty: 200, unitPrice: 18.5 },
    { name: "安全帽", spec: "ABS 材质，带反光条", qty: 300, unitPrice: 32 },
    { name: "工作服", spec: "涤棉混纺，长袖", qty: 400, unitPrice: 128 },
    { name: "防护鞋", spec: "防砸防刺穿，牛皮面", qty: 300, unitPrice: 95 },
    { name: "防尘口罩", spec: "KN95，50 只/盒", qty: 500, unitPrice: 10 },
  ];
  return rows.map((row) => ({
    ...row,
    unitPrice: Math.round(row.unitPrice * priceScale * 100) / 100,
    amount: Math.round(row.unitPrice * priceScale * row.qty * 100) / 100,
  }));
}

function laborQuotes(): QuoteSummary[] {
  return [
    {
      id: "1",
      quoteNo: "QUOTE-001",
      supplierId: "1",
      supplierName: "华东劳保用品有限公司",
      finalCost: 118000,
      goodsCost: 98000,
      freightCost: 4000,
      taxCost: 16000,
      otherCost: 0,
      leadDays: 7,
      validUntil: validUntil(),
      status: "NORMALIZED",
      isSelected: false,
      items: laborItems(1),
    },
    {
      id: "2",
      quoteNo: "QUOTE-002",
      supplierId: "2",
      supplierName: "恒安物资有限公司",
      finalCost: 121500,
      goodsCost: 101000,
      freightCost: 3500,
      taxCost: 17000,
      otherCost: 0,
      leadDays: 5,
      validUntil: validUntil(),
      status: "NORMALIZED",
      isSelected: false,
      items: laborItems(1.03),
    },
    {
      id: "3",
      quoteNo: "QUOTE-003",
      supplierId: "3",
      supplierName: "南方供应链管理有限公司",
      finalCost: 115000,
      goodsCost: 95500,
      freightCost: 4500,
      taxCost: 15000,
      otherCost: 0,
      leadDays: 15,
      validUntil: validUntil(),
      status: "NORMALIZED",
      isSelected: false,
      items: laborItems(0.975),
    },
  ];
}

/** 按商机取报价（DEMO_MOCK 规则）：仅 DEMO-001（id=1）有种子报价，其余为空态 */
export function mockQuoteRows(opportunityId: string): QuoteSummary[] {
  return opportunityId === "1" ? laborQuotes() : [];
}
