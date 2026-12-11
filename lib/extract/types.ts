/** 附件抽取统一结构：三条链路只负责产出这些数据，不做业务判断。 */
export interface RawTable {
  rows: string[][];
  sourceFile: string;
  tableIndex: number;
  page: number | null;
}

export interface RawFile {
  name: string;
  type: string;
  pages: number;
  text: string;
  tables: RawTable[];
  warnings: string[];
  error?: string | null;
}
