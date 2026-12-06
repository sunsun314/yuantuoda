import type { Page } from "@playwright/test";

export interface ExtractedItem {
  lineNo: number;
  name: string;
  spec: string;
  unit: string;
  qty: number;
  remark?: string;
}

interface RawTable {
  rows: string[][];
}

/**
 * 从询价详情页提取「标的明细」表。
 * 兼容列顺序变化：按表头名称定位列。
 */
export async function extractLineItems(page: Page): Promise<ExtractedItem[]> {
  const tables: RawTable[] = await page.locator("table").evaluateAll((elements) =>
    elements.map((table) => ({
      rows: Array.from(table.querySelectorAll("tr")).map((row) =>
        Array.from(row.querySelectorAll("th,td")).map((cell) =>
          (cell.textContent ?? "").trim(),
        ),
      ),
    })),
  );

  for (const table of tables) {
    if (table.rows.length < 2) continue;
    const header = table.rows[0].map((cell) => cell.replace(/\s+/g, ""));
    if (!header.includes("标的名称") && !header.includes("标的编号")) continue;

    const indexOf = (...names: string[]): number => {
      for (const name of names) {
        const index = header.indexOf(name);
        if (index >= 0) return index;
      }
      return -1;
    };

    const nameIndex = indexOf("标的名称", "物资名称", "名称");
    const specIndex = indexOf("规格型号", "规格");
    const unitIndex = indexOf("计量单位", "单位");
    const qtyIndex = indexOf("数量");
    const noIndex = indexOf("序号");
    const stdIndex = indexOf("技术标准及要求", "技术标准");
    const leadIndex = indexOf("交货期");
    const addressIndex = indexOf("送货地址", "交货地点");

    if (nameIndex < 0) continue;

    const items: ExtractedItem[] = [];
    for (const [rowIndex, row] of table.rows.slice(1).entries()) {
      const name = (row[nameIndex] ?? "").trim();
      if (!name || name === "暂无数据") continue;

      const spec = specIndex >= 0 ? (row[specIndex] ?? "").trim() : "";
      const unit = (unitIndex >= 0 ? row[unitIndex] : "") || "批";
      const qty = Number((qtyIndex >= 0 ? row[qtyIndex] : "").replace(/,/g, ""));
      const remarkParts = [
        stdIndex >= 0 ? row[stdIndex] : "",
        leadIndex >= 0 && row[leadIndex] ? `交货期：${row[leadIndex]}` : "",
        addressIndex >= 0 && row[addressIndex] ? `送货地址：${row[addressIndex]}` : "",
      ].filter(Boolean);

      items.push({
        lineNo:
          Number((noIndex >= 0 ? row[noIndex] : "").replace(/\D/g, "")) ||
          rowIndex + 1,
        name,
        spec,
        unit,
        qty: Number.isFinite(qty) ? qty : 0,
        ...(remarkParts.length > 0 ? { remark: remarkParts.join("；") } : {}),
      });

      if (items.length >= 100) break;
    }

    if (items.length > 0) return items;
  }

  return [];
}

export function formatQty(value: number): string {
  return Number.isInteger(value) ? String(value) : String(value);
}
