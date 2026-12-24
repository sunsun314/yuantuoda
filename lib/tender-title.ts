/**
 * 招标标题拆分：把“编号 + 名称”的标题拆成独立的 code 与名称。
 *
 * 示例：
 *   "ZT17-JCZX-2026-1689 中铁十七局...采购" → code=ZT17-JCZX-2026-1689，名称=中铁十七局...采购
 *   "某单位劳保用品采购项目" → code=null，名称不变
 */

export interface TenderTitleParts {
  title: string;
  tenderCode: string | null;
}

const CODE_PREFIX_PATTERN =
  /^([A-Za-z0-9][A-Za-z0-9._\-()（）/]{2,})\s+(.+)$/;

function looksLikeTenderCode(token: string): boolean {
  if (/[A-Za-z]/.test(token)) return true;
  // 纯数字/编号型：要求带分隔符且有数字，避免把 "2026 年度..." 误判为编号
  return /[-_/]/.test(token) && /\d/.test(token);
}

export function splitTenderTitle(
  rawTitle: string | null | undefined,
  explicitCode?: string | null,
): TenderTitleParts {
  const title = (rawTitle ?? "").trim();
  const explicit = (explicitCode ?? "").trim() || null;
  const match = CODE_PREFIX_PATTERN.exec(title);
  if (match) {
    const code = match[1].trim();
    const name = match[2].trim();
    if (looksLikeTenderCode(code) && name.length >= 2) {
      return { title: name, tenderCode: code };
    }
  }
  return { title, tenderCode: explicit };
}

/** 从页面文本中识别独立的招标/项目编号行（如鲁班网标题下方的编号）。 */
export function extractTenderCodeFromText(text: string | null | undefined): string | null {
  if (!text?.trim()) return null;
  const lines = text
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const looksLikeCode = (line: string): boolean => {
    if (line.length < 4 || line.length > 80) return false;
    if (!/[A-Za-z]/.test(line) || !/\d/.test(line)) return false;
    if (!/[-_/（）()【】\[\]]/.test(line)) return false;
    if (/^(https?:|www\.|ICP|ISBN|Copyright|All Rights)/i.test(line)) return false;
    if (/^\d{4}[-/年]\d{1,2}/.test(line)) return false;
    const chineseCount = (line.match(/[\u4e00-\u9fff]/g) ?? []).length;
    if (chineseCount > 4) {
      // 兼容鲁班网带中文段落的编号，例如：
      // ZTJG-SIGS-科技-光伏设施-2026-03257
      const latinCount = (line.match(/[A-Za-z]/g) ?? []).length;
      const digitCount = (line.match(/\d/g) ?? []).length;
      const separatorCount = (line.match(/[-_/]/g) ?? []).length;
      if (
        chineseCount > 16 ||
        !/^[A-Za-z]/.test(line) ||
        latinCount < 2 ||
        digitCount < 2 ||
        separatorCount < 2 ||
        /[\s，。；：、]/.test(line) ||
        /(采购|项目|询价|招标|投标|公告|公司|工程|物资|设备|经理部|标段|中心|服务)/.test(line)
      ) {
        return false;
      }
    }
    return /^[A-Za-z0-9][A-Za-z0-9._\-()（）/【】\[\]\u4e00-\u9fff]+$/.test(line);
  };

  const typeIndex = lines.findIndex((line) =>
    /^(询价采购|采购公告|招标公告|竞争性谈判|竞争性磋商|单一来源|邀请招标|公开招标)$/.test(line),
  );
  if (typeIndex > 0) {
    for (let index = typeIndex - 1; index >= Math.max(0, typeIndex - 6); index -= 1) {
      if (looksLikeCode(lines[index])) return lines[index];
    }
  }

  for (const line of lines) {
    if (looksLikeCode(line)) return line;
  }
  return null;
}

/** 兼容未回填数据：非 BID- 开头的 projectCode 可视为招标编号；鲁班网可从原文兜底识别。 */
export function effectiveTenderCode(row: {
  tenderCode?: string | null;
  projectCode?: string | null;
  source?: string | null;
  rawText?: string | null;
}): string | null {
  if (row.tenderCode?.trim()) return row.tenderCode.trim();
  const projectCode = row.projectCode?.trim();
  if (projectCode && !projectCode.startsWith("BID-")) return projectCode;
  if (row.source === "crecgec") {
    return extractTenderCodeFromText(row.rawText);
  }
  return null;
}
