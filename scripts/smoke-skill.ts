/**
 * Skill ZIP 解析冒烟：manifest.json / SKILL.md frontmatter / 兜底。
 * 用法：npx tsx scripts/smoke-skill.ts
 */
import AdmZip from "adm-zip";

import { parseSkillZip } from "../lib/skill-package";

function assertOrThrow(condition: boolean, message: string): void {
  if (!condition) throw new Error(`[smoke-skill] 失败：${message}`);
}

function buildZip(files: Record<string, string>): Buffer {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(files)) {
    zip.addFile(name, Buffer.from(content, "utf8"));
  }
  return zip.toBuffer();
}

function main(): void {
  const manifestZip = buildZip({
    "manifest.json": JSON.stringify({
      name: "报价推荐增强版",
      version: "2.1.0",
      description: "在规则评分基础上增加供应商履约风险分析。",
    }),
    "prompts/quote.md": "# prompt",
  });
  const fromManifest = parseSkillZip(manifestZip, "quote-skill.zip");
  assertOrThrow(fromManifest.name === "报价推荐增强版", "应读取 manifest.name");
  assertOrThrow(fromManifest.version === "2.1.0", "应读取 manifest.version");
  assertOrThrow(fromManifest.files.length === 2, "应记录 2 个文件");
  console.log(
    `[smoke-skill] manifest 解析：${fromManifest.name} v${fromManifest.version}，${fromManifest.files.length} 个文件`,
  );

  const skillMdZip = buildZip({
    "my-skill/SKILL.md": `---\nname: 询价清单增强版\ndescription: >\n  生成更细的询价确认项。\n  覆盖包装与运输责任。\nversion: 1.4.2\n---\n# Skill`,
  });
  const fromSkillMd = parseSkillZip(skillMdZip, "inquiry.zip");
  assertOrThrow(fromSkillMd.name === "询价清单增强版", "应读取 SKILL.md name");
  assertOrThrow(fromSkillMd.version === "1.4.2", "应读取 SKILL.md version");
  assertOrThrow(
    fromSkillMd.description.includes("包装与运输责任"),
    "应读取多行 description",
  );
  console.log(
    `[smoke-skill] SKILL.md 解析：${fromSkillMd.name} v${fromSkillMd.version}`,
  );

  const plainZip = buildZip({ "README.md": "no metadata" });
  const fallback = parseSkillZip(plainZip, "供应商匹配-v3.zip");
  assertOrThrow(fallback.version === "1.0.0", "无版本时应回退 1.0.0");
  assertOrThrow(fallback.name.length > 0, "无名称时应使用文件名兜底");
  console.log(`[smoke-skill] 兜底解析：${fallback.name} v${fallback.version}`);

  console.log("[smoke-skill] 全部通过");
}

try {
  main();
} catch (error) {
  console.error(error);
  process.exit(1);
}
