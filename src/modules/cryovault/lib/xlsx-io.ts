/**
 * Leer y escribir hojas de cálculo del módulo CryoVault con exceljs, que ya
 * usa LabFlow (paneles). CryoVault usaba SheetJS; aquí no se añade otra librería.
 *
 * exceljs se carga bajo demanda: pesa y solo hace falta al importar o exportar.
 * No lee el formato antiguo .xls; se admiten .xlsx y .csv.
 */

async function cargarExcelJs() {
  const mod = await import('exceljs');
  return (mod as { default?: typeof import('exceljs') }).default ?? mod;
}

function textoDeCelda(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('result' in o) return textoDeCelda(o.result);
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join('');
    if ('text' in o) return String(o.text ?? '');
    return '';
  }
  return String(v);
}

/** CSV con separador coma o punto y coma (el Excel en español usa el segundo). */
function parseCsv(texto: string): string[][] {
  // Quita la marca BOM que Excel pone al principio de algunos CSV.
  const limpio = texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
  const primeraLinea = limpio.split(/\r?\n/, 1)[0] ?? '';
  const sep = (primeraLinea.match(/;/g)?.length ?? 0) > (primeraLinea.match(/,/g)?.length ?? 0) ? ';' : ',';

  const filas: string[][] = [];
  let fila: string[] = [];
  let celda = '';
  let entreComillas = false;

  for (let i = 0; i < limpio.length; i++) {
    const c = limpio[i];
    if (entreComillas) {
      if (c === '"' && limpio[i + 1] === '"') { celda += '"'; i++; }
      else if (c === '"') entreComillas = false;
      else celda += c;
    } else if (c === '"') {
      entreComillas = true;
    } else if (c === sep) {
      fila.push(celda); celda = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && limpio[i + 1] === '\n') i++;
      fila.push(celda); celda = '';
      filas.push(fila); fila = [];
    } else {
      celda += c;
    }
  }
  if (celda !== '' || fila.length) { fila.push(celda); filas.push(fila); }
  return filas;
}

/** Primera hoja (o el CSV) como filas con las cabeceras en minúsculas y sin espacios. */
export async function readSheetRows(file: File): Promise<Record<string, string>[]> {
  const nombre = file.name.toLowerCase();
  let filas: string[][];

  if (nombre.endsWith('.csv')) {
    filas = parseCsv(await file.text());
  } else if (nombre.endsWith('.xlsx')) {
    const ExcelJS = await cargarExcelJs();
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(await file.arrayBuffer());
    const hoja = libro.worksheets[0];
    filas = [];
    if (hoja) {
      for (let r = 1; r <= hoja.rowCount; r++) {
        const fila = hoja.getRow(r);
        const valores: string[] = [];
        for (let c = 1; c <= hoja.columnCount; c++) valores.push(textoDeCelda(fila.getCell(c).value));
        filas.push(valores);
      }
    }
  } else {
    throw new Error('Formato no admitido: usa .xlsx o .csv');
  }

  if (!filas.length) return [];
  const cabecera = filas[0].map((h) => h.trim().toLowerCase());
  return filas
    .slice(1)
    .filter((f) => f.some((c) => c.trim() !== ''))
    .map((f) => Object.fromEntries(cabecera.map((h, i) => [h, (f[i] ?? '').toString()])));
}

/** Un libro de una sola hoja, con cabecera sacada de las claves de la primera fila. */
export async function buildXlsxBlob(
  hoja: string,
  filas: Record<string, unknown>[],
  anchos: number[] = [],
): Promise<Blob> {
  const ExcelJS = await cargarExcelJs();
  const libro = new ExcelJS.Workbook();
  const ws = libro.addWorksheet(hoja);
  const claves = Object.keys(filas[0] ?? {});
  ws.columns = claves.map((k, i) => ({ header: k, key: k, width: anchos[i] ?? 14 }));
  ws.getRow(1).font = { bold: true };
  for (const f of filas) ws.addRow(f);
  const buf = await libro.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
