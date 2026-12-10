// Importación del perfil espectral de un fluorocromo que no está en el visor
// público de Cytek (p. ej. la familia Real de BD). Dos vías:
//
//   · Por detector: la firma tal cual, un valor por canal (V1, V2… R8). Es el
//     formato del CSV de Cytek y el del control de referencia de SpectroFlo.
//   · Por longitud de onda: espectros de excitación y emisión en nm (FPbase,
//     visor de BD) convertidos a los detectores del citómetro. Es una
//     ESTIMACIÓN: sirve para diseñar antes de tener el reactivo.
//
// Todo son funciones puras; guardar en la base de datos es cosa del hook.

import type { Signature } from "./spectral";

export interface ImportDetector {
  detector: string;
  laser_nm: number;
  center_nm?: number | null;
  bandwidth_nm?: number | null;
}

export interface ParsedSignature {
  signature: Signature;
  /** Detector de pico entre los del citómetro; null si la firma no toca ninguno. */
  peakDetector: string | null;
  /** Láseres que lo excitan, del que más al que menos. */
  excitationLasers: number[];
  warnings: string[];
}

export type ImportResult = { ok: true; value: ParsedSignature } | { ok: false; error: string };

/** Prefijo de la fuente de una firma estimada: así se distingue de una medida. */
export const ESTIMATED_SOURCE_PREFIX = "Estimada";
export const isEstimatedSource = (source: string | null | undefined): boolean =>
  !!source && source.startsWith(ESTIMATED_SOURCE_PREFIX);

const today = () => new Date().toISOString().slice(0, 10);
export const detectorSource = () => `Importada por detector (${today()})`;
export const wavelengthSource = () => `${ESTIMATED_SOURCE_PREFIX} desde espectro en nm (${today()})`;

/** Láser de cada familia de detectores del Aurora cuando el citómetro no la tiene. */
const FAMILY_LASER_NM: Record<string, number> = { UV: 355, V: 405, B: 488, YG: 561, R: 640 };
const DETECTOR_NAME = /^(UV|YG|V|B|R)(\d{1,2})$/;
/** Por debajo de esto (% del pico) un láser no cuenta como excitación. */
const MIN_LASER_SHARE = 5;
/** Media anchura supuesta para el primer y el último detector de un láser. */
const EDGE_HALF_WIDTH_NM = 15;
const MAX_SIGNATURE_VALUE = 100;

const fail = (error: string): ImportResult => ({ ok: false, error });

/** «V1-A», « v1 », «V01» -> «V1»; null si no es un detector. */
export const normalizeDetectorName = (raw: string): string | null => {
  const m = DETECTOR_NAME.exec(raw.trim().toUpperCase().replace(/[\s_]*-?[\s_]*[AH]$/, "").replace(/\s+/g, ""));
  return m ? `${m[1]}${Number(m[2])}` : null;
};

const pickSeparator = (text: string): string => (text.includes("\t") ? "\t" : text.includes(";") ? ";" : ",");

/** Parte un CSV sencillo en celdas, respetando comillas. */
const splitRows = (text: string): string[][] => {
  const sep = pickSeparator(text);
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const cells: string[] = [];
      let cur = "";
      let quoted = false;
      for (const ch of line) {
        if (ch === '"') quoted = !quoted;
        else if (ch === sep && !quoted) {
          cells.push(cur.trim());
          cur = "";
        } else cur += ch;
      }
      return [...cells, cur.trim()];
    });
};

/** «63%», «63,5», « 0.4 » -> número; null si no lo es. La coma solo es decimal si no separa celdas. */
const toNumber = (raw: string, commaIsDecimal: boolean): number | null => {
  const t = raw.replace(/%/g, "").trim();
  if (!t) return null;
  const n = Number(commaIsDecimal ? t.replace(",", ".") : t);
  return Number.isFinite(n) ? n : null;
};

const round1 = (x: number) => Math.round(x * 10) / 10;

/** Escala al 100 % del pico, quita ceros y negativos (ruido de redondeo). */
const normalize = (raw: Map<string, number>): Signature => {
  const max = Math.max(0, ...raw.values());
  if (max <= 0) return {};
  const out: Signature = {};
  for (const [det, v] of raw) {
    const scaled = round1((v / max) * MAX_SIGNATURE_VALUE);
    if (scaled > 0) out[det] = scaled;
  }
  return out;
};

const laserOfDetector = (det: string, byName: Map<string, ImportDetector>): number | null => {
  const known = byName.get(det);
  if (known) return known.laser_nm;
  const family = DETECTOR_NAME.exec(det)?.[1];
  return family ? FAMILY_LASER_NM[family] ?? null : null;
};

const summarize = (signature: Signature, detectors: readonly ImportDetector[], warnings: string[]): ImportResult => {
  const byName = new Map(detectors.map((d) => [d.detector, d]));
  const inCytometer = Object.entries(signature).filter(([det]) => byName.has(det));
  if (inCytometer.length === 0) return fail("La firma no tiene señal en ningún detector de este citómetro.");
  const peakDetector = inCytometer.reduce((best, cur) => (cur[1] > best[1] ? cur : best))[0];
  const byLaser = new Map<number, number>();
  for (const [det, v] of Object.entries(signature)) {
    const laser = laserOfDetector(det, byName);
    if (laser !== null) byLaser.set(laser, Math.max(byLaser.get(laser) ?? 0, v));
  }
  const excitationLasers = [...byLaser.entries()]
    .filter(([, v]) => v >= MIN_LASER_SHARE)
    .sort((a, b) => b[1] - a[1])
    .map(([laser]) => laser);
  return { ok: true, value: { signature, peakDetector, excitationLasers, warnings } };
};

/**
 * Firma por detector. Acepta dos disposiciones:
 *   · en filas, como el CSV de Cytek: una cabecera con los detectores y una fila de valores
 *     (si hay varias, la que se llame como `fluorName`);
 *   · en columnas: una línea por detector, «V1; 63».
 */
export const parseDetectorSignature = (text: string, detectors: readonly ImportDetector[], fluorName?: string): ImportResult => {
  const rows = splitRows(text);
  if (rows.length === 0) return fail("Pega la firma o elige un archivo.");
  const commaIsDecimal = pickSeparator(text) !== ",";
  const warnings: string[] = [];
  const raw = new Map<string, number>();
  const unknown: string[] = [];

  const headerIdx = rows.findIndex((r) => r.filter((c) => normalizeDetectorName(c)).length >= 3);
  if (headerIdx >= 0) {
    const header = rows[headerIdx];
    const dataRows = rows.slice(headerIdx + 1).filter((r) => r.slice(1).some((c) => toNumber(c, commaIsDecimal) !== null));
    if (dataRows.length === 0) return fail("Hay cabecera de detectores pero ninguna fila de valores debajo.");
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const wanted = fluorName ? dataRows.find((r) => norm(r[0]) === norm(fluorName)) : undefined;
    if (!wanted && dataRows.length > 1) {
      return fail(
        `El archivo trae ${dataRows.length} fluorocromos y ninguno se llama «${fluorName ?? ""}». Deja solo la fila que quieras importar.`,
      );
    }
    const row = wanted ?? dataRows[0];
    const rowName = row[0]?.trim();
    if (!wanted && fluorName && rowName && toNumber(rowName, commaIsDecimal) === null) {
      warnings.push(`La fila se llama «${rowName}», no «${fluorName}»: comprueba que es el fluorocromo correcto.`);
    }
    header.forEach((cell, i) => {
      const det = normalizeDetectorName(cell);
      const v = toNumber(row[i] ?? "", commaIsDecimal);
      // Con área y altura (V1-A, V1-H) vale la primera columna de cada detector.
      if (det && v !== null && !raw.has(det)) raw.set(det, v);
    });
  } else {
    for (const r of rows) {
      const det = normalizeDetectorName(r[0] ?? "");
      const v = toNumber(r[1] ?? "", commaIsDecimal);
      if (det && v !== null) raw.set(det, v);
      else if (r[0] && v !== null) unknown.push(r[0]);
    }
  }

  if (raw.size === 0) return fail("No se reconoce ningún detector. Se esperan nombres como V1, B3 o R8 con su valor.");
  if (unknown.length > 0) warnings.push(`Líneas ignoradas por no ser detectores: ${unknown.length} (${unknown.slice(0, 3).join(", ")}).`);
  const known = new Set(detectors.map((d) => d.detector));
  const missing = detectors.filter((d) => !raw.has(d.detector)).length;
  if (missing > 0) warnings.push(`Faltan ${missing} de los ${detectors.length} detectores del citómetro: se toman como 0.`);
  const extra = [...raw.keys()].filter((d) => !known.has(d)).length;
  if (extra > 0) warnings.push(`${extra} detectores no son de este citómetro: se guardan pero aquí no se usan.`);
  return summarize(normalize(raw), detectors, warnings);
};

interface SpectrumPoint {
  nm: number;
  ex: number | null;
  em: number | null;
}

/** Valor del espectro en `nm` por interpolación lineal; 0 fuera del rango medido. */
const valueAt = (points: readonly { nm: number; v: number }[], nm: number): number => {
  if (points.length === 0 || nm < points[0].nm || nm > points[points.length - 1].nm) return 0;
  const hi = points.findIndex((p) => p.nm >= nm);
  if (hi <= 0) return points[0].v;
  const a = points[hi - 1];
  const b = points[hi];
  return b.nm === a.nm ? b.v : a.v + ((b.v - a.v) * (nm - a.nm)) / (b.nm - a.nm);
};

/** Media del espectro en la banda [lo, hi], muestreada cada nanómetro. */
const bandMean = (points: readonly { nm: number; v: number }[], lo: number, hi: number): number => {
  let sum = 0;
  let n = 0;
  for (let nm = Math.ceil(lo); nm <= Math.floor(hi); nm++) {
    sum += Math.max(0, valueAt(points, nm));
    n++;
  }
  return n === 0 ? 0 : sum / n;
};

/**
 * Banda de cada detector: su ancho si se conoce; si no, hasta la mitad de camino
 * con los detectores vecinos del mismo láser (en el Aurora las bandas son contiguas).
 */
export const detectorBands = (detectors: readonly ImportDetector[]): Map<string, { lo: number; hi: number }> => {
  const out = new Map<string, { lo: number; hi: number }>();
  const lasers = new Set(detectors.map((d) => d.laser_nm));
  for (const laser of lasers) {
    const sameLaser = detectors
      .filter((d) => d.laser_nm === laser && typeof d.center_nm === "number")
      .sort((a, b) => a.center_nm! - b.center_nm!);
    sameLaser.forEach((d, i) => {
      const c = d.center_nm!;
      if (d.bandwidth_nm) {
        out.set(d.detector, { lo: c - d.bandwidth_nm / 2, hi: c + d.bandwidth_nm / 2 });
        return;
      }
      const prev = sameLaser[i - 1]?.center_nm;
      const next = sameLaser[i + 1]?.center_nm;
      out.set(d.detector, {
        lo: typeof prev === "number" ? (prev + c) / 2 : c - EDGE_HALF_WIDTH_NM,
        hi: typeof next === "number" ? (c + next) / 2 : c + EDGE_HALF_WIDTH_NM,
      });
    });
  }
  return out;
};

export interface WavelengthSpectrum {
  points: SpectrumPoint[];
  hasExcitation: boolean;
}

/**
 * Lee un CSV «longitud de onda, excitación, emisión». Las columnas se reconocen
 * por la cabecera (ex/abs, em); sin cabecera, dos columnas son nm y emisión, y
 * tres son nm, excitación y emisión.
 */
export const parseWavelengthSpectrum = (text: string): { ok: true; value: WavelengthSpectrum } | { ok: false; error: string } => {
  const rows = splitRows(text);
  if (rows.length === 0) return { ok: false, error: "Pega el espectro o elige un archivo." };
  const commaIsDecimal = pickSeparator(text) !== ",";
  const firstIsHeader = toNumber(rows[0][0] ?? "", commaIsDecimal) === null;
  const header = firstIsHeader ? rows[0].map((c) => c.toLowerCase()) : [];
  const width = Math.max(...rows.map((r) => r.length));
  let exCol = header.findIndex((c, i) => i > 0 && /\b(ex|exc|excitation|excitaci[oó]n|abs|absorption)\b/.test(c));
  let emCol = header.findIndex((c, i) => i > 0 && /\b(em|emission|emisi[oó]n)\b/.test(c));
  if (emCol < 0 && exCol < 0) {
    emCol = width >= 3 ? 2 : 1;
    exCol = width >= 3 ? 1 : -1;
  }
  if (emCol < 0) return { ok: false, error: "No se encuentra la columna de emisión. Ponle «em» o «emission» en la cabecera." };

  const points: SpectrumPoint[] = [];
  for (const r of rows.slice(firstIsHeader ? 1 : 0)) {
    const nm = toNumber(r[0] ?? "", commaIsDecimal);
    if (nm === null) continue;
    points.push({
      nm,
      ex: exCol >= 0 ? toNumber(r[exCol] ?? "", commaIsDecimal) : null,
      em: toNumber(r[emCol] ?? "", commaIsDecimal),
    });
  }
  const withEm = points.filter((p) => p.em !== null);
  if (withEm.length < 5) return { ok: false, error: "Hacen falta al menos 5 puntos de emisión (longitud de onda y valor)." };
  if (withEm.some((p) => p.nm < 200 || p.nm > 1100)) {
    return { ok: false, error: "La primera columna no parecen longitudes de onda en nm (se esperan valores entre 200 y 1100)." };
  }
  points.sort((a, b) => a.nm - b.nm);
  return { ok: true, value: { points, hasExcitation: points.filter((p) => p.ex !== null).length >= 5 } };
};

/**
 * Firma ESTIMADA a partir de los espectros en nm: en cada detector, lo que emite
 * en su banda por lo bien que lo excita su láser. Sin espectro de excitación hay
 * que decir qué láseres lo excitan (`lasers`), y todos cuentan por igual.
 */
export const estimateSignature = (
  spectrum: WavelengthSpectrum,
  detectors: readonly ImportDetector[],
  lasers: readonly number[] = [],
): ImportResult => {
  const em = spectrum.points.filter((p) => p.em !== null).map((p) => ({ nm: p.nm, v: p.em! }));
  const ex = spectrum.points.filter((p) => p.ex !== null).map((p) => ({ nm: p.nm, v: p.ex! }));
  const warnings: string[] = ["Firma estimada con los filtros del citómetro: sustitúyela por la medida cuando tengas el control de referencia."];
  const exMax = Math.max(0, ...ex.map((p) => p.v));

  let efficiency: (laserNm: number) => number;
  if (spectrum.hasExcitation && exMax > 0) {
    efficiency = (laserNm) => Math.max(0, valueAt(ex, laserNm)) / exMax;
  } else {
    if (lasers.length === 0) return fail("El archivo no trae espectro de excitación: marca qué láseres excitan este fluorocromo.");
    warnings.push("Sin espectro de excitación: los láseres marcados cuentan todos por igual.");
    efficiency = (laserNm) => (lasers.includes(laserNm) ? 1 : 0);
  }

  const bands = detectorBands(detectors);
  const withoutBand = detectors.filter((d) => !bands.has(d.detector)).length;
  if (withoutBand > 0) warnings.push(`${withoutBand} detectores no tienen longitud de onda central y quedan fuera.`);
  const raw = new Map<string, number>();
  for (const d of detectors) {
    const band = bands.get(d.detector);
    if (band) raw.set(d.detector, efficiency(d.laser_nm) * bandMean(em, band.lo, band.hi));
  }
  const signature = normalize(raw);
  if (Object.keys(signature).length === 0) {
    return fail("Con estos espectros no sale señal en ningún detector: revisa que la emisión y los láseres sean los de este fluorocromo.");
  }
  return summarize(signature, detectors, warnings);
};
