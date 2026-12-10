declare module "pdf-parse/lib/pdf-parse.js" {
  interface PdfParseResult {
    text?: string;
    numpages?: number;
  }

  function pdf(buffer: Buffer): Promise<PdfParseResult>;
  export = pdf;
}
