import { randomUUID } from "node:crypto";

import { requireManager } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { stringifyJson } from "@/lib/json";
import {
  SkillPackageParseError,
  parseSkillZip,
  skillPackageToSummary,
} from "@/lib/skill-package";
import { isSkillType, skillTypeMeta } from "@/lib/skills";
import {
  removeStorageFile,
  safeFileName,
  writeStorageFile,
} from "@/lib/storage";
import { writeLog } from "@/lib/actions/log";

export const runtime = "nodejs";

const MAX_SKILL_ZIP_SIZE = 10 * 1024 * 1024;

function errorResponse(message: string, status: number): Response {
  return Response.json({ ok: false, error: message }, { status });
}

/** 上传并解析 Skill ZIP：POST /api/skills/upload（multipart/form-data: file, type, actorId） */
export async function POST(request: Request): Promise<Response> {
  let storedKey: string | null = null;

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const type = formData.get("type");
    const actorId = formData.get("actorId");

    if (!isSkillType(type)) {
      return errorResponse("Skill 类型不合法", 400);
    }
    if (!(file instanceof File)) {
      return errorResponse("请选择要上传的 ZIP 文件", 400);
    }
    if (!/\.zip$/i.test(file.name)) {
      return errorResponse("只支持 .zip 格式的 Skill 包", 400);
    }
    if (file.size === 0) {
      return errorResponse("ZIP 文件为空", 400);
    }
    if (file.size > MAX_SKILL_ZIP_SIZE) {
      return errorResponse("Skill ZIP 不能超过 10MB", 413);
    }

    const guard = await requireManager(actorId);
    if (!guard.ok) {
      return errorResponse(guard.error, guard.code === "FORBIDDEN" ? 403 : 400);
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    let parsed;
    try {
      parsed = parseSkillZip(buffer, file.name);
    } catch (error) {
      const message =
        error instanceof SkillPackageParseError
          ? error.message
          : "ZIP 解析失败，请检查文件是否完整";
      return errorResponse(message, 400);
    }

    const key = `skills/${type.toLowerCase()}/${Date.now()}-${randomUUID()}-${safeFileName(
      file.name,
      "skill.zip",
    )}`;
    const stored = await writeStorageFile(key, buffer, {
      contentType: "application/zip",
    });
    storedKey = stored.key;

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
        name: parsed.name,
        version: parsed.version,
        fileName: file.name,
        filePath: stored.key,
        fileSize: stored.size,
        entryCount: parsed.files.length,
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
