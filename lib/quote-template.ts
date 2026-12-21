import type { QuoteTemplate } from "@prisma/client";

import { storageUrl } from "./storage";
import type { QuoteTemplateItem } from "./types";

export function mapQuoteTemplate(row: QuoteTemplate): QuoteTemplateItem {
  return {
    id: row.id.toString(),
    name: row.name,
    description: row.description,
    fileName: row.fileName,
    filePath: row.filePath,
    fileUrl: storageUrl(row.filePath),
    fileSize: row.fileSize,
    uploadedByName: row.uploadedByName,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
