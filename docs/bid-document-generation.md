# 报价文件生成：招标文件原版式驱动

## 目标

报价文件必须尽量与招标文件规定的格式一致：

- 章节、表格、固定文字原样保留；
- 字体、字号、行距、页边距、分页沿用原 Word 文件；
- 只替换投标人、报价、日期等动态字段；
- 最终由 LibreOffice 转 PDF，而不是用新 HTML 重排。

## 生成链路

```text
招标文件 .doc/.docx
  → LibreOffice 转 .docx
  → python-docx 裁剪到“第二章 供应商报价”及附件
  → 按标签填充公司/法人/联系方式/日期
  → 按列填充报价表（必要时复制行）
  → 插入公章（浮动）、营业执照、银行账户
  → LibreOffice 转 PDF
```

如果 LibreOffice 或 python-docx 不可用，自动回退到旧的 HTML 模板，保证功能不中断。

## Linux 服务器依赖

```bash
# Ubuntu / Debian
apt-get install -y libreoffice-writer python3-venv fonts-noto-cjk
# Alibaba Cloud Linux / RHEL
dnf install -y libreoffice-writer python3-pip
dnf install -y google-noto-sans-cjk-fonts google-noto-serif-cjk-fonts

# python-docx
bash scripts/setup-docx-runtime.sh /data/bidops-storage/.venv-docx
```

字体统一映射：

```text
宋体 / 仿宋 / 楷体 → Noto Serif CJK SC
黑体 / 微软雅黑     → Noto Sans CJK SC
```

这样 macOS 开发机和 Linux 服务器生成的 PDF 字体一致。

## 旧的 HTML 模板

仍保留作为兜底：`lib/actions/document.ts` 的 `buildSpecHtml` / `buildHtml`。

## 为什么不再用固定模板

早期 `generateDocument()` 使用固定 HTML：

```text
投标人信息 + 报价明细 + 签章
```

遇到 CRCcEP 这类有明确章节和报价表格式的招标文件时，会丢失：

- 招标文件规定的章节顺序；
- 「致：……现将报价情况如下：」等固定模板文字；
- 报价表列结构（如 12 列报价表）；
- 表格后的备注、附件清单和落款；
- 法定代表人身份证明、授权委托书、资格审查资料等附件。

## 原版式填充细节

- 起始章节：优先取 `partOfBid=true` 且标题包含「报价 / 投标 / 响应」的章节；没有则取第一个 `partOfBid=true` 的章节；
- 删除起始章节前的封面、公告和一览表；
- 按段落文字匹配填充：
  - 报价单位名称、法定代表人、联系电话、日期；
  - 附件1 申请人名称、地址、姓名、职务、盖章单位；
  - 附件2 法定代表人、委托代理人、盖章单位；
  - 附件4 申请人名称、签字人、日期；
- 报价表按列顺序填充，空值保留原单元格内容；
- 公章使用浮动图片，不占正文行高；
- 营业执照、银行账户插入「4.2 供应商合法有效证件」之后；
- 删除分页符前和文末的空段落，避免空白页。

## 当前限制

- 公司资料缺少「单位性质、成立时间、经营期限、法人性别/年龄/身份证号」时，对应位置保持空白；
- 报价数据没有税率时，不含税单价、税率、不含税总价保持空白，不做猜测；
- 复杂合并单元格的附件表格仍可能填充不完整；
- 生成后仍需人工核对盖章位置、附件顺序和最终报价。
