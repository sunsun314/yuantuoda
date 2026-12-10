#!/usr/bin/env python3
"""识别中铁鲁班图片验证码。

从 stdin 读取图片字节，向 stdout 只输出一行字母数字。
识别失败时输出空行并以状态码 1 退出。
未安装 ddddocr 时在 stderr 给出安装提示，并以状态码 2 退出。
"""
import re
import sys

CODE_PATTERN = re.compile(r"^[0-9A-Za-z]{3,6}$")


def build_ocr():
    import ddddocr

    try:
        return ddddocr.DdddOcr(show_ad=False)
    except TypeError:
        return ddddocr.DdddOcr()


def main() -> int:
    try:
        import ddddocr  # noqa: F401
    except ImportError:
        print(
            "未安装 ddddocr。请使用 Python 3.9–3.14 执行: python3 -m pip install ddddocr",
            file=sys.stderr,
        )
        return 2

    image = sys.stdin.buffer.read()
    if not image:
        sys.stdout.write("\n")
        return 1

    real_stdout = sys.stdout
    sys.stdout = sys.stderr
    try:
        text = build_ocr().classification(image) or ""
    except Exception as error:  # noqa: BLE001
        sys.stdout = real_stdout
        print(f"验证码识别失败：{error}", file=sys.stderr)
        sys.stdout.write("\n")
        return 1
    finally:
        sys.stdout = real_stdout

    code = re.sub(r"[^0-9A-Za-z]", "", str(text))
    if not CODE_PATTERN.fullmatch(code):
        sys.stdout.write("\n")
        return 1

    sys.stdout.write(code + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
