/**
 * 补录历史 crecgec 询价公告的标的明细：
 * - 对 files='[]' 的 crecgec 公告重新打开详情；
 * - 提取标的明细写入 parsedJson.requirements/fields；
 * - 生成「标的明细.pdf」并写回 files。
 *
 * 一次性脚本：npm run crawler:backfill
 */
import { chromium } from "@playwright/test";

import { prisma } from "../../lib/db";
import { stringifyJson } from "../../lib/json";
import { readParsed } from "../../lib/mappers";
import { extractLineItems } from "./extract";
import { generateItemsPdf } from "./items-pdf";
import path from "node:path";

async function main(): Promise<void> {
  const rows = await prisma.opportunity.findMany({
    where: { source: "crecgec", files: "[]" },
    orderBy: { id: "asc" },
  });
  if (rows.length === 0) {
    console.log("[crawler:backfill] 没有需要补录的公告");
    return;
  }

  const browser = await chromium.launch({
    headless: false,
    channel: "chrome",
    args: ["--disable-blink-features=AutomationControlled"],
  });
  const context = await browser.newContext({
    storageState: path.join(process.cwd(), ".data", "crecgec-state.json"),
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
  });
  const page = await context.newPage();

  for (const row of rows) {
    try {
      if (!row.sourceUrl) continue;
      await page.goto(row.sourceUrl, {
        waitUntil: "domcontentloaded",
        timeout: 60_000,
      });
      await page.waitForTimeout(6_000);
      const items = await extractLineItems(page);
      if (items.length === 0) {
        console.log(`[crawler:backfill] 跳过 ${row.title}：没有标的明细`);
        continue;
      }

      const generated = await generateItemsPdf({
        title: row.title,
        externalId: row.externalId ?? row.id.toString(),
        purchaser: row.purchaser,
        projectCode: row.projectCode,
        items,
      });

      const before = readParsed(row.parsedJson);
      const first = items[0];
      const totalQty = items.reduce((sum, item) => sum + (item.qty || 0), 0);
      const delivery = first.remark?.match(/交货期：([^；]+)/)?.[1] ?? null;
      const deliveryAddress =
        first.remark?.match(/送货地址：([^；]+)/)?.[1] ?? null;
      const missing = ["品类", "验收方式", "付款方式"];
      if (!first.spec) missing.push("规格要求");

      const parsed = {
        ...(before ?? { classification: "UNKNOWN", fields: {}, missing: [] }),
        classification: "SIMPLE" as const,
        classificationReason:
          "已从询价公告提取标的明细，品类与响应要求仍需人工确认",
        confidence: 0.6,
        model: "crecgec-scraper",
        parsedAt: new Date().toISOString(),
        fields: {
          ...(before?.fields ?? {}),
          projectLocation:
            before?.fields?.projectLocation ?? deliveryAddress ?? null,
          product: first.name,
          specification: first.spec || null,
          unit: first.unit,
          quantity: totalQty || 1,
          delivery,
        },
        missing,
        requirements: items.map((item) => ({
          lineNo: item.lineNo,
          name: item.name,
          spec: item.spec,
          unit: item.unit,
          qty: item.qty,
          unitPrice: null,
          amount: null,
          leadDays: null,
          remark: item.remark ?? null,
        })),
      };

      await prisma.$transaction([
        prisma.opportunity.update({
          where: { id: row.id },
          data: {
            files: stringifyJson([generated]),
            parsedJson: stringifyJson(parsed),
            parseConfidence: 0.6,
            parseModel: "crecgec-scraper",
            updatedAt: new Date(),
          },
        }),
        prisma.operationLog.create({
          data: {
            userName: "采集任务",
            action: "crawl.backfill_items",
            bizType: "OPPORTUNITY",
            bizId: row.id,
            summary: `补录标的明细并生成 PDF：${row.title}`,
            afterJson: stringifyJson({
              items: items.length,
              file: generated.path,
            }),
          },
        }),
      ]);

      const existingJob = await prisma.aiParseJob.findFirst({
        where: { opportunityId: row.id },
      });
      if (!existingJob) {
        await prisma.aiParseJob.create({
          data: { opportunityId: row.id, status: "PENDING" },
        });
      }

      console.log(
        `[crawler:backfill] ${row.title}：${items.length} 行，PDF ${generated.path}`,
      );
    } catch (error) {
      console.error(
        `[crawler:backfill] 失败 ${row.title}：`,
        error instanceof Error ? error.message : error,
      );
    }
  }

  await browser.close();
  await prisma.$disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
