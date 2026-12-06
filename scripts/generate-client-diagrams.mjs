import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const outDir = join(__dirname, "..", "client-docs", "diagrams");

const FONT =
  "'PingFang SC','Hiragino Sans GB','Microsoft YaHei','Noto Sans CJK SC','Source Han Sans SC',sans-serif";

const esc = (value) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function text(x, y, value, options = {}) {
  const {
    size = 14,
    weight = 400,
    fill = "#0f172a",
    anchor = "start",
    opacity = 1,
    letterSpacing = 0,
  } = options;
  return `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" opacity="${opacity}" letter-spacing="${letterSpacing}">${esc(value)}</text>`;
}

function rect(x, y, width, height, options = {}) {
  const {
    radius = 12,
    fill = "#ffffff",
    stroke = "#e5e7eb",
    strokeWidth = 1,
    opacity = 1,
  } = options;
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" opacity="${opacity}"/>`;
}

function stepBox(x, y, width, height, title, subtitle, accent, human = false) {
  const fill = human ? "#fff7ed" : "#ffffff";
  const stroke = human ? "#f59e0b" : "#dbe3ee";
  const parts = [
    rect(x, y, width, height, {
      radius: 10,
      fill,
      stroke,
      strokeWidth: human ? 1.6 : 1,
    }),
    `<rect x="${x}" y="${y + 10}" width="4" height="${height - 20}" rx="2" fill="${accent}"/>`,
    text(x + 16, y + 28, title, { size: 14.5, weight: 600 }),
    text(x + 16, y + 50, subtitle, { size: 11.5, fill: "#64748b" }),
  ];
  if (human) {
    parts.push(
      rect(x + width - 52, y + 10, 40, 18, {
        radius: 9,
        fill: "#f59e0b",
        stroke: "none",
      }),
    );
    parts.push(
      text(x + width - 32, y + 23, "人工", {
        size: 10,
        weight: 600,
        fill: "#ffffff",
        anchor: "middle",
      }),
    );
  }
  return parts.join("\n");
}

function moduleCard(x, y, width, height, title, subtitle, accent = "#2563eb") {
  return [
    rect(x, y, width, height, { radius: 10, fill: "#ffffff", stroke: "#dbe3ee" }),
    `<rect x="${x}" y="${y + 10}" width="4" height="${height - 20}" rx="2" fill="${accent}"/>`,
    text(x + 18, y + 26, title, { size: 14, weight: 600 }),
    text(x + 18, y + 47, subtitle, { size: 11.5, fill: "#64748b" }),
  ].join("\n");
}

function flowCard(x, y, width, height, title, subtitle, options = {}) {
  const {
    accent = "#2563eb",
    fill = "#ffffff",
    stroke = "#dbe3ee",
    badge = null,
    badgeFill = "#f59e0b",
    badgeText = "#ffffff",
  } = options;
  const parts = [
    rect(x, y, width, height, {
      radius: 10,
      fill,
      stroke,
      strokeWidth: badge ? 1.4 : 1,
    }),
    `<rect x="${x}" y="${y + 10}" width="4" height="${height - 20}" rx="2" fill="${accent}"/>`,
    text(x + 14, y + 27, title, { size: 14, weight: 600 }),
    text(x + 14, y + 50, subtitle, { size: 11.2, fill: "#64748b" }),
  ];
  if (badge) {
    const widthBadge = 16 + badge.length * 10;
    parts.push(
      rect(x + width - widthBadge - 10, y + 9, widthBadge, 18, {
        radius: 9,
        fill: badgeFill,
        stroke: "none",
      }),
    );
    parts.push(
      text(x + width - widthBadge / 2 - 10, y + 22, badge, {
        size: 10,
        weight: 600,
        fill: badgeText,
        anchor: "middle",
      }),
    );
  }
  return parts.join("\n");
}

function arrow(x1, y1, x2, y2, options = {}) {
  const { color = "#94a3b8", width = 1.6, dashed = false, marker = "arrow" } = options;
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}" ${dashed ? 'stroke-dasharray="6 5"' : ""} marker-end="url(#${marker})"/>`;
}

function path(d, options = {}) {
  const { color = "#94a3b8", width = 1.6, dashed = false, marker = "arrow" } = options;
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" ${dashed ? 'stroke-dasharray="6 5"' : ""} marker-end="url(#${marker})"/>`;
}

function defs() {
  return `<defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="#94a3b8"/>
    </marker>
    <marker id="arrow-blue" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="#2563eb"/>
    </marker>
  </defs>`;
}

// ---------------------------------------------------------------------------
// 01 业务主流程
// ---------------------------------------------------------------------------

function mainFlowSvg() {
  const W = 1700;
  const H = 840;
  const left = 40;
  const cardY = 120;
  const cardW = 300;
  const cardH = 620;
  const gap = 30;
  const headerH = 56;
  const boxW = 252;
  const phases = [
    {
      label: "01 找标",
      tint: "#e0f2fe",
      accent: "#0284c7",
      summary: ["多平台自动获取标讯，", "AI 先识别和分类。"],
      boxes: [
        ["爬虫自动获取", "铁建云采 / 大企汇 / 中铁鲁班网", false],
        ["AI 标书识别与分类", "AI · 识别内容、分类、提取核心数据", false],
      ],
    },
    {
      label: "02 立项",
      tint: "#ede9fe",
      accent: "#7c3aed",
      summary: ["人工复核 AI 结果，", "负责人快速拍板。"],
      boxes: [
        ["人工复核并提交立项", "投标业务员 · 检查 AI 识别、补齐数据", true],
        ["投标负责人审批", "投标负责人 · 简单复核，通过 / 驳回", true],
      ],
    },
    {
      label: "03 询价",
      tint: "#fef3c7",
      accent: "#d97706",
      summary: ["AI 推荐供应商、给思路，", "业务员联系并回填。"],
      boxes: [
        ["AI 推荐供应商", "AI · 基于历史合作与档案", false],
        ["AI 生成投标思路与确认点", "AI · 基于招标信息", false],
        ["人工联系供应商询价", "投标业务员 · 按思路与确认点核实", true],
        ["回填询价结果", "投标业务员 · 录入系统", true],
      ],
    },
    {
      label: "04 定价",
      tint: "#ffedd5",
      accent: "#ea580c",
      summary: ["AI 推荐供应商与价格，", "人工审核、负责人审批。"],
      boxes: [
        ["AI 推荐供应商与价格", "AI · 推荐供应商、价格与理由", false],
        ["人工审核并提交审批", "投标业务员 · 复核 AI 推荐结果", true],
        ["投标负责人审批结果", "投标负责人 · 通过 / 驳回", true],
      ],
    },
    {
      label: "05 文件生成与投标",
      tint: "#dcfce7",
      accent: "#16a34a",
      summary: ["生成报价文件，", "完成网站投标并登记结果。"],
      boxes: [
        ["生成报价文件", "系统 · 根据报价生成", false],
        ["网站投标", "投标业务员 · 在平台完成投标", true],
        ["点击投标结果", "投标业务员 · 系统登记结果", true],
      ],
    },
  ];

  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="投标作业系统业务主流程">`);
  parts.push(defs());
  parts.push(rect(0, 0, W, H, { radius: 0, fill: "#f8fafc", stroke: "none" }));
  parts.push(text(left, 58, "投标作业系统 · 业务主流程", { size: 30, weight: 700 }));
  parts.push(text(left, 88, "从一条标讯进来，到一次投标递交出去；浅橙背景的步骤需要人工操作或确认。", { size: 14, fill: "#64748b" }));
  parts.push(rect(W - 330, 44, 20, 16, { radius: 4, fill: "#fff7ed", stroke: "#f59e0b", strokeWidth: 1.6 }));
  parts.push(text(W - 300, 57, "浅橙背景 = 需要人工操作", { size: 13, fill: "#c2410c" }));

  const colX = phases.map((_, index) => left + index * (cardW + gap));

  phases.forEach((phase, index) => {
    const x = colX[index];
    parts.push(rect(x, cardY, cardW, cardH, { radius: 16, fill: "#ffffff", stroke: "#e2e8f0" }));
    parts.push(rect(x, cardY, cardW, headerH, { radius: 16, fill: phase.tint, stroke: "none" }));
    parts.push(rect(x, cardY + headerH - 16, cardW, 16, { radius: 0, fill: phase.tint, stroke: "none" }));
    parts.push(text(x + 24, cardY + 36, phase.label, { size: 18, weight: 700, fill: phase.accent }));
    parts.push(text(x + 24, cardY + 86, phase.summary[0], { size: 12.5, fill: "#64748b" }));
    parts.push(text(x + 24, cardY + 105, phase.summary[1], { size: 12.5, fill: "#64748b" }));

    const count = phase.boxes.length;
    const startY = count === 4 ? 259 : count === 2 ? 369 : 314;
    const boxX = x + 24;

    phase.boxes.forEach(([title, subtitle, human], boxIndex) => {
      const y = startY + boxIndex * 110;
      parts.push(stepBox(boxX, y, boxW, 68, title, subtitle, phase.accent, Boolean(human)));
      if (boxIndex < count - 1) {
        parts.push(arrow(boxX + boxW / 2, y + 68, boxX + boxW / 2, y + 110, { color: "#94a3b8" }));
      }
    });

    if (index < phases.length - 1) {
      const lastY = startY + (count - 1) * 110 + 34;
      const next = phases[index + 1];
      const nextStart = next.boxes.length === 4 ? 259 : next.boxes.length === 2 ? 369 : 314;
      const nextY = nextStart + 34;
      const startX = x + 24 + boxW;
      const midX = x + cardW + 15;
      const endX = colX[index + 1] + 24;
      parts.push(
        path(`M ${startX} ${lastY} H ${midX} V ${nextY} H ${endX}`, {
          color: "#94a3b8",
        }),
      );
    }
  });

  parts.push(text(left, 790, "说明：阶段内部箭头表示操作顺序；阶段之间按流程顺序推进。浅橙背景的步骤需要人工操作或确认。", { size: 13, fill: "#64748b" }));
  parts.push("</svg>");
  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// 02 系统能力架构
// ---------------------------------------------------------------------------

function statusPill(x, y, label, tone) {
  const tones = {
    done: { fill: "#dcfce7", text: "#15803d" },
    rule: { fill: "#fef3c7", text: "#b45309" },
    template: { fill: "#e2e8f0", text: "#475569" },
  };
  const color = tones[tone] ?? tones.template;
  const width = 16 + label.length * 10;
  return [
    rect(x, y, width, 20, { radius: 10, fill: color.fill, stroke: "none" }),
    text(x + 8, y + 14, label, { size: 10, weight: 500, fill: color.text }),
  ].join("\n");
}

function aiCard(x, y, width, height, title, subtitle, status, tone, accent) {
  return [
    rect(x, y, width, height, { radius: 10, fill: "#ffffff", stroke: "#dbe3ee" }),
    `<rect x="${x}" y="${y + 10}" width="4" height="${height - 20}" rx="2" fill="${accent}"/>`,
    text(x + 16, y + 27, title, { size: 13.5, weight: 600 }),
    text(x + 16, y + 48, subtitle, { size: 11, fill: "#64748b" }),
    statusPill(x + 16, y + 64, status, tone),
  ].join("\n");
}

function architectureSvg() {
  const W = 1500;
  const H = 1120;
  const left = 40;
  const bandW = 1420;
  const parts = [];

  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="投标作业系统能力架构">`);
  parts.push(defs());
  parts.push(rect(0, 0, W, H, { radius: 0, fill: "#f8fafc", stroke: "none" }));
  parts.push(text(left, 56, "投标作业系统 · 能力架构", { size: 30, weight: 700 }));
  parts.push(text(left, 86, "从上到下：谁在用 → 用来做什么 → AI 在哪些点接入 → 规则与模板怎么兜底 → 数据从哪里来。", { size: 14, fill: "#64748b" }));

  // Layer 1: users
  parts.push(text(left, 116, "使用者", { size: 15, weight: 600, fill: "#334155" }));
  parts.push(rect(left, 128, bandW, 112, { radius: 16, fill: "#ffffff", stroke: "#e2e8f0" }));
  const roles = [
    ["投标业务员", "找标、询价、报价、文件"],
    ["投标负责人", "审批、核价、把关"],
    ["业务管理员", "用户、技能、采集、配置"],
  ];
  roles.forEach(([title, subtitle], index) => {
    const x = 60 + index * 460;
    parts.push(moduleCard(x, 152, 440, 64, title, subtitle, "#64748b"));
  });

  // Layer 2: business apps
  parts.push(text(left, 278, "业务应用层", { size: 15, weight: 600, fill: "#334155" }));
  parts.push(rect(left, 290, bandW, 250, { radius: 16, fill: "#ffffff", stroke: "#e2e8f0" }));
  const apps = [
    ["标讯中心", "采集、筛选、详情、立项"],
    ["商机/项目", "阶段、需求行、门禁"],
    ["供应商", "档案、资质、黑名单"],
    ["询价与报价", "询价、录入、比价"],
    ["推荐与成本", "规则评分、AI 建议、成本卡"],
    ["文件与递交", "报价文件、标书、自检"],
    ["审批中心", "立项审批、最终核价"],
    ["技能管理", "5 类 Skill 版本与启用"],
    ["用户/日志/采集", "用户、留痕、采集记录"],
  ];
  apps.forEach(([title, subtitle], index) => {
    const col = index % 3;
    const row = Math.floor(index / 3);
    const x = 55 + col * 465;
    const y = 318 + row * 78;
    parts.push(moduleCard(x, y, 440, 64, title, subtitle, "#2563eb"));
  });

  // Layer 3: AI integration points
  parts.push(text(left, 578, "AI 接入层（5 个点）", { size: 15, weight: 600, fill: "#334155" }));
  parts.push(rect(left, 590, bandW, 160, { radius: 16, fill: "#ffffff", stroke: "#e2e8f0" }));
  const aiPoints = [
    ["招标内容识别划分", "分类、字段、需求行"],
    ["供应商匹配选择", "语义匹配、候选解释"],
    ["询价沟通清单生成", "确认要点与话术"],
    ["报价推荐", "推荐报价与风险"],
    ["报价文件和标书文件生成", "正文草稿、条款响应"],
  ];
  aiPoints.forEach(([title, subtitle], index) => {
    const x = 60 + index * 280;
    parts.push(moduleCard(x, 625, 260, 90, title, subtitle, "#2563eb"));
  });

  // Layer 4: rules & templates
  parts.push(text(left, 788, "规则与模板底座", { size: 15, weight: 600, fill: "#334155" }));
  parts.push(text(W - left, 788, "确定性计算，不由 AI 生成", { size: 12.5, fill: "#64748b", anchor: "end" }));
  parts.push(rect(left, 800, bandW, 100, { radius: 16, fill: "#ffffff", stroke: "#e2e8f0" }));
  const rules = [
    ["规则评分", "供应商与报价打分"],
    ["阶段门禁", "下一步能不能走"],
    ["合规自检", "7 项文件检查"],
    ["金额计算", "成本、税费、毛利"],
    ["文件模板", "报价单、标书模板"],
  ];
  rules.forEach(([title, subtitle], index) => {
    const x = 60 + index * 280;
    parts.push(moduleCard(x, 826, 260, 64, title, subtitle, "#0f766e"));
  });

  // Layer 5: data & integration
  parts.push(text(left, 938, "数据与集成层", { size: 15, weight: 600, fill: "#334155" }));
  parts.push(rect(left, 950, bandW, 110, { radius: 16, fill: "#ffffff", stroke: "#e2e8f0" }));
  const data = [
    ["标讯来源与采集", "政府采购、公共资源、企业平台"],
    ["文件与模板", "招标文件、报价单、生成文件"],
    ["业务数据", "商机、供应商、报价、成本"],
    ["操作日志", "全流程留痕与回查"],
  ];
  data.forEach(([title, subtitle], index) => {
    const x = 60 + index * 350;
    parts.push(moduleCard(x, 976, 330, 64, title, subtitle, "#94a3b8"));
  });

  // Support arrows
  const arrowXs = [400, 750, 1100];
  arrowXs.forEach((x) => {
    parts.push(arrow(x, 950, x, 904, { color: "#cbd5e1", dashed: true }));
    parts.push(arrow(x, 800, x, 754, { color: "#cbd5e1", dashed: true }));
    parts.push(arrow(x, 590, x, 544, { color: "#cbd5e1", dashed: true }));
    parts.push(arrow(x, 290, x, 244, { color: "#cbd5e1", dashed: true }));
  });

  parts.push(text(left, 1092, "AI 负责理解与生成；规则负责计算与校验；模板负责版式与固定内容。AI 不计算金额、不改变状态、不代替人签字。", { size: 12.5, fill: "#94a3b8" }));
  parts.push("</svg>");
  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// 03 AI / 规则 / 人
// ---------------------------------------------------------------------------

function responsibilitySvg() {
  const W = 1400;
  const H = 640;
  const parts = [];

  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="AI、规则与人的分工">`);
  parts.push(defs());
  parts.push(rect(0, 0, W, H, { radius: 0, fill: "#f8fafc", stroke: "none" }));
  parts.push(text(60, 56, "AI、规则、人：各自负责什么", { size: 30, weight: 700 }));
  parts.push(text(60, 86, "系统只做辅助：AI 给建议，规则做校验，人做决定。", { size: 14, fill: "#64748b" }));

  const columns = [
    {
      x: 60,
      tint: "#eff6ff",
      accent: "#2563eb",
      title: "AI 负责",
      subtitle: "读文件、理解信息、给建议",
      items: ["解析招标文件，提取字段", "理解需求与供应商能力，辅助匹配", "生成询价沟通清单", "给出报价综合建议", "起草标书正文与条款响应"],
      foot: "→ 给建议",
    },
    {
      x: 500,
      tint: "#f0fdf4",
      accent: "#16a34a",
      title: "规则负责",
      subtitle: "打分、校验、门禁、模板",
      items: ["供应商与报价规则评分", "阶段门禁与合规自检", "金额、税费、毛利计算", "报价 / 标书模板与版式"],
      foot: "→ 做校验",
    },
    {
      x: 940,
      tint: "#fff7ed",
      accent: "#ea580c",
      title: "人负责",
      subtitle: "关键动作由人确认",
      items: ["提交立项", "审批立项与最终核价", "采用推荐并定商", "确认递交与结果登记"],
      foot: "→ 做决定",
    },
  ];

  columns.forEach((column) => {
    parts.push(rect(column.x, 120, 400, 380, { radius: 16, fill: "#ffffff", stroke: "#e2e8f0" }));
    parts.push(rect(column.x, 120, 400, 64, { radius: 16, fill: column.tint, stroke: "none" }));
    parts.push(rect(column.x, 168, 400, 16, { radius: 0, fill: column.tint, stroke: "none" }));
    parts.push(text(column.x + 24, 150, column.title, { size: 18, weight: 700, fill: column.accent }));
    parts.push(text(column.x + 24, 172, column.subtitle, { size: 12, fill: "#64748b" }));

    column.items.forEach((item, index) => {
      const y = 226 + index * 46;
      parts.push(`<circle cx="${column.x + 28}" cy="${y - 5}" r="4" fill="${column.accent}" opacity="0.85"/>`);
      parts.push(text(column.x + 44, y, item, { size: 14, fill: "#334155" }));
    });

    parts.push(text(column.x + 200, 480, column.foot, { size: 14, weight: 600, fill: column.accent, anchor: "middle" }));
  });

  parts.push(rect(200, 548, 1000, 56, { radius: 28, fill: "#0f172a", stroke: "none" }));
  parts.push(text(700, 582, "AI 不替人拍板，规则不替人签字，金额由系统计算。", { size: 15, weight: 600, fill: "#ffffff", anchor: "middle" }));
  parts.push("</svg>");
  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// 04 单次调用模式
// ---------------------------------------------------------------------------

function singleCallSvg() {
  const W = 1600;
  const H = 600;
  const parts = [];

  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="单次调用模式">`);
  parts.push(defs());
  parts.push(rect(0, 0, W, H, { radius: 0, fill: "#f8fafc", stroke: "none" }));
  parts.push(text(50, 56, "模式 A：单次调用（其他 4 个扩展点）", { size: 30, weight: 700 }));
  parts.push(text(50, 86, "业务数据 + 当前 Skill → 一次 AI 调用 → 结果校验 → 人工确认", { size: 14, fill: "#64748b" }));

  parts.push(rect(1190, 44, 18, 16, { radius: 4, fill: "#fff7ed", stroke: "#f59e0b", strokeWidth: 1.6 }));
  parts.push(text(1216, 57, "Skill 作用", { size: 12.5, fill: "#c2410c" }));
  parts.push(rect(1320, 44, 18, 16, { radius: 4, fill: "#f0fdf4", stroke: "#86efac", strokeWidth: 1.6 }));
  parts.push(text(1346, 57, "人工确认", { size: 12.5, fill: "#15803d" }));

  const flowY = 300;
  const boxW = 180;
  const boxH = 96;
  const xs = [50, 270, 490, 710, 930, 1150, 1370];
  const steps = [
    ["业务动作", "识别 / 清单 / 推荐 / 文件", {}],
    ["读取本次数据", "项目、需求、报价、文件", {}],
    ["组装提示词", "系统指令 + Skill + 数据", { badge: "Skill" }],
    ["一次 AI 调用", "输出固定格式", {}],
    ["结构化结果", "字段 / 清单 / 建议", {}],
    ["规则校验与确认", "人工确认，不对可以改", { fill: "#f0fdf4", stroke: "#86efac", accent: "#16a34a", badge: "人工", badgeFill: "#16a34a" }],
    ["写回系统", "记录留痕", {}],
  ];

  steps.forEach(([title, subtitle, options], index) => {
    parts.push(flowCard(xs[index], flowY, boxW, boxH, title, subtitle, options));
    if (index < steps.length - 1) {
      parts.push(arrow(xs[index] + boxW, flowY + boxH / 2, xs[index] + boxW + 40, flowY + boxH / 2));
    }
  });

  // Skill panel above the prompt assembly step
  parts.push(rect(490, 140, 180, 110, { radius: 12, fill: "#fff7ed", stroke: "#f59e0b", strokeWidth: 1.6 }));
  parts.push(text(506, 168, "当前启用的 Skill", { size: 14, weight: 600, fill: "#c2410c" }));
  parts.push(text(506, 192, "规则 · 样例", { size: 11.5, fill: "#64748b" }));
  parts.push(text(506, 212, "模板 · 输出格式", { size: 11.5, fill: "#64748b" }));
  parts.push(text(506, 234, "由客户维护", { size: 10.5, fill: "#c2410c" }));
  parts.push(arrow(580, 250, 580, flowY, { color: "#f59e0b", width: 1.8 }));

  parts.push(text(50, 470, "Skill 决定这一次怎么答：角色、规则、样例、输出格式；结果按同一套规则校验。", { size: 13, fill: "#475569" }));
  parts.push(text(50, 500, "适用：招标识别、询价清单、报价推荐、文件生成。一次调用，快、稳、成本低。", { size: 13, fill: "#64748b" }));
  parts.push(text(50, 530, "为什么不用 Agent：结果边界清楚，不需要多步查资料。", { size: 12.5, fill: "#94a3b8" }));
  parts.push("</svg>");
  return parts.join("\n");
}

// ---------------------------------------------------------------------------
// 05 Agent + RAG 模式
// ---------------------------------------------------------------------------

function agentRagSvg() {
  const W = 1600;
  const H = 1000;
  const parts = [];

  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Agent 与 RAG 模式">`);
  parts.push(defs());
  parts.push(rect(0, 0, W, H, { radius: 0, fill: "#f8fafc", stroke: "none" }));
  parts.push(text(50, 56, "模式 B：Agent + RAG（只用于供应商匹配）", { size: 30, weight: 700 }));
  parts.push(text(50, 86, "Agent 自己决定查什么、查几次；RAG 把供应商历史、资质、价格、履约记录找出来", { size: 14, fill: "#64748b" }));

  // Legend
  parts.push(rect(980, 44, 18, 16, { radius: 4, fill: "#fff7ed", stroke: "#f59e0b", strokeWidth: 1.6 }));
  parts.push(text(1006, 57, "Skill 作用点", { size: 12.5, fill: "#c2410c" }));
  parts.push(rect(1110, 44, 18, 16, { radius: 4, fill: "#f0f9ff", stroke: "#7dd3fc", strokeWidth: 1.6 }));
  parts.push(text(1136, 57, "Agent 循环", { size: 12.5, fill: "#0369a1" }));
  parts.push(rect(1230, 44, 18, 16, { radius: 4, fill: "#f0fdf4", stroke: "#86efac", strokeWidth: 1.6 }));
  parts.push(text(1256, 57, "人工确认", { size: 12.5, fill: "#15803d" }));
  parts.push(rect(1350, 44, 18, 16, { radius: 4, fill: "#e0f2fe", stroke: "#7dd3fc", strokeWidth: 1.6 }));
  parts.push(text(1376, 57, "RAG 知识库", { size: 12.5, fill: "#0369a1" }));

  // Skill panel
  parts.push(rect(40, 150, 360, 430, { radius: 16, fill: "#fff7ed", stroke: "#f59e0b", strokeWidth: 1.6 }));
  parts.push(text(60, 184, "当前启用的 Skill", { size: 17, weight: 700, fill: "#c2410c" }));
  parts.push(text(60, 208, "供应商匹配专用", { size: 12, fill: "#64748b" }));
  const skillItems = [
    "品类字典 / 地区规则",
    "硬条件 / 评分权重",
    "正例 / 反例 / 风险偏好",
    "输出格式 / 推荐理由模板",
  ];
  skillItems.forEach((item, index) => {
    const y = 254 + index * 40;
    parts.push(`<circle cx="${62}" cy="${y - 5}" r="4" fill="#f59e0b"/>`);
    parts.push(text(76, y, item, { size: 12.5, fill: "#475569" }));
  });
  parts.push(text(60, 440, "在 4 个步骤起作用：", { size: 12, weight: 600, fill: "#c2410c" }));
  parts.push(text(60, 466, "理解任务 · 规划下一步", { size: 11.5, fill: "#64748b" }));
  parts.push(text(60, 490, "判断信息 · 生成理由", { size: 11.5, fill: "#64748b" }));
  parts.push(text(60, 528, "Skill 不是代码，是业务规则和样例。", { size: 10.5, fill: "#94a3b8" }));

  // Agent loop
  const loopX = 520;
  const loopW = 360;
  const loopH = 64;
  const ys = [150, 240, 330, 420, 510, 600, 690, 780];
  const loopSteps = [
    ["理解任务", "需求行、品类、地区、资质", { badge: "Skill" }],
    ["规划下一步", "还缺什么信息", { badge: "Skill" }],
    ["调用工具 / RAG 检索", "查供应商库、知识库", { fill: "#f0f9ff", stroke: "#bae6fd", accent: "#0284c7" }],
    ["读取结果", "档案、历史报价、履约、资质", { fill: "#f0f9ff", stroke: "#bae6fd", accent: "#0284c7" }],
    ["判断信息够不够", "够用就继续，不够再查", { badge: "Skill" }],
    ["生成候选与理由", "候选名单、匹配理由、缺失能力", { badge: "Skill" }],
    ["人工确认候选名单", "投标业务员勾选", { fill: "#f0fdf4", stroke: "#86efac", accent: "#16a34a", badge: "人工", badgeFill: "#16a34a" }],
    ["写回系统", "保存候选与理由", {}],
  ];

  loopSteps.forEach(([title, subtitle, options], index) => {
    parts.push(flowCard(loopX, ys[index], loopW, loopH, title, subtitle, options));
    if (index < loopSteps.length - 1) {
      parts.push(arrow(loopX + loopW / 2, ys[index] + loopH, loopX + loopW / 2, ys[index + 1], { color: "#7dd3fc" }));
    }
  });

  // Loop back from step 5 to step 2
  parts.push(path(`M ${loopX} ${ys[4] + 32} H 470 V ${ys[1] + 32} H ${loopX}`, { color: "#0284c7" }));
  parts.push(text(478, 400, "不够再查", { size: 10.5, fill: "#0284c7" }));
  parts.push(text(712, 590, "够了", { size: 10.5, fill: "#16a34a" }));

  // RAG panel
  parts.push(rect(1050, 300, 510, 300, { radius: 16, fill: "#f0f9ff", stroke: "#bae6fd", strokeWidth: 1.4 }));
  parts.push(text(1072, 334, "RAG 知识库", { size: 17, weight: 700, fill: "#0369a1" }));
  parts.push(text(1072, 358, "只查和当前项目相关的资料", { size: 12, fill: "#64748b" }));
  const ragItems = [
    "供应商档案 / 品类能力",
    "历史报价 / 成交记录",
    "履约评价 / 风险记录",
    "资质证书 / 有效期",
    "同类项目 / 历史选择",
  ];
  ragItems.forEach((item, index) => {
    const y = 398 + index * 34;
    parts.push(`<circle cx="${1074}" cy="${y - 5}" r="4" fill="#0284c7"/>`);
    parts.push(text(1088, y, item, { size: 12.5, fill: "#475569" }));
  });
  parts.push(text(1072, 584, "按需检索，不把整个库塞给模型", { size: 11, fill: "#64748b" }));

  parts.push(arrow(880, 350, 1050, 350, { color: "#0284c7" }));
  parts.push(text(900, 342, "查询", { size: 10.5, fill: "#0369a1" }));
  parts.push(arrow(1050, 380, 880, 380, { color: "#0284c7" }));
  parts.push(text(940, 372, "返回资料", { size: 10.5, fill: "#0369a1" }));

  parts.push(text(40, 900, "只给供应商匹配用：最多 3–5 轮，查到够用就停，避免无限循环。", { size: 13, fill: "#475569" }));
  parts.push(text(40, 930, "其他 4 个扩展点仍走单次调用；Agent 不是越多越好。", { size: 13, fill: "#94a3b8" }));
  parts.push("</svg>");
  return parts.join("\n");
}

await mkdir(outDir, { recursive: true });
await writeFile(join(outDir, "01-main-flow.svg"), mainFlowSvg());
await writeFile(join(outDir, "02-architecture.svg"), architectureSvg());
await writeFile(join(outDir, "03-ai-rule-human.svg"), responsibilitySvg());
await writeFile(join(outDir, "04-single-call.svg"), singleCallSvg());
await writeFile(join(outDir, "05-agent-rag.svg"), agentRagSvg());
console.log("generated diagrams in", outDir);
