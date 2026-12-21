import * as XLSX from "xlsx";

import { getSessionUser } from "@/lib/auth-session";

export const runtime = "nodejs";

/** 下载供应商选择依据导入模板。 */
export async function GET(): Promise<Response> {
  const user = await getSessionUser();
  if (!user) return Response.json({ ok: false, error: "请先登录" }, { status: 401 });
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ["类型", "市场", "所在地", "主营产品"],
    ["生产厂家", "华东", "上海市", "柴油、润滑油"],
    ["贸易商", "西南", "重庆市", "钢材、五金件"],
  ]);
  sheet["!cols"] = [
    { wch: 18 },
    { wch: 18 },
    { wch: 18 },
    { wch: 40 },
  ];
  XLSX.utils.book_append_sheet(workbook, sheet, "供应商选择依据");
  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });

  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition":
        "attachment; filename*=UTF-8''%E4%BE%9B%E5%BA%94%E5%95%86%E9%80%89%E6%8B%A9%E4%BE%9D%E6%8D%AE%E5%AF%BC%E5%85%A5%E6%A8%A1%E6%9D%BF.xlsx",
      "Cache-Control": "private, max-age=0, must-revalidate",
    },
  });
}
