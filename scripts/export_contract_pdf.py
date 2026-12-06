#!/usr/bin/env python3
"""Export a contract Markdown to PDF: cover page + body with page numbers.

Requires: python-markdown, pypdf, Playwright (project node_modules).
Usage: python3 scripts/export_contract_pdf.py <input.md> <output.pdf>
"""
import pathlib
import subprocess
import sys
import tempfile

import markdown
from pypdf import PdfWriter

ROOT = pathlib.Path(__file__).resolve().parent.parent

CSS = r"""
@page { size: A4; margin: 18mm 16mm 18mm 16mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: "PingFang SC", "Hiragino Sans GB", "Songti SC", "Microsoft YaHei", sans-serif;
  font-size: 10.5pt;
  line-height: 1.68;
  color: #111;
}
h1 { font-size: 19pt; text-align: center; margin: 0 0 14pt; letter-spacing: 1pt; }
h2 {
  font-size: 13.5pt; margin: 18pt 0 8pt; padding-bottom: 3pt;
  border-bottom: 1px solid #333; page-break-after: avoid;
}
h3 { font-size: 11.5pt; margin: 12pt 0 5pt; page-break-after: avoid; }
p { margin: 4pt 0; text-align: justify; }
strong { font-weight: 600; }
table {
  width: 100%; border-collapse: collapse; margin: 6pt 0 10pt;
  font-size: 9pt; table-layout: fixed;
}
th, td {
  border: 1px solid #444; padding: 4pt 5pt; vertical-align: top;
  word-break: break-word; overflow-wrap: anywhere;
}
th { background: #f2f2f2; font-weight: 600; }
blockquote {
  margin: 8pt 0; padding: 6pt 12pt; background: #f7f7f7;
  border-left: 3px solid #999; color: #444; page-break-inside: avoid;
}
hr { border: 0; border-top: 1px solid #ccc; margin: 12pt 0; }
ol, ul { margin: 4pt 0 4pt 20pt; padding: 0; }
li { margin: 2pt 0; }
tr, pre, blockquote, img { page-break-inside: avoid; }
code { font-family: "SFMono-Regular", Menlo, monospace; font-size: 9pt; background: #f2f2f2; padding: 0 2pt; }
a { color: #111; text-decoration: none; }

/* Cover */
.cover { text-align: center; padding-top: 42mm; }
.cover-title { font-size: 36pt; font-weight: 600; letter-spacing: 10pt; margin: 0 0 10mm; }
.cover-subtitle { font-size: 14pt; color: #444; letter-spacing: 1pt; margin: 0 0 34mm; }
.cover-table { width: 70%; margin: 0 auto; border-collapse: collapse; font-size: 12pt; table-layout: fixed; }
.cover-table th {
  width: 30%; text-align: right; padding: 4mm 6mm; font-weight: 500;
  color: #555; border: none; background: none;
}
.cover-table td {
  text-align: left; padding: 4mm 6mm; border: none;
  border-bottom: 1px solid #bbb; word-break: break-word;
}
.cover-org { margin-top: 52mm; font-size: 12pt; color: #333; letter-spacing: 1pt; }
"""


def md_to_html(text: str) -> str:
    return markdown.markdown(
        text,
        extensions=["tables", "fenced_code", "sane_lists"],
        output_format="html5",
    )


def build_html(body: str, title: str) -> str:
    return (
        '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
        f"<title>{title}</title><style>{CSS}</style></head><body>{body}</body></html>"
    )


def split_cover(md: str) -> tuple[str, str]:
    start = md.find('<div class="cover">')
    if start < 0:
        raise SystemExit("未找到封面块 <div class=\"cover\">")
    depth = 0
    i = start
    end = -1
    while i < len(md):
        if md.startswith("<div", i):
            depth += 1
        elif md.startswith("</div>", i):
            depth -= 1
            if depth == 0:
                end = i + len("</div>")
                break
        i += 1
    if end < 0:
        raise SystemExit("封面块未闭合")
    return md[start:end], md[end:]


def render(html_path: pathlib.Path, pdf_path: pathlib.Path, footer: bool) -> None:
    subprocess.run(
        [
            "node",
            str(ROOT / "scripts" / "render-pdf.mjs"),
            str(html_path),
            str(pdf_path),
            "1" if footer else "0",
        ],
        check=True,
        cwd=ROOT,
    )


def main(md_path: str, out_pdf: str) -> None:
    md = pathlib.Path(md_path).read_text(encoding="utf-8")
    cover_html, body_md = split_cover(md)

    work = pathlib.Path(tempfile.mkdtemp(prefix="contract-pdf-"))
    cover_html_path = work / "cover.html"
    body_html_path = work / "body.html"
    cover_pdf = work / "cover.pdf"
    body_pdf = work / "body.pdf"

    cover_html_path.write_text(build_html(cover_html, "封面"), encoding="utf-8")
    body_html_path.write_text(build_html(md_to_html(body_md), "合同正文"), encoding="utf-8")

    render(cover_html_path, cover_pdf, footer=False)
    render(body_html_path, body_pdf, footer=True)

    writer = PdfWriter()
    writer.append(str(cover_pdf))
    writer.append(str(body_pdf))
    writer.write(out_pdf)
    writer.close()
    print(f"OK  {out_pdf}")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        raise SystemExit("usage: python3 scripts/export_contract_pdf.py <input.md> <output.pdf>")
    main(sys.argv[1], sys.argv[2])
