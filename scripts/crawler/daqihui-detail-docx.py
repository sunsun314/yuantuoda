#!/usr/bin/env python3
"""生成大企汇商机详情 DOCX。

输入：JSON 文件路径（argv[1]），由 scripts/crawler/daqihui-detail-docx.ts 写入。
输出：按 payload.outputFile 生成 Word 文档。
"""
from __future__ import annotations

import json
import re
import sys
from html import unescape

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor


def html_to_text(value: object) -> str:
    if not isinstance(value, str) or not value.strip():
        return ""
    text = re.sub(r"(?i)<\s*br\s*/?>", "\n", value)
    text = re.sub(r"(?i)</\s*td\s*>", " | ", text)
    text = re.sub(r"(?i)</\s*(p|div|li|tr|h[1-6])\s*>", "\n", text)
    text = re.sub(r"(?i)<\s*li[^>]*>", "• ", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = unescape(text).replace("\xa0", " ")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def set_east_asia_font(run, name: str = "宋体") -> None:
    run.font.name = name
    run._element.rPr.rFonts.set(qn("w:eastAsia"), name)


def add_paragraphs(doc: Document, value: str) -> None:
    if not value:
        doc.add_paragraph("—")
        return
    for block in re.split(r"\n{2,}", value):
        for line in block.splitlines():
            line = line.strip()
            if line:
                paragraph = doc.add_paragraph(line)
                for run in paragraph.runs:
                    set_east_asia_font(run)


def add_meta(doc: Document, label: str, value: object) -> None:
    paragraph = doc.add_paragraph()
    label_run = paragraph.add_run(f"{label}：")
    label_run.bold = True
    set_east_asia_font(label_run)
    value_text = "" if value is None else str(value)
    value_run = paragraph.add_run(value_text or "—")
    set_east_asia_font(value_run)


def add_heading(doc: Document, text: str) -> None:
    paragraph = doc.add_paragraph()
    paragraph.paragraph_format.space_before = Pt(10)
    paragraph.paragraph_format.space_after = Pt(4)
    run = paragraph.add_run(text)
    run.bold = True
    run.font.size = Pt(12)
    set_east_asia_font(run, "黑体")


def main() -> int:
    if len(sys.argv) < 2:
        print("missing payload file", file=sys.stderr)
        return 2

    with open(sys.argv[1], "r", encoding="utf-8") as handle:
        payload = json.load(handle)

    output_file = payload.get("outputFile") or ""
    if not output_file:
        print("missing outputFile", file=sys.stderr)
        return 2

    doc = Document()
    normal = doc.styles["Normal"]
    normal.font.name = "宋体"
    normal.font.size = Pt(10.5)
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), "宋体")

    title = str(payload.get("title") or "大企汇商机详情")
    heading = doc.add_paragraph()
    heading.alignment = WD_ALIGN_PARAGRAPH.CENTER
    title_run = heading.add_run(title)
    title_run.bold = True
    title_run.font.size = Pt(16)
    set_east_asia_font(title_run, "黑体")

    subtitle = doc.add_paragraph()
    subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER
    subtitle_run = subtitle.add_run("采购要求及商机详情")
    subtitle_run.font.size = Pt(11)
    subtitle_run.font.color.rgb = RGBColor(0x55, 0x65, 0x81)
    set_east_asia_font(subtitle_run)

    add_heading(doc, "基本信息")
    add_meta(doc, "商机编号", payload.get("projectCode") or payload.get("externalId"))
    add_meta(doc, "采购单位", payload.get("purchaser"))
    add_meta(doc, "发布时间", payload.get("publishAt"))
    add_meta(doc, "截止时间", payload.get("bidDeadline"))
    add_meta(doc, "收货地址", payload.get("projectLocation"))
    add_meta(doc, "来源链接", payload.get("sourceUrl"))
    add_meta(doc, "生成时间", payload.get("generatedAt"))

    materials = payload.get("materials") or []
    if isinstance(materials, list) and materials:
        add_heading(doc, "采购清单")
        table = doc.add_table(rows=1, cols=6)
        table.style = "Table Grid"
        headers = ["序号", "物料名称", "规格型号", "单位", "数量", "备注"]
        for index, header in enumerate(headers):
            cell = table.rows[0].cells[index]
            cell.text = ""
            run = cell.paragraphs[0].add_run(header)
            run.bold = True
            set_east_asia_font(run)
        for item in materials:
            if not isinstance(item, dict):
                continue
            row = table.add_row().cells
            values = [
                item.get("lineNo"),
                item.get("name"),
                item.get("spec"),
                item.get("unit"),
                item.get("qty"),
                item.get("remark"),
            ]
            for index, value in enumerate(values):
                row[index].text = ""
                run = row[index].paragraphs[0].add_run(
                    "" if value is None else str(value)
                )
                set_east_asia_font(run)

    requirement = html_to_text(payload.get("quotationRequirement"))
    add_heading(doc, "采购要求")
    add_paragraphs(doc, requirement)

    added_desc = html_to_text(payload.get("addedDesc"))
    if added_desc:
        add_heading(doc, "补充说明描述")
        add_paragraphs(doc, added_desc)

    footer = doc.add_paragraph()
    footer.paragraph_format.space_before = Pt(16)
    footer_run = footer.add_run(
        "本文件由系统根据大企汇商机详情自动整理，仅用于内部投标准备；"
        "原始公告及采购方要求以平台页面为准。"
    )
    footer_run.font.size = Pt(8)
    footer_run.font.color.rgb = RGBColor(0x66, 0x66, 0x66)
    set_east_asia_font(footer_run)

    doc.save(output_file)
    print(json.dumps({"ok": True, "outputFile": output_file}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
