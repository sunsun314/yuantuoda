/** 报价表列角色识别：不绑定具体标书的列名。 */
export type QuoteColumnRole =
  | "lineNo"
  | "name"
  | "spec"
  | "unit"
  | "qty"
  | "basePrice"
  | "comprehensiveFee"
  | "unitPrice"
  | "unitPriceExclTax"
  | "taxRate"
  | "amount"
  | "amountExclTax"
  | "taxAmount"
  | "delivery"
  | "location"
  | "brand"
  | "remark"
  | "static";

export interface QuoteColumn {
  label: string;
  role: QuoteColumnRole;
}

function normalize(value: string): string {
  return value
    .replace(/\s+/g, "")
    .replace(/[（(].*?[）)]/g, "")
    .toLowerCase();
}

export function quoteColumnRole(label: string): QuoteColumnRole {
  const value = normalize(label);
  if (/物资序号|^序号$|^行号$/.test(value)) return "lineNo";
  if (/物资名称|物料名称|标的名称|材料名称|货物名称|设备名称|产品名称|^名称$|品名/.test(value)) return "name";
  if (/规格型号|^规格$|^型号$/.test(value)) return "spec";
  if (/计量单位|^单位$/.test(value)) return "unit";
  if (/需求数量|^数量$|采购数量/.test(value)) return "qty";
  if (/基准价|信息价|网价/.test(value)) return "basePrice";
  if (/综合费|加工费|运费|服务费|浮动价/.test(value)) return "comprehensiveFee";
  if (/不含税.*单价/.test(value)) return "unitPriceExclTax";
  if (/含税.*单价|到站.*单价|^单价$/.test(value)) return "unitPrice";
  if (/税率|增值税率/.test(value)) return "taxRate";
  if (/不含税.*(合价|金额|总价)/.test(value)) return "amountExclTax";
  if (/增值税额|税额/.test(value)) return "taxAmount";
  if (/含税.*(合价|金额|总价)|到站.*合价|合价|金额|总价/.test(value)) return "amount";
  if (/交货期|交货日期|到货时间|交付时间/.test(value)) return "delivery";
  if (/交货地点|交货地址|地点/.test(value)) return "location";
  if (/品牌/.test(value)) return "brand";
  if (/备注/.test(value)) return "remark";
  return "static";
}

export function buildQuoteColumns(labels: string[]): QuoteColumn[] {
  return labels.map((label) => ({ label, role: quoteColumnRole(label) }));
}

export function quoteColumnByRole(
  columns: string[],
  role: QuoteColumnRole,
): string | null {
  return columns.find((label) => quoteColumnRole(label) === role) ?? null;
}

export function usesBaseAndFee(columns: string[]): boolean {
  return Boolean(
    quoteColumnByRole(columns, "basePrice") &&
      quoteColumnByRole(columns, "comprehensiveFee"),
  );
}
