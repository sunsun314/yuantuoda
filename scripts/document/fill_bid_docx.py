#!/usr/bin/env python3
"""按招标文件原 DOCX 生成报价文件。

输入：一个 JSON 文件路径（argv[1]），结构见 lib/docx-template.ts。
输出：stdout 输出 JSON 结果，失败时退出码非 0。

只做“保留原版式 + 填充数据”：
  - 删除目标章节之前的内容（封面、公告等）；
  - 按标签填充公司、法人、联系方式、日期；
  - 按列顺序填充报价表，必要时复制行；
  - 插入公章、营业执照、银行账户图片；
  - 统一中文字体为 Noto CJK，保证 Linux 服务器渲染一致。
"""
from __future__ import annotations

import copy
import json
import os
import re
import sys
import zipfile
from datetime import date

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm
from docx.table import _Row
from docx.text.paragraph import Paragraph

FONT_MAP = {
    "宋体": "Noto Serif CJK SC",
    "仿宋_GB2312": "Noto Serif CJK SC",
    "仿宋": "Noto Serif CJK SC",
    "楷体": "Noto Serif CJK SC",
    "黑体": "Noto Sans CJK SC",
    "微软雅黑": "Noto Sans CJK SC",
}

DATE_PATTERNS = [
    re.compile(r"^(日\s*期[：:])\s*[_＿\s年月日]*$"),
    re.compile(r"^(\s*年\s+月\s+日\s*)$"),
]


def set_paragraph_text(paragraph: Paragraph, text: str) -> None:
    """替换段落文字，保留第一个 run 的格式。"""
    if paragraph.runs:
        paragraph.runs[0].text = text
        for run in paragraph.runs[1:]:
            run.text = ""
    else:
        paragraph.add_run(text)


def replace_text(paragraph: Paragraph, old: str, new: str) -> bool:
    text = paragraph.text
    if old not in text:
        return False
    set_paragraph_text(paragraph, text.replace(old, new, 1))
    return True


def set_cell_text(cell, text: str) -> None:
    paragraph = cell.paragraphs[0]
    if paragraph.runs:
        paragraph.runs[0].text = text
        for run in paragraph.runs[1:]:
            run.text = ""
    else:
        paragraph.add_run(text)
    for extra in cell.paragraphs[1:]:
        for run in extra.runs:
            run.text = ""


def text_of(element) -> str:
    return "".join(element.itertext()).strip()


def remove_before_marker(doc, marker: str) -> bool:
    """删除目标章节之前的内容。

    目录、附件标题可能位于表格里（例如「附件1 报价明细表」），因此不能只看
    doc.paragraphs，必须在 body 的所有子节点（段落 + 表格）里找。
    """
    body = doc.element.body
    children = list(body.iterchildren())
    marker_compact = re.sub(r"\s+", "", marker.strip())

    candidates = []
    for child in children:
        if child.tag == qn("w:sectPr"):
            continue
        text = re.sub(r"\s+", "", text_of(child))
        if marker_compact and marker_compact in text:
            candidates.append(child)

    if not candidates:
        return False

    exact = [
        child
        for child in candidates
        if re.sub(r"\s+", "", text_of(child)) == marker_compact
    ]
    target = (exact or candidates)[-1]

    for child in children:
        if child is target:
            break
        if child.tag == qn("w:sectPr"):
            continue
        body.remove(child)
    return True


def replace_placeholder_text(text: str, values: dict) -> str:
    if "{{" not in text:
        return text
    result = text
    for key, value in values.items():
        if not key:
            continue
        replacement = "" if value is None else str(value)
        pattern = re.compile(r"\{\{\s*" + re.escape(str(key)) + r"\s*\}\}")
        result = pattern.sub(lambda _match, value=replacement: value, result)
    return result


def replace_placeholders_in_paragraph(paragraph: Paragraph, values: dict) -> bool:
    original = paragraph.text
    if "{{" not in original:
        return False
    replaced = replace_placeholder_text(original, values)
    if replaced == original:
        return False
    set_paragraph_text(paragraph, replaced)
    return True


def replace_placeholders(doc, values: dict) -> int:
    if not values:
        return 0
    count = 0
    seen_cells = set()
    for paragraph in doc.paragraphs:
        if replace_placeholders_in_paragraph(paragraph, values):
            count += 1
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                tc = cell._tc
                if tc in seen_cells:
                    continue
                seen_cells.add(tc)
                for paragraph in cell.paragraphs:
                    if replace_placeholders_in_paragraph(paragraph, values):
                        count += 1
    for section in doc.sections:
        for container in (
            section.header,
            section.footer,
            section.first_page_header,
            section.first_page_footer,
            section.even_page_header,
            section.even_page_footer,
        ):
            if container is None:
                continue
            for paragraph in container.paragraphs:
                if replace_placeholders_in_paragraph(paragraph, values):
                    count += 1
            for table in container.tables:
                for row in table.rows:
                    for cell in row.cells:
                        tc = cell._tc
                        if tc in seen_cells:
                            continue
                        seen_cells.add(tc)
                        for paragraph in cell.paragraphs:
                            if replace_placeholders_in_paragraph(paragraph, values):
                                count += 1
    return count


def fill_company_fields(
    doc, company: dict, today: date, project_name: str, amount_chinese: str
) -> list[str]:
    name = company.get("name") or ""
    legal = company.get("legalPerson") or ""
    contact = company.get("contactName") or ""
    phone = company.get("contactPhone") or ""
    address = company.get("address") or ""
    credit_code = company.get("creditCode") or ""
    filled: list[str] = []
    date_text = f"{today.year}年{today.month}月{today.day}日"

    def fill(paragraph: Paragraph, text: str) -> None:
        if paragraph.text != text:
            set_paragraph_text(paragraph, text)
            filled.append(text)

    for paragraph in doc.paragraphs:
        text = paragraph.text
        stripped = text.strip()
        if not stripped:
            continue

        # 具体日期（签字日期）
        if DATE_PATTERNS[0].match(stripped):
            fill(
                paragraph,
                re.sub(r"^(日\s*期[：:]).*$", lambda m: m.group(1) + date_text, stripped),
            )
            continue
        if re.fullmatch(r"年\s+月\s+日", stripped):
            fill(paragraph, date_text)
            continue

        # 报价表落款
        if stripped.startswith("报价单位名称："):
            fill(paragraph, f"报价单位名称：{name}")
            continue
        if stripped.startswith("联系电话："):
            fill(paragraph, f"联系电话：{phone or '—'}")
            continue

        # 质量承诺书 / 其他通用落款
        if stripped.startswith("承诺单位："):
            fill(paragraph, f"承诺单位：{name}")
            continue
        if stripped.startswith("统一社会信用代码："):
            fill(paragraph, f"统一社会信用代码：{credit_code}")
            continue
        if stripped.startswith("联系人：") and "联系电话：" in stripped:
            fill(
                paragraph,
                f"联系人：{contact or '—'}　　联系电话：{phone or '—'}",
            )
            continue
        if "（项目名称）" in stripped:
            fill(paragraph, stripped.replace("（项目名称）", project_name))
            continue
        if stripped.startswith("承诺单位（盖章）"):
            fill(paragraph, f"承诺单位（盖章）：{name}")
            continue
        if stripped.startswith("法定代表人或授权代表（签字）"):
            fill(paragraph, f"法定代表人或授权代表（签字）：{legal}")
            continue

        # 附件1：法定代表人身份证明
        if re.match(r"^申请人名称[：:]", stripped) and "（盖单位公章）" not in stripped:
            fill(paragraph, f"申请人名称：{name}")
            continue
        if re.match(r"^申请人名称[：:].*（盖单位公章）", stripped):
            fill(paragraph, f"申请人名称：{name}（盖单位公章）")
            continue
        if stripped.startswith("单位性质："):
            fill(paragraph, f"单位性质：{company.get('companyType') or ''}")
            continue
        if re.match(r"^地\s*址[：:]", stripped):
            fill(paragraph, f"地址：{address}")
            continue
        if stripped.startswith("成立时间："):
            fill(paragraph, f"成立时间：{company.get('establishedAt') or ''}")
            continue
        if stripped.startswith("经营期限："):
            fill(paragraph, f"经营期限：{company.get('businessTerm') or ''}")
            continue
        if stripped.startswith("姓名：") and "性别：" in stripped:
            fill(
                paragraph,
                f"姓名：{legal}　　性别：{company.get('legalGender') or ''}　　"
                f"年龄：{company.get('legalAge') or ''}　　职务：法定代表人",
            )
            continue
        if "（申请人名称）的法定代表人" in stripped:
            fill(paragraph, f"系　{name}　（申请人名称）的法定代表人。")
            continue

        # 附件2：授权委托书
        if "（姓名）系" in stripped and "（供应商名称）" in stripped:
            fill(
                paragraph,
                stripped.replace("（姓名）", legal, 1)
                .replace("（供应商名称）", name, 1)
                .replace("（姓名）", contact or legal, 1),
            )
            continue
        if stripped.startswith("申请人：") and "（盖单位章）" in stripped:
            fill(paragraph, f"申请人：{name}（盖单位章）")
            continue
        if stripped.startswith("法定代表人（单位负责人）："):
            fill(paragraph, f"法定代表人（单位负责人）：{legal}（签字）")
            continue
        if stripped.startswith("委托代理人："):
            fill(paragraph, f"委托代理人：{contact or legal}（签字）")
            continue

        # 附件4：其他材料
        if stripped.startswith("申请人名称（公章）："):
            fill(paragraph, f"申请人名称（公章）：{name}")
            continue
        if stripped.startswith("法定代表人或其授权代理人签字："):
            fill(paragraph, f"法定代表人或其授权代理人签字：{legal}")
            continue

    # 表格里的公司字段 / 报价表落款
    for table in doc.tables:
        for row in table.rows:
            seen = set()
            for cell in row.cells:
                tc = cell._tc
                if tc in seen:
                    continue
                seen.add(tc)
                text = cell.text.strip()
                if not text:
                    continue
                if text.startswith("申请人名称") and len(text) < 20:
                    set_cell_text(cell, name)
                elif text.startswith("法定代表人") and len(text) < 20 and legal:
                    set_cell_text(cell, legal)
                elif "含税到站合价总计" in text and amount_chinese:
                    set_cell_text(cell, f"含税到站合价总计（人民币大写）：{amount_chinese}")
                elif text.startswith("乙方名称"):
                    set_cell_text(cell, f"乙方名称（加盖公章）：{name}")
                elif text.startswith("乙方法定代表人"):
                    set_cell_text(cell, f"乙方法定代表人或被授权代理人签字：{legal}")
                elif text.startswith("日期："):
                    set_cell_text(cell, f"日期：{date_text}")

    return filled


def normalize_column(value: str) -> str:
    return re.sub(r"[\s（）()%％]", "", value)


def find_quote_table(doc, columns: list[str]):
    targets = [normalize_column(column) for column in columns if column.strip()]
    best = None
    best_score = 0.0
    for table in doc.tables:
        if not table.rows:
            continue
        header = [normalize_column(cell.text) for cell in table.rows[0].cells]
        if not header:
            continue
        matches = 0
        for target in targets:
            if any(target and (target in head or head in target) for head in header):
                matches += 1
        score = matches / max(len(targets), 1)
        if score > best_score:
            best_score = score
            best = table
    return best if best_score >= 0.6 else None


def fill_quote_table(doc, columns: list[str], rows: list[dict]) -> int:
    table = find_quote_table(doc, columns)
    if table is None or len(table.rows) < 2:
        return 0

    values = [
        [
            str(row.get(str(index), "") or "")
            for index in range(len(columns))
        ]
        for row in rows
    ]
    if not values:
        return 0

    # 报价表可能有两行表头、数据行和合计行：
    # 只填真正的数据行，合计行保持原样；数据行不够时复制最后一条数据行。
    data_rows = []
    summary_row = None
    for row in table.rows[1:]:
        first = row.cells[0].text.strip()
        joined = " ".join(cell.text for cell in row.cells)
        if re.search(r"合计|合价|总计", first):
            summary_row = row
            continue
        if first in {"序号", "行号", "物资序号"} or re.search(
            r"\d\s*=\s*\d|[=＝]", joined
        ):
            continue
        if re.match(r"^(含税到站合价总计|乙方名称|乙方法定代表人|日期|注明|备注)", first):
            continue
        if not first and not any(cell.text.strip() for cell in row.cells[1:]):
            continue
        data_rows.append(row)
    if not data_rows:
        return 0

    template_row = data_rows[-1]
    if len(values) <= len(data_rows):
        target_rows = data_rows[: len(values)]
    else:
        target_rows = list(data_rows)
        for _ in range(len(values) - len(data_rows)):
            new_tr = copy.deepcopy(template_row._tr)
            if summary_row is not None:
                summary_row._tr.addprevious(new_tr)
            else:
                table._tbl.append(new_tr)
            target_rows.append(_Row(new_tr, table))

    filled = 0
    for row, cells in zip(target_rows, values):
        # 合并单元格会让 row.cells 出现重复对象（例如「交货日期」和「品牌」共用一个 tc），
        # 不能按 row.cells 的下标直接填，否则后一个值会覆盖前一个值。
        unique_cells = []
        seen = set()
        for cell in row.cells:
            tc = cell._tc
            if tc in seen:
                continue
            seen.add(tc)
            unique_cells.append(cell)
        for index, value in enumerate(cells):
            if index >= len(unique_cells) or not value:
                continue
            set_cell_text(unique_cells[index], value)
            filled += 1
    return filled


def add_picture_inline(paragraph: Paragraph, image_path: str, width_cm: float) -> None:
    if not image_path or not os.path.exists(image_path):
        return
    run = paragraph.add_run()
    run.add_picture(image_path, width=Cm(width_cm))


def add_anchored_picture(
    paragraph: Paragraph,
    image_path: str,
    width_cm: float,
    offset_x_cm: float,
    offset_y_cm: float,
) -> None:
    """插入浮动图片，不占正文行高，避免把签字栏挤到下一页。"""
    if not image_path or not os.path.exists(image_path):
        return
    run = paragraph.add_run()
    run.add_picture(image_path, width=Cm(width_cm))
    drawing = run._r.find(qn("w:drawing"))
    if drawing is None:
        return
    inline = drawing.find(qn("wp:inline"))
    if inline is None:
        return
    extent = inline.find(qn("wp:extent"))
    graphic = inline.find(qn("a:graphic"))

    anchor = OxmlElement("wp:anchor")
    anchor.set("distT", "0")
    anchor.set("distB", "0")
    anchor.set("distL", "0")
    anchor.set("distR", "0")
    anchor.set("simplePos", "0")
    anchor.set("relativeHeight", "251658240")
    anchor.set("behindDoc", "0")
    anchor.set("locked", "0")
    anchor.set("layoutInCell", "1")
    anchor.set("allowOverlap", "1")

    simple_pos = OxmlElement("wp:simplePos")
    simple_pos.set("x", "0")
    simple_pos.set("y", "0")
    anchor.append(simple_pos)

    position_h = OxmlElement("wp:positionH")
    position_h.set("relativeFrom", "page")
    offset_h = OxmlElement("wp:posOffset")
    offset_h.text = str(int(Cm(offset_x_cm)))
    position_h.append(offset_h)
    anchor.append(position_h)

    position_v = OxmlElement("wp:positionV")
    position_v.set("relativeFrom", "paragraph")
    offset_v = OxmlElement("wp:posOffset")
    offset_v.text = str(int(Cm(offset_y_cm)))
    position_v.append(offset_v)
    anchor.append(position_v)

    if extent is not None:
        anchor.append(extent)
    effect = OxmlElement("wp:effectExtent")
    effect.set("l", "0")
    effect.set("t", "0")
    effect.set("r", "0")
    effect.set("b", "0")
    anchor.append(effect)
    anchor.append(OxmlElement("wp:wrapNone"))

    doc_pr = OxmlElement("wp:docPr")
    doc_pr.set("id", str(abs(hash((image_path, offset_x_cm, offset_y_cm))) % 100000 + 1000))
    doc_pr.set("name", "seal")
    anchor.append(doc_pr)
    if graphic is not None:
        anchor.append(graphic)

    drawing.remove(inline)
    drawing.append(anchor)


def insert_picture_after(paragraph: Paragraph, image_path: str, width_cm: float) -> None:
    if not image_path or not os.path.exists(image_path):
        return
    new_p = OxmlElement("w:p")
    paragraph._p.addnext(new_p)
    new_paragraph = Paragraph(new_p, paragraph._parent)
    new_paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = new_paragraph.add_run()
    run.add_picture(image_path, width=Cm(width_cm))


def all_paragraphs(doc):
    """正文段落 + 表格单元格段落；合并单元格去重。"""
    for paragraph in doc.paragraphs:
        yield paragraph
    seen_cells = set()
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                tc = cell._tc
                if tc in seen_cells:
                    continue
                seen_cells.add(tc)
                for paragraph in cell.paragraphs:
                    yield paragraph


def insert_images(doc, images: dict) -> None:
    seal = images.get("seal")
    license_image = images.get("license")
    bank = images.get("bankAccount")
    qualification_inserted = False

    for paragraph in all_paragraphs(doc):
        text = paragraph.text.strip()
        compact = re.sub(r"\s+", "", text)
        if seal and compact.startswith("报价单位名称："):
            add_anchored_picture(paragraph, seal, 2.4, 17.2, -1.5)
        elif seal and "（盖单位公章）" in compact:
            add_anchored_picture(paragraph, seal, 3.0, 11.8, -0.6)
        elif seal and "（盖单位章）" in compact:
            add_picture_inline(paragraph, seal, 2.6)
        elif seal and compact.startswith("申请人名称（公章）："):
            add_picture_inline(paragraph, seal, 2.6)
        elif seal and compact.startswith("报价人（盖章）"):
            insert_picture_after(paragraph, seal, 2.8)
        elif seal and compact.startswith("承诺单位（盖章）"):
            insert_picture_after(paragraph, seal, 2.8)
        elif seal and compact.startswith("乙方名称"):
            print("SEAL_TABLE", compact[:60])
            add_picture_inline(paragraph, seal, 2.4)
        elif seal and compact.startswith("投标人（盖章）"):
            add_picture_inline(paragraph, seal, 2.6)

        if qualification_inserted:
            continue
        is_qualification = (
            compact.startswith("4.2")
            or re.match(r"^附件2[：:]?(资质|资格)", compact) is not None
            or "资质文件复印件" in compact
        )
        if is_qualification and (license_image or bank):
            qualification_inserted = True
            if license_image:
                insert_picture_after(paragraph, license_image, 15.5)
            if bank:
                # 追加在营业执照图片之后
                last = paragraph._p.getnext()
                while last is not None and last.tag != qn("w:p"):
                    last = last.getnext()
                if last is not None:
                    insert_picture_after(Paragraph(last, paragraph._parent), bank, 15.5)
                else:
                    insert_picture_after(paragraph, bank, 15.5)


def remove_blank_pages(doc) -> int:
    body = doc.element.body
    removed = 0

    def is_blank(element) -> bool:
        return (
            element.tag == qn("w:p")
            and not text_of(element)
            and not element.findall(".//" + qn("w:drawing"))
        )

    # 文末空段落
    for child in reversed(list(body.iterchildren())):
        if child.tag == qn("w:sectPr"):
            continue
        if is_blank(child):
            body.remove(child)
            removed += 1
            continue
        break

    # 分页符前的空段落，避免多出一整页空白
    for paragraph in list(doc.paragraphs):
        breaks = paragraph._p.findall(".//" + qn("w:br"))
        if not any(item.get(qn("w:type")) == "page" for item in breaks):
            continue
        previous = paragraph._p.getprevious()
        while previous is not None and is_blank(previous):
            older = previous.getprevious()
            body.remove(previous)
            removed += 1
            previous = older
    return removed


def remap_fonts(docx_path: str) -> None:
    temp_path = docx_path + ".tmp"
    with zipfile.ZipFile(docx_path, "r") as source:
        items = [(item, source.read(item.filename)) for item in source.infolist()]
    with zipfile.ZipFile(temp_path, "w", zipfile.ZIP_DEFLATED) as target:
        for item, data in items:
            if item.filename in {
                "word/document.xml",
                "word/styles.xml",
                "word/theme/theme1.xml",
                "word/numbering.xml",
            }:
                text = data.decode("utf-8")
                for old, new in FONT_MAP.items():
                    text = text.replace(old, new)
                data = text.encode("utf-8")
            target.writestr(item, data)
    os.replace(temp_path, docx_path)


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "missing input json"}))
        return 2
    with open(sys.argv[1], "r", encoding="utf-8") as handle:
        payload = json.load(handle)

    doc = Document(payload["sourceDocx"])
    marker = payload.get("startMarker") or ""
    if marker and not remove_before_marker(doc, marker):
        print(json.dumps({"ok": False, "error": f"marker not found: {marker}"}))
        return 3

    company = payload.get("company") or {}
    today = date.fromisoformat(payload.get("date") or date.today().isoformat())
    placeholder_count = replace_placeholders(doc, payload.get("placeholders") or {})
    filled_fields = fill_company_fields(
        doc,
        company,
        today,
        payload.get("projectName") or "",
        payload.get("amountChinese") or "",
    )

    quote = payload.get("quote") or {}
    filled_cells = fill_quote_table(
        doc,
        quote.get("columns") or [],
        quote.get("rows") or [],
    )

    insert_images(doc, payload.get("images") or {})
    removed_blank = remove_blank_pages(doc)

    output = payload["outputDocx"]
    doc.save(output)
    remap_fonts(output)

    print(
        json.dumps(
            {
                "ok": True,
                "outputDocx": output,
                "filledFields": len(filled_fields),
                "filledCells": filled_cells,
                "filledPlaceholders": placeholder_count,
                "removedBlankParagraphs": removed_blank,
            },
            ensure_ascii=False,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
