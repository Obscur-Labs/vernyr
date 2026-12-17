import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { bad } from './crm';

/** Opens an uploaded .xlsx. ExcelJS stops on cell comments written by some other programs, so a file it refuses is tried once more without its comments. */
export async function readWorkbook(file: Buffer) {
  const open = async (b: Buffer) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(b as unknown as ArrayBuffer); return wb; };
  try { return await open(file); } catch { /* tried again below */ }
  try {
    const zip = await JSZip.loadAsync(file);
    for (const rels of zip.file(/^xl\/worksheets\/_rels\/.+\.rels$/)) {
      zip.file(rels.name, (await rels.async('string')).replace(/<Relationship\s[^>]*\/(?:comments|vmlDrawing)"[^>]*\/>/g, ''));
    }
    return await open(await zip.generateAsync({ type: 'nodebuffer' }));
  } catch { throw bad('This file cannot be read. Save it in Excel as .xlsx and try again.'); }
}
