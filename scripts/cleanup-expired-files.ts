/**
 * 清理已截止且未完成的标讯附件文件，释放磁盘空间。
 *
 * 清理范围：
 * - bidDeadline < 当前时间；
 * - stage 不属于已完成状态：SUBMITTED / WON / LOST；
 * - 删除 opportunity.files 和 opportunity.bidFiles 指向的物理文件；
 * - 清空数据库中的 files / bidFiles 引用，并记录 parsedJson.notice.filesCleanedAt。
 *
 * 用法：
 *   npm run cleanup:expired-files
 *   npm run cleanup:expired-files -- --dry-run
 */
import { prisma } from "../lib/db";
import { stringifyJson } from "../lib/json";
import {
  readFiles,
  readNoticeStatus,
  readParsed,
} from "../lib/mappers";
import { removeStorageFile, toStorageKey } from "../lib/storage";
import type { ParsedNotice } from "../lib/types";

const COMPLETED_STAGES = ["SUBMITTED", "WON", "LOST"];
const DRY_RUN = process.argv.includes("--dry-run");

async function main(): Promise<void> {
  const startedAt = new Date();
  const rows = await prisma.opportunity.findMany({
    where: {
      bidDeadline: { lt: startedAt },
      stage: { notIn: COMPLETED_STAGES },
      OR: [{ files: { not: "[]" } }, { bidFiles: { not: "[]" } }],
    },
    select: {
      id: true,
      title: true,
      stage: true,
      bidDeadline: true,
      files: true,
      bidFiles: true,
      parsedJson: true,
    },
    orderBy: { id: "asc" },
  });

  let cleanedRecords = 0;
  let deletedFiles = 0;
  let missingOrUnchanged = 0;
  let failed = 0;

  for (const row of rows) {
    const files = readFiles(row.files);
    const bidFiles = readFiles(row.bidFiles);
    if (files.length === 0 && bidFiles.length === 0) {
      missingOrUnchanged += 1;
      continue;
    }

    if (DRY_RUN) {
      console.log(
        `[cleanup:expired-files] DRY RUN #${row.id} ${row.stage} ${row.title}：待清理 ${files.length + bidFiles.length} 个文件`,
      );
      cleanedRecords += 1;
      deletedFiles += files.length + bidFiles.length;
      continue;
    }

    const keys = new Set<string>();
    for (const file of [...files, ...bidFiles]) {
      const key = toStorageKey(file.path);
      if (key) keys.add(key);
    }

    let deletedForRow = 0;
    for (const key of keys) {
      try {
        await removeStorageFile(key);
        deletedForRow += 1;
      } catch (error) {
        failed += 1;
        console.warn(
          `[cleanup:expired-files] 删除文件失败 #${row.id} ${key}`,
          error instanceof Error ? error.message : error,
        );
      }
    }

    const parsed = readParsed(row.parsedJson) ?? {
      classification: "UNKNOWN" as const,
      fields: {},
      missing: [],
    };
    const nextParsed: ParsedNotice = {
      ...parsed,
      notice: {
        ...(parsed.notice ?? { status: readNoticeStatus(row.parsedJson) }),
        filesCleanedAt: startedAt.toISOString(),
      },
    };

    await prisma.opportunity.update({
      where: { id: row.id },
      data: {
        files: "[]",
        bidFiles: "[]",
        parsedJson: stringifyJson(nextParsed),
        updatedAt: new Date(),
      },
    });

    cleanedRecords += 1;
    deletedFiles += deletedForRow;
    console.log(
      `[cleanup:expired-files] 已清理 #${row.id} ${row.stage} ${row.title}：${deletedForRow} 个文件`,
    );
  }

  console.log(
    `[cleanup:expired-files] 完成：扫描 ${rows.length} 条，清理 ${cleanedRecords} 条，删除 ${deletedFiles} 个文件，跳过 ${missingOrUnchanged} 条，失败 ${failed} 个${DRY_RUN ? "（DRY RUN）" : ""}`,
  );
}

main()
  .catch((error) => {
    console.error("[cleanup:expired-files] 执行失败", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect().catch(() => undefined);
  });
