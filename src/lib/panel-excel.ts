// Exportación de un panel a Excel con el formato de las hojas «Aurora Panels».
//
// Función pura sobre un libro de ExcelJS: no importa nada en ejecución, para
// poder cargarse en el navegador (import dinámico de exceljs) y probarse en Node.
//
// Todas las cantidades son FÓRMULAS vivas que cuelgan de las celdas del resumen
// (n.º de muestras, Vf y Vm de cada mix, µL de reactivos), con el resultado ya
// calculado guardado al lado para los visores que no recalculan.
//
// Corrige los errores de las hojas originales (sección 4.1 del encargo):
//   · «Por muestra» = Vf de su propio mix / dilución (nunca invertida).
//   · Cada celda de mix se calcula con el Vf de ESE mix.
//   · Las sumas por láser usan el mismo rango de filas en todas las columnas.
//
// Aspecto: como las hojas originales. Cada detector es una caja de borde grueso;
// láser, detector y fluorocromo van sobre el color del láser; los detectores sin
// usar y los mixes donde no va el anticuerpo, en gris; las celdas que se pueden
// tocar a mano (muestras, volúmenes, reactivos), en amarillo claro.
import type { Workbook, Worksheet, Cell, Border, Borders, Font } from "exceljs";
import type { Detector, Panel, PanelCalc, PanelRow } from "./panel-calc";

export interface ExcelDetector extends Detector {
  center_nm?: number | null;
  bandwidth_nm?: number | null;
}

export interface ExcelProduct {
  marker: string;
  fluorochrome: string | null;
  clone: string | null;
  host_target: string | null;
  isotype: string | null;
  vendor_name: string | null;
  catalog_number: string | null;
  format: string | null;
  /** Último precio en LabFlow (€), si lo hay */
  price: number | null;
}

export interface PanelExcelInput {
  panel: Panel;
  calc: PanelCalc;
  detectors: ExcelDetector[];
  /** Fluorocromos alternativos que se listan en cada detector (en gris) */
  alternatives: Map<string, string[]>;
  /** fluorochrome_id -> nombre */
  fluorName: Map<string, string>;
  /** product_id -> datos para la lista de la derecha */
  products: Map<string, ExcelProduct>;
  /** Solo los detectores y fluorocromos que usa el panel, sin la lista de alternativas */
  onlyUsed?: boolean;
}

// ------------------------------------------------------------------ estilo
/** Colores de láser de las hojas originales */
const FILL: Record<string, string> = {
  Violet: "FFCBAEF6",
  Blue: "FFBDD7EE",
  Red: "FFFFA9B7",
  UV: "FFD0CECE",
  YellowGreen: "FFC6E0B4",
};
const HEADER_FILL = "FFBFBFBF";
const UNUSED_FILL = "FFE4E4E4"; // detector vacío / mix donde no va el anticuerpo
const INPUT_FILL = "FFFFF2CC"; // celdas que se pueden cambiar a mano
const TOTAL_FILL = "FFEDEDED";
const ALT_TEXT = "FF595959"; // fluorocromos alternativos
const YELLOW = "FFFFFF00";
const RED = "FFFF0000";
const BLACK = "FF000000";
const medium: Partial<Border> = { style: "medium", color: { argb: BLACK } };
const thin: Partial<Border> = { style: "thin", color: { argb: BLACK } };
const BOX: Partial<Borders> = { top: medium, left: medium, bottom: medium, right: medium };
const GRID: Partial<Borders> = { top: thin, left: thin, bottom: thin, right: thin };

const solid = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });
const laserFill = (laser: string) => solid(FILL[laser] ?? HEADER_FILL);
const CENTER = { horizontal: "center" as const, vertical: "middle" as const, wrapText: true };

/** 1 -> A, 27 -> AA */
export const colLetter = (n: number): string => {
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};
const ref = (col: number, row: number, abs = false) => (abs ? `$${colLetter(col)}$${row}` : `${colLetter(col)}${row}`);

/** Nombre de hoja válido: sin []:*?/\ y con 31 caracteres como máximo. */
export const sheetName = (name: string): string =>
  (name.replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim() || "Panel").slice(0, 31);

/**
 * Decimales de los volúmenes de la hoja (µL). Tres, para que los volúmenes de
 * menos de 1 µL salgan exactos: 1:800 en 100 µL son 0,125 µL, no 0,13.
 */
const DECIMALS = 3;
const round = (v: number) => Math.round(v * 10 ** DECIMALS) / 10 ** DECIMALS;
/**
 * Fórmula de un volumen, redondeada en la propia fórmula y con formato General:
 * así un entero sale «1» y un decimal «0,125». El formato «0.##» dejaba la coma
 * colgando («1,») en los Excel que usan coma decimal.
 */
const formula = (cell: Cell, f: string, result: number) => {
  cell.value = { formula: `ROUND(${f},${DECIMALS})`, result: round(result) };
  cell.numFmt = "General";
};
/** Alto (en puntos) de una fila normal y de cada carácter de un rótulo girado 90°. */
const ROW_PT = 15;
const VERTICAL_CHAR_PT = 6.5;
/** Caracteres que caben por unidad de ancho de columna en la letra de las notas. */
const NOTE_CHARS_PER_WIDTH = 1.1;

interface Line {
  detector: string;
  fluor: string;
  used: boolean;
  /** Fila del panel que se escribe en esta línea */
  row?: PanelRow;
  /** Primera y última línea del bloque del detector (para combinar celdas) */
  blockStart: number;
  blockEnd: number;
  /** Si el detector tiene una sola fila, sus celdas se combinan a la altura del bloque */
  merged: boolean;
}

const HEADERS = ["Laser (nm)", "Primary Detector", "Fluorochrome", "Marker", "Dilución", "Por muestra"];
const LIST_HEADERS = [
  "Laser/Ex Filter", "Channel", "Em Filter", "Marker", "Color/Format", "Host/Target", "Isotype",
  "Clone", "Company", "Catalog", "Size", "List Price", "Qty",
];

/** Añade al libro una hoja con el panel. Devuelve la hoja. */
export const addPanelSheet = (wb: Workbook, input: PanelExcelInput): Worksheet => {
  const { panel, calc, fluorName, products } = input;
  const alternatives = input.onlyUsed ? new Map<string, string[]>() : input.alternatives;
  const detectors = [...input.detectors].sort((a, b) => a.sort_order - b.sort_order);
  // Un mix sin anticuerpos ni reactivos no se pinta (un panel solo de superficie no
  // lleva columnas CXCRc ni INTRA). Si están todos vacíos, se dejan todos.
  const inUse = calc.mixes.filter(
    (ms) =>
      panel.rows.some((r) => r.mix_ids.includes(ms.mix.id)) ||
      panel.reagents.some((g) => (g.ul_per_sample[ms.mix.id] ?? 0) > 0),
  );
  const mixSummaries = inUse.length > 0 ? inUse : calc.mixes;
  const mixes = mixSummaries.map((m) => m.mix);
  const M = mixes.length;
  const ws = wb.addWorksheet(sheetName([panel.name, panel.version].filter(Boolean).join(" ")));

  // Geometría: título, bloque izquierdo (primer láser), hueco, bloque derecho (resto), hueco, lista.
  const TITLE = 1;
  const HDR = 2; // fila de cabeceras
  const W = HEADERS.length + M; // columnas de un bloque
  const LEFT = 1;
  const RIGHT = W + 2;
  const LIST = 2 * (W + 1) + 1;
  const LABEL = LIST + LIST_HEADERS.length + 1;
  const C = { laser: 0, det: 1, fluor: 2, marker: 3, dil: 4, per: 5, mix: 6 };

  const lasers = calc.lasers;
  const laserNm = new Map(detectors.map((d) => [d.laser_name, d.laser_nm]));
  const rowsByDetector = new Map<string, PanelRow[]>();
  for (const r of [...panel.rows].sort((a, b) => a.sort_order - b.sort_order)) {
    const key = r.detector ?? "";
    rowsByDetector.set(key, [...(rowsByDetector.get(key) ?? []), r]);
  }
  const fluorOf = (r: PanelRow) => (r.fluorochrome_id && fluorName.get(r.fluorochrome_id)) || "";

  /** Líneas de un láser, empezando en la fila `first` de la hoja. */
  const linesFor = (laser: string, first: number): Line[] => {
    const out: Line[] = [];
    let at = first;
    for (const d of detectors.filter((x) => x.laser_name === laser)) {
      const rs = rowsByDetector.get(d.detector) ?? [];
      // Un canal sin marcador y sin fluorocromos que listar no aporta nada: no se pinta.
      if (rs.length === 0 && (alternatives.get(d.detector) ?? []).length === 0) continue;
      const usedNames = rs.map(fluorOf).filter(Boolean);
      const alts = (alternatives.get(d.detector) ?? []).filter((a) => !usedNames.includes(a));
      const block: Omit<Line, "blockStart" | "blockEnd">[] = [];
      if (rs.length <= 1) {
        // Un marcador (o ninguno): la lista de alternativas con el usado en negrita.
        const names = [...(alternatives.get(d.detector) ?? [])];
        if (usedNames[0] && !names.includes(usedNames[0])) names.unshift(usedNames[0]);
        if (names.length === 0) names.push("");
        names.forEach((name, i) =>
          block.push({ detector: d.detector, fluor: name, used: name !== "" && name === usedNames[0], row: i === 0 ? rs[0] : undefined, merged: true }),
        );
      } else {
        // Varios marcadores en el mismo detector: una línea por marcador, y después las alternativas.
        rs.forEach((r) => block.push({ detector: d.detector, fluor: fluorOf(r), used: true, row: r, merged: false }));
        alts.forEach((name) => block.push({ detector: d.detector, fluor: name, used: false, merged: false }));
      }
      block.forEach((b) => out.push({ ...b, blockStart: at, blockEnd: at + block.length - 1 }));
      at += block.length;
    }
    return out;
  };

  // --- dónde cae cada cosa (hace falta saberlo antes de escribir las fórmulas)
  const leftLaser = lasers[0];
  const leftFirst = HDR + 1;
  const leftLines = leftLaser ? linesFor(leftLaser, leftFirst) : [];
  const leftEnd = HDR + leftLines.length;

  const rightBlocks: { laser: string; header: number; lines: Line[]; first: number; last: number }[] = [];
  let cursor = HDR;
  for (const laser of lasers.slice(1)) {
    const lines = linesFor(laser, cursor + 1);
    rightBlocks.push({ laser, header: cursor, lines, first: cursor + 1, last: cursor + lines.length });
    if (lines.length > 0) cursor += lines.length + 2; // una fila en blanco entre láseres
  }
  const unplaced = rowsByDetector.get("") ?? [];
  let unplacedBlock: { header: number; first: number; last: number } | null = null;
  if (unplaced.length > 0) {
    unplacedBlock = { header: cursor, first: cursor + 1, last: cursor + unplaced.length };
    cursor += unplaced.length + 2;
  }

  // Resumen bajo el bloque izquierdo: etiqueta combinada en B:F y un valor por mix
  // justo debajo de la columna de ese mix.
  const labC1 = LEFT + C.det;
  const labC2 = LEFT + C.per;
  const mixCol = (i: number) => LEFT + C.mix + i;
  const lastMixCol = mixCol(Math.max(M, 1) - 1);
  let rr = leftEnd + 2;
  const rowSamples = rr++;
  const rowSurplus = rr++;
  // Excedente automático: buffer de más (el mayor entre un % y un mínimo), sin gastar anticuerpo
  const auto = panel.surplus_mode === "auto";
  const rowMinUl = auto ? rr++ : null;
  const rowN = rr++;
  rr++;
  const rowHead = rr++;
  const rowVf = rr++;
  const rowVm = rr++;
  const laserRows = new Map<string, number>();
  for (const l of lasers) laserRows.set(l, rr++);
  const rowUnplaced = unplacedBlock ? rr++ : null;
  const rowTotalAb = rr++;
  // Solo los reactivos que van dentro de algún mix; los demás salen como nota al pie.
  const reagentRows = panel.reagents
    .filter((g) => g.name.trim() && Object.values(g.ul_per_sample).some((v) => v > 0))
    .map((g) => ({ g, row: rr++ }));
  const rowReagents = rr++;
  const rowMixTotal = rr++;
  const rowExcess = auto ? rr++ : null;
  const rowBufName = rr++;
  const rowBuffer = rr++;

  const nCell = ref(mixCol(0), rowN, true); // «A preparar»
  const vfCell = (i: number) => ref(mixCol(i), rowVf, true);
  const vmCell = (i: number) => ref(mixCol(i), rowVm, true);

  // --------------------------------------------------------------- título
  const title = ws.getCell(TITLE, LEFT);
  title.value = [
    [panel.name, panel.version].filter(Boolean).join(" · "),
    panel.owner_name,
    panel.panel_date,
  ].filter(Boolean).join("   |   ");
  title.font = { bold: true, size: 14 };
  title.alignment = { vertical: "middle" };
  ws.mergeCells(TITLE, LEFT, TITLE, RIGHT + W - 1);
  ws.getRow(TITLE).height = 24;

  // ------------------------------------------------------------- bloques
  const writeHeader = (row: number, off: number) => {
    [...HEADERS, ...mixes.map((m) => m.code)].forEach((h, i) => {
      const c = ws.getCell(row, off + i);
      c.value = h;
      c.font = { bold: true, size: i <= C.fluor ? 9 : 11 };
      c.border = BOX;
      c.fill = solid(HEADER_FILL);
      c.alignment = CENTER;
    });
    ws.getRow(row).height = 30;
  };

  /** Marcador, dilución, por muestra y mixes de una línea (o de un bloque combinado). */
  const writeRowCells = (row: number, off: number, r: PanelRow | undefined, mergedTo: number | null) => {
    const vols = r ? calc.rows.get(r.id) ?? {} : {};
    const cells = Array.from({ length: W - C.marker }, (_, k) => ws.getCell(row, off + C.marker + k));
    for (const cell of cells) {
      cell.border = BOX;
      cell.alignment = CENTER;
      if (!r) cell.fill = solid(UNUSED_FILL);
    }
    if (r) {
      const [marker, dil, per] = cells;
      marker.value = r.marker;
      marker.font = { bold: true, size: 12 };
      if (r.highlight) marker.fill = solid(YELLOW);
      if (r.dilution) dil.value = r.dilution;
      const first = mixes.findIndex((m) => r.mix_ids.includes(m.id));
      if (first >= 0 && r.dilution) {
        formula(per, `${vfCell(first)}/${ref(off + C.dil, row)}`, mixes[first].final_volume_ul / r.dilution);
      }
      mixes.forEach((m, i) => {
        const cell = ws.getCell(row, off + C.mix + i);
        if (!r.mix_ids.includes(m.id)) cell.fill = solid(UNUSED_FILL);
        else if (r.dilution) {
          formula(cell, `${vfCell(i)}/${ref(off + C.dil, row)}*${nCell}`, vols[m.id]?.total ?? 0);
          cell.font = { bold: true };
        }
      });
    }
    if (mergedTo && mergedTo > row) cells.forEach((_, k) => ws.mergeCells(row, off + C.marker + k, mergedTo, off + C.marker + k));
  };

  const writeLines = (lines: Line[], off: number, laser: string) => {
    if (lines.length === 0) return;
    const first = lines[0].blockStart;
    const last = lines[lines.length - 1].blockEnd;
    const laserCell = ws.getCell(first, off + C.laser);
    const laserLabel = `${laser} (${laserNm.get(laser) ?? ""})`;
    laserCell.value = laserLabel;
    // El rótulo va girado: con pocas filas no cabe, así que se les da más alto.
    const rowPt = Math.ceil((laserLabel.length * VERTICAL_CHAR_PT + 8) / (last - first + 1));
    if (rowPt > ROW_PT) {
      for (let r = first; r <= last; r++) ws.getRow(r).height = Math.max(ws.getRow(r).height ?? 0, rowPt);
    }
    laserCell.font = { bold: true, size: 11 };
    laserCell.alignment = { textRotation: 90, horizontal: "center", vertical: "middle" };
    laserCell.fill = laserFill(laser);
    laserCell.border = BOX;
    if (last > first) ws.mergeCells(first, off + C.laser, last, off + C.laser);

    lines.forEach((ln, i) => {
      const row = first + i;
      // Fluorocromo: el detector entero va en una caja; dentro, sin rayas entre alternativas.
      const boxed = !ln.merged;
      const f = ws.getCell(row, off + C.fluor);
      f.value = ln.fluor;
      f.font = ln.used ? { bold: true, size: 10, color: { argb: BLACK } } : { size: 9, color: { argb: ALT_TEXT } };
      f.fill = laserFill(laser);
      f.alignment = { vertical: "middle", indent: 1 };
      f.border = {
        left: medium,
        right: medium,
        top: boxed || row === ln.blockStart ? medium : undefined,
        bottom: boxed || row === ln.blockEnd ? medium : undefined,
      };
      if (row === ln.blockStart) {
        const d = ws.getCell(row, off + C.det);
        d.value = ln.detector;
        d.font = { bold: true, size: 10 };
        d.alignment = CENTER;
        d.fill = laserFill(laser);
        d.border = BOX;
        if (ln.blockEnd > row) ws.mergeCells(row, off + C.det, ln.blockEnd, off + C.det);
      }
      if (ln.merged) {
        if (row === ln.blockStart) writeRowCells(row, off, ln.row, ln.blockEnd);
      } else {
        writeRowCells(row, off, ln.row, null);
      }
    });
  };

  if (leftLaser && leftLines.length > 0) {
    writeHeader(HDR, LEFT);
    writeLines(leftLines, LEFT, leftLaser);
  }
  for (const b of rightBlocks) {
    if (b.lines.length === 0) continue;
    writeHeader(b.header, RIGHT);
    writeLines(b.lines, RIGHT, b.laser);
  }
  if (unplacedBlock) {
    writeHeader(unplacedBlock.header, RIGHT);
    unplaced.forEach((r, i) => {
      const row = unplacedBlock!.first + i;
      const l = ws.getCell(row, RIGHT + C.laser);
      const d = ws.getCell(row, RIGHT + C.det);
      const f = ws.getCell(row, RIGHT + C.fluor);
      d.value = "Sin detector";
      f.value = fluorOf(r);
      for (const c of [l, d, f]) {
        c.font = { bold: true, size: 9 };
        c.fill = solid(HEADER_FILL);
        c.border = BOX;
        c.alignment = CENTER;
      }
      writeRowCells(row, RIGHT, r, null);
    });
  }

  // ------------------------------------------------------------- resumen
  interface Look {
    bold?: boolean;
    red?: boolean;
    fill?: string;
  }
  const fontOf = (k: Look): Partial<Font> => ({ bold: k.bold ?? false, color: { argb: k.red ? RED : BLACK } });
  /** Borde de una celda de una tabla que va de la fila `top` a la `bottom`. */
  const tableBorder = (row: number, top: number, bottom: number, leftEdge: boolean, rightEdge: boolean): Partial<Borders> => ({
    top: row === top ? medium : thin,
    bottom: row === bottom ? medium : thin,
    left: leftEdge ? medium : thin,
    right: rightEdge ? medium : thin,
  });
  const sumLabel = (row: number, text: string, top: number, bottom: number, k: Look = {}) => {
    const c = ws.getCell(row, labC1);
    c.value = text;
    c.font = fontOf(k);
    c.alignment = { vertical: "middle", indent: 1 };
    if (k.fill) c.fill = solid(k.fill);
    c.border = tableBorder(row, top, bottom, true, false);
    ws.mergeCells(row, labC1, row, labC2);
  };
  const sumValue = (row: number, i: number, top: number, bottom: number, k: Look = {}) => {
    const c = ws.getCell(row, mixCol(i));
    c.font = fontOf(k);
    c.alignment = CENTER;
    if (k.fill) c.fill = solid(k.fill);
    c.border = tableBorder(row, top, bottom, false, i === M - 1);
    return c;
  };
  /** Valor único del panel: ocupa todas las columnas de mix. */
  const wideValue = (row: number, top: number, bottom: number, k: Look = {}) => {
    const c = ws.getCell(row, mixCol(0));
    c.font = fontOf(k);
    c.alignment = CENTER;
    if (k.fill) c.fill = solid(k.fill);
    c.border = tableBorder(row, top, bottom, false, true);
    if (lastMixCol > mixCol(0)) ws.mergeCells(row, mixCol(0), row, lastMixCol);
    return c;
  };

  // Muestras
  const surplusPct = panel.surplus_mode === "percent";
  sumLabel(rowSamples, "Total Samples", rowSamples, rowN, { bold: true, fill: HEADER_FILL });
  wideValue(rowSamples, rowSamples, rowN, { bold: true, fill: INPUT_FILL }).value = panel.n_samples;
  sumLabel(rowSurplus, auto ? "Excedente con buffer (% del mix)" : surplusPct ? "Excedente (%)" : "Excedente (muestras de más)", rowSamples, rowN);
  if (rowMinUl) {
    sumLabel(rowMinUl, "Excedente mínimo por mix (µL)", rowSamples, rowN);
    wideValue(rowMinUl, rowSamples, rowN, { fill: INPUT_FILL }).value = calc.autoSurplus.minUl;
  }
  wideValue(rowSurplus, rowSamples, rowN, { fill: INPUT_FILL }).value = auto ? calc.autoSurplus.pct : panel.surplus_mode === "percent" || panel.surplus_mode === "extra" ? panel.surplus_value : 0;
  const nRaw = ref(mixCol(0), rowSamples, true);
  const surplus = ref(mixCol(0), rowSurplus, true);
  sumLabel(rowN, "Muestras a preparar", rowSamples, rowN, { bold: true, fill: TOTAL_FILL });
  formula(wideValue(rowN, rowSamples, rowN, { bold: true, fill: TOTAL_FILL }), auto ? nRaw : surplusPct ? `${nRaw}*(1+${surplus}/100)` : `${nRaw}+${surplus}`, calc.n);

  // Tabla por mix
  const T = rowHead;
  const B = rowBuffer;
  sumLabel(rowHead, "Volúmenes por mix (µL)", T, B, { bold: true, fill: HEADER_FILL });
  sumLabel(rowVf, "Volumen final de tinción, Vf (µL por muestra)", T, B);
  sumLabel(rowVm, "Volumen de mix que se añade, Vm (µL por muestra)", T, B);
  for (const l of lasers) sumLabel(laserRows.get(l)!, `Anticuerpos ${l === "Blue" ? "Blue/Green" : l}`, T, B, { fill: FILL[l] });
  if (rowUnplaced) sumLabel(rowUnplaced, "Anticuerpos sin detector", T, B);
  sumLabel(rowTotalAb, "Total Volume AB", T, B, { bold: true, fill: TOTAL_FILL });
  reagentRows.forEach(({ g, row }) => sumLabel(row, `${g.name} (µL por muestra)`, T, B));
  sumLabel(rowReagents, "Reactivos, total", T, B, { bold: true, fill: TOTAL_FILL });
  sumLabel(rowMixTotal, "Volumen total del mix (Vm × muestras)", T, B);
  sumLabel(rowBufName, "Buffer", T, B, { bold: true, red: true });
  sumLabel(rowBuffer, "Buffer a añadir", T, B, { bold: true, red: true });
  if (rowExcess) sumLabel(rowExcess, "Buffer de más, para que sobre mix", T, B);

  mixSummaries.forEach((ms, i) => {
    const head = sumValue(rowHead, i, T, B, { bold: true, fill: HEADER_FILL });
    head.value = ms.mix.label && ms.mix.label !== ms.mix.code ? `${ms.mix.code}\n${ms.mix.label}` : ms.mix.code;
    sumValue(rowVf, i, T, B, { fill: INPUT_FILL }).value = ms.mix.final_volume_ul;
    sumValue(rowVm, i, T, B, { fill: INPUT_FILL }).value = ms.mix.mix_volume_ul;

    const sumParts: string[] = [];
    for (const l of lasers) {
      const row = laserRows.get(l)!;
      const isLeft = l === leftLaser;
      const block = isLeft ? { first: leftFirst, last: leftEnd } : rightBlocks.find((b) => b.laser === l)!;
      const col = (isLeft ? LEFT : RIGHT) + C.mix + i;
      const cell = sumValue(row, i, T, B);
      if (block.last >= block.first) {
        formula(cell, `SUM(${ref(col, block.first)}:${ref(col, block.last)})`, ms.byLaser[l] ?? 0);
      } else cell.value = 0;
      sumParts.push(ref(mixCol(i), row));
    }
    if (rowUnplaced && unplacedBlock) {
      const col = RIGHT + C.mix + i;
      formula(sumValue(rowUnplaced, i, T, B), `SUM(${ref(col, unplacedBlock.first)}:${ref(col, unplacedBlock.last)})`, ms.byLaser["Sin detector"] ?? 0);
      sumParts.push(ref(mixCol(i), rowUnplaced));
    }
    const totalAb = sumValue(rowTotalAb, i, T, B, { bold: true, fill: TOTAL_FILL });
    if (sumParts.length > 0) formula(totalAb, `SUM(${sumParts[0]}:${sumParts[sumParts.length - 1]})`, ms.antibodies);
    else totalAb.value = 0;

    // Reactivos: µL por muestra (editable) y total del mix
    reagentRows.forEach(({ g, row }) => {
      sumValue(row, i, T, B, { fill: INPUT_FILL }).value = g.ul_per_sample[ms.mix.id] > 0 ? g.ul_per_sample[ms.mix.id] : 0;
    });
    const reagCell = sumValue(rowReagents, i, T, B, { bold: true, fill: TOTAL_FILL });
    if (reagentRows.length > 0) {
      formula(
        reagCell,
        `SUM(${ref(mixCol(i), reagentRows[0].row)}:${ref(mixCol(i), reagentRows[reagentRows.length - 1].row)})*${nCell}`,
        ms.reagents,
      );
    } else reagCell.value = 0;

    formula(sumValue(rowMixTotal, i, T, B), `${vmCell(i)}*${nCell}`, ms.mix.mix_volume_ul * calc.n);
    sumValue(rowBufName, i, T, B, { bold: true, red: true }).value = ms.mix.buffer_name;
    formula(
      sumValue(rowBuffer, i, T, B, { bold: true, red: true }),
      `${ref(mixCol(i), rowMixTotal)}-${ref(mixCol(i), rowTotalAb)}-${ref(mixCol(i), rowReagents)}${rowExcess ? `+${ref(mixCol(i), rowExcess)}` : ""}`,
      ms.buffer,
    );
    if (rowExcess) {
      formula(
        sumValue(rowExcess, i, T, B),
        `IF(${ref(mixCol(i), rowMixTotal)}>0,MAX(${ref(mixCol(i), rowMixTotal)}*${surplus}/100,${ref(mixCol(0), rowMinUl!, true)}),0)`,
        ms.excess,
      );
    }
  });
  ws.getRow(rowHead).height = 30;

  // Notas: leyenda y reactivos que van fuera de los mixes (viabilidad, bloqueo previo)
  let noteRow = B + 2;
  const noteWidth = [9, 21, 15, 9, 11].reduce((a, b) => a + b, 0) + 13 * Math.max(M, 1);
  const note = (text: string, fill?: string) => {
    const c = ws.getCell(noteRow, labC1);
    c.value = text;
    c.font = { italic: true, size: 10 };
    c.alignment = { vertical: "middle", indent: 1, wrapText: true };
    if (fill) c.fill = solid(fill);
    ws.mergeCells(noteRow, labC1, noteRow, lastMixCol);
    // Excel no ajusta solo el alto de una celda combinada: se calcula por líneas.
    const lines = text.split("\n").reduce((n, t) => n + Math.max(1, Math.ceil(t.length / (noteWidth * NOTE_CHARS_PER_WIDTH))), 0);
    ws.getRow(noteRow).height = Math.max(ROW_PT, lines * ROW_PT);
    noteRow++;
  };
  note("Celdas amarillas: se pueden cambiar; el resto se recalcula solo.", INPUT_FILL);
  if (auto) note("Excedente: no se gasta anticuerpo de más. Se añade buffer de más (el mayor entre el % y el mínimo), así que la dilución real baja un poco.");
  for (const g of panel.reagents) if (g.name.trim() && g.notes) note(`${g.name}: ${g.notes}`);
  if (panel.notes) note(panel.notes);

  // ---------------------------------------------------- lista de la derecha
  LIST_HEADERS.concat("").concat("Etiqueta").forEach((h, i) => {
    if (!h) return;
    const c = ws.getCell(HDR, LIST + i);
    c.value = h;
    c.font = { bold: true };
    c.border = GRID;
    c.fill = solid(HEADER_FILL);
    c.alignment = CENTER;
  });
  const detInfo = new Map(detectors.map((d) => [d.detector, d]));
  const listed = [...panel.rows].sort(
    (a, b) => (detInfo.get(a.detector ?? "")?.sort_order ?? 9999) - (detInfo.get(b.detector ?? "")?.sort_order ?? 9999) || a.sort_order - b.sort_order,
  );
  listed.forEach((r, i) => {
    const row = HDR + 1 + i;
    const d = r.detector ? detInfo.get(r.detector) : undefined;
    const p = r.product_id ? products.get(r.product_id) : undefined;
    const values: (string | number | null | undefined)[] = [
      d?.laser_nm,
      r.detector,
      d?.center_nm ?? null,
      r.marker,
      p?.fluorochrome ?? fluorOf(r),
      p?.host_target,
      p?.isotype,
      p?.clone,
      p ? p.vendor_name : "Por pedir",
      p?.catalog_number,
      p?.format,
      p?.price,
      1,
    ];
    values.forEach((v, k) => {
      const c = ws.getCell(row, LIST + k);
      if (v !== null && v !== undefined && v !== "") c.value = v;
      c.border = GRID;
      c.alignment = { vertical: "middle", horizontal: k <= 2 || k === 12 ? "center" : "left" };
      if (k <= 1 && d) c.fill = laserFill(d.laser_name);
      if (k === 3) c.font = { bold: true };
      if (k === 8 && !p) c.font = { italic: true, color: { argb: RED } };
    });
    if (p?.price != null) ws.getCell(row, LIST + 11).numFmt = '#,##0.00 "€"';
    // «Marcador Fluorocromo Clon». TRIM y & en vez de CONCAT: funciona igual en Excel antiguo y LibreOffice.
    const [mk, color, clone] = [LIST + 3, LIST + 4, LIST + 7].map((c) => ref(c, row));
    const lab = ws.getCell(row, LABEL);
    lab.value = {
      formula: `TRIM(${mk}&" "&${color}&" "&${clone})`,
      result: [r.marker, p?.fluorochrome ?? fluorOf(r), p?.clone].filter(Boolean).join(" "),
    };
    lab.border = GRID;
  });

  // ---------------------------------------------------------- anchos, etc.
  const widths = [5, 9, 21, 15, 9, 11, ...mixes.map(() => 13)];
  [LEFT, RIGHT].forEach((off) => widths.forEach((w, i) => (ws.getColumn(off + i).width = w)));
  ws.getColumn(RIGHT - 1).width = 3;
  ws.getColumn(LIST - 1).width = 3;
  [9, 9, 9, 14, 20, 20, 12, 14, 18, 14, 12, 11, 6].forEach((w, i) => (ws.getColumn(LIST + i).width = w));
  ws.getColumn(LABEL - 1).width = 3;
  ws.getColumn(LABEL).width = 34;
  ws.views = [{ state: "frozen", ySplit: HDR, showGridLines: false }];
  // Impresión: el panel y su resumen caben en UN folio A4 apaisado. La lista de la
  // derecha (pedidos y etiquetas) queda fuera del área de impresión.
  const lastRow = Math.max(noteRow - 1, leftEnd, unplacedBlock?.last ?? 0, ...rightBlocks.map((b) => b.last));
  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 1,
    horizontalCentered: true,
    margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    printArea: `A1:${colLetter(RIGHT + W - 1)}${lastRow}`,
  };
  return ws;
};

/** Nombre de archivo: «Panel 1. MBC2 phenotyping v4.xlsx» sin caracteres prohibidos. */
export const panelFileName = (panel: Pick<Panel, "name" | "version">): string =>
  `${[panel.name, panel.version].filter(Boolean).join(" ").replace(/[<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim() || "Panel"}.xlsx`;
