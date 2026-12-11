#!/usr/bin/env python3
"""提取 DOCX 中的所有表格，输出 JSON。

用于从招标附件中解析物料/报价表，不做业务判断。
"""
from __future__ import annotations

import json
import sys

from docx import Document


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "missing docx path"}))
        return 2

    document = Document(sys.argv[1])
    tables = []
    for table in document.tables:
        rows = []
        for row in table.rows:
            rows.append([cell.text.replace("\r", "\n").strip() for cell in row.cells])
        tables.append({"rows": rows})

    print(json.dumps({"ok": True, "tables": tables}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
