import { randomUUID } from "node:crypto";

import { requireManager } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { stringifyJson } from "@/lib/json";
import {
  SkillPackageParseError,
  parseSkillFrontmatter,
  parseSkillZip,
  skillPackageToSummary,
  type ParsedSkillPackage,
} from "@/lib/skill-package";
import { analyzeSkillRules } from "@/lib/skill-rules";
import { isSkillType, skillTypeBySlug, skillTypeMeta } from "@/lib/skills";
import {
  removeStorageFile,
  safeFileName,
  writeStorageFile,
} from "@/lib/storage";
import { writeLog } from "@/lib/actions/log";

export const runtime = "nodejs";

const MAX_SKILL_FILE_SIZE = 10 * 1024 * 1024;

function errorResponse(message: string, status: number): Response {
  return Response.json({ ok: false, error: message }, { status });
}

/** 上传 Skill 文档（.md 或 .zip）：POST /api/skills/upload（multipart/form-data: file, type, actorId） */
export async function POST(request: Request): Promise<Response> {
  let storedKey: string | null = null;

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const type = formData.get("type");
    const sourcePage = formData.get("sourcePage");
    const actorId = formData.get("actorId");

    if (!isSkillType(type)) {
      return errorResponse("Skill 类型不合法", 400);
    }
    if (sourcePage !== null && sourcePage !== undefined) {
      const pageMeta = skillTypeBySlug(String(sourcePage));
      if (!pageMeta || pageMeta.type !== type) {
        return errorResponse("上传页面与 Skill 类型不匹配，请刷新页面后重试", 400);
      }
    }
    if (!(file instanceof File)) {
      return errorResponse("请选择要上传的 Skill 文档（.md）或 ZIP 包", 400);
    }
    const isMarkdown = /\.md$/i.test(file.name);
    const isZip = /\.zip$/i.test(file.name);
    if (!isMarkdown && !isZip) {
      return errorResponse("只支持 .md 文档或 .zip 格式的 Skill 包", 400);
    }
    if (file.size === 0) {
      return errorResponse("文件为空", 400);
    }
    if (file.size > MAX_SKILL_FILE_SIZE) {
      return errorResponse("Skill 文件不能超过 10MB", 413);
    }

    const guard = await requireManager(actorId);
    if (!guard.ok) {
      return errorResponse(guard.error, guard.code === "UNAUTHENTICATED" ? 401 : guard.code === "FORBIDDEN" ? 403 : 400);
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    let parsed: ParsedSkillPackage;
    let contentType: string;

    if (isMarkdown) {
      const markdown = buffer.toString("utf8");
      if (!markdown.trim()) {
        return errorResponse("Skill 文档内容为空", 400);
      }
      const frontmatter = parseSkillFrontmatter(markdown);
      const baseName = file.name.replace(/\.md$/i, "").replace(/^skill[-_]?/i, "").trim();
      parsed = {
        name: (frontmatter.name || baseName || "未命名 Skill").slice(0, 120),
        version: (frontmatter.version || "1.0.0").slice(0, 40),
        description: (
          frontmatter.description || "上传的 Skill 业务规则文档"
        ).slice(0, 500),
        manifestJson: stringifyJson({ source: "markdown", frontmatter }),
        files: [{ name: file.name, size: buffer.length }],
        markdown,
      };
      contentType = "text/markdown; charset=utf-8";
    } else {
      try {
        parsed = parseSkillZip(buffer, file.name);
      } catch (error) {
        const message =
          error instanceof SkillPackageParseError
            ? error.message
            : "ZIP 解析失败，请检查文件是否完整";
        return errorResponse(message, 400);
      }
      contentType = "application/zip";
    }

    const key = `skills/${type.toLowerCase()}/${Date.now()}-${randomUUID()}-${safeFileName(
      file.name,
      isMarkdown ? "skill.md" : "skill.zip",
    )}`;
    const stored = await writeStorageFile(key, buffer, { contentType });
    storedKey = stored.key;

    const analysis = parsed.markdown.trim()
      ? await analyzeSkillRules(parsed.markdown)
      : {
          rulesText: null,
          rulesModel: null,
          rulesError: "文档中没有可解析的 Markdown 内容",
          rulesParsedAt: new Date(),
        };

    const row = await prisma.skillPackage.create({
      data: {
        packageKey: `upload:${randomUUID()}`,
        type,
        name: parsed.name,
        version: parsed.version,
        description: parsed.description,
        fileName: file.name,
        filePath: stored.key,
        fileSize: stored.size,
        manifestJson: parsed.manifestJson,
        filesJson: stringifyJson(parsed.files),
        rulesText: analysis.rulesText,
        rulesModel: analysis.rulesModel,
        rulesParsedAt: analysis.rulesParsedAt,
        rulesError: analysis.rulesError,
        isBuiltin: false,
        isActive: false,
        uploadedBy: guard.actor.id,
        uploadedByName: guard.actor.displayName,
      },
    });

    await writeLog({
      userId: guard.actor.id,
      userName: guard.actor.displayName,
      action: "skill.upload",
      bizType: "SKILL",
      bizId: row.id,
      summary: `上传 Skill：${skillTypeMeta(type).shortLabel} · ${parsed.name} v${parsed.version}`,
      before: null,
      after: {
        type,
        typeLabel: skillTypeMeta(type).label,
        sourcePage: typeof sourcePage === "string" ? sourcePage : null,
        name: parsed.name,
        version: parsed.version,
        fileName: file.name,
        filePath: stored.key,
        fileSize: stored.size,
        entryCount: parsed.files.length,
        rulesModel: analysis.rulesModel,
        rulesChars: analysis.rulesText?.length ?? 0,
        rulesError: analysis.rulesError,
      },
    });

    return Response.json({
      ok: true,
      data: skillPackageToSummary(row),
    });
  } catch (error) {
    if (storedKey) {
      await removeStorageFile(storedKey).catch(() => undefined);
    }
    console.error("[api/skills/upload] 上传 Skill 失败", error);
    return errorResponse("Skill 上传失败，请稍后重试", 500);
  }
}
