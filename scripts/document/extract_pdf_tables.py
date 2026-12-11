#!/usr/bin/env python3
"""提取 PDF 文本和表格，输出 JSON。

只针对文字型 PDF；扫描件会返回空文本，由上层标记需人工确认。
"""
from __future__ import annotations

import json
import sys

import pdfplumber


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "missing pdf path"}))
        return 2

    texts = []
    tables = []
    try:
        with pdfplumber.open(sys.argv[1]) as pdf:
            pages = len(pdf.pages)
            for index, page in enumerate(pdf.pages):
                text = page.extract_text() or ""
                if text.strip():
                    texts.append(text)
                for table_index, table in enumerate(page.extract_tables() or []):
                    rows = [
                        [str(cell or "").replace("\r", "\n").strip() for cell in row]
                        for row in table
                    ]
                    if any(any(cell for cell in row) for row in rows):
                        tables.append(
                            {
                                "page": index + 1,
                                "tableIndex": table_index,
                                "rows": rows,
                            }
                        )
        print(
            json.dumps(
                {
                    "ok": True,
                    "pages": pages,
                    "text": "\n\n".join(texts).strip(),
                    "tables": tables,
                },
                ensure_ascii=False,
            )
        )
        return 0
    except Exception as error:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False))
        return 3


if __name__ == "__main__":
    sys.exit(main())
