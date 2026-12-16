// Cálculos del diseñador de paneles. Funciones puras: sin React ni Supabase.
//
// Tinción secuencial: cada mix se prepara aparte y se añade sobre el anterior.
// Por mix:
//   Vf = volumen final en el tubo cuando ese mix ya está añadido (p. ej. 100 µL:
//        50 de CXCRc a 37 °C y luego 50 de EXTRA encima). Sobre Vf se calcula
//        cada anticuerpo.
//   Vm = volumen del propio mix por muestra (p. ej. 50 µL).
//
//   anticuerpo por muestra (µL) = Vf DE SU PROPIO MIX / dilución
//   en el mix (µL)              = por muestra × n.º de muestras (con excedente)
//   buffer                      = Vm × n − (anticuerpos + reactivos del mix)
//
// Excedente automático (auto): en vez de calcular para n + 1, que gasta anticuerpo,
// se resta menos del buffer para que sobre mix: el mayor entre un % del volumen del
// mix y un mínimo en µL (con 2 muestras, un % solo no cubre el volumen muerto).
// No se gasta anticuerpo de más; a cambio queda un poco más diluido.
//
// Un anticuerpo puede ir en más de un mix (p. ej. CD4 en EXTRA e INTRA).
// Los reactivos (SB, suero, FcX) se dan en µL por muestra y por mix, porque
// dependen del panel (el SB, de cuántos Brilliant haya en cada mix).

export type SurplusMode = "none" | "percent" | "extra" | "auto";
/** Excedente automático: % del volumen del mix… */
export const AUTO_SURPLUS_PCT = 10;
/** …y mínimo en µL por mix. Se aplica el mayor. Valores de partida, sin validar en el laboratorio. */
export const AUTO_SURPLUS_MIN_UL = 20;
export const autoSurplusUl = (mixTotalUl: number): number =>
  mixTotalUl > 0 ? Math.max((mixTotalUl * AUTO_SURPLUS_PCT) / 100, AUTO_SURPLUS_MIN_UL) : 0;
export type ReagentKind = "blocking" | "buffer" | "viability" | "other";

export interface PanelMix {
  id: string;
  code: string;
  label: string;
  sort_order: number;
  final_volume_ul: number;
  mix_volume_ul: number;
  buffer_name: string;
}

export interface PanelRow {
  id: string;
  /** Mixes donde va este anticuerpo (normalmente uno; puede ser más) */
  mix_ids: string[];
  detector: string | null;
  marker: string;
  fluorochrome_id: string | null;
  product_id: string | null;
  dilution: number | null;
  highlight: boolean;
  notes: string | null;
  sort_order: number;
}

export interface PanelReagent {
  id: string;
  name: string;
  kind: ReagentKind;
  /** µL por muestra en cada mix: { [mix_id]: µL }. Vacío = no va en ningún mix. */
  ul_per_sample: Record<string, number>;
  /** Texto libre: «1:2000», «se añade antes», etc. */
  notes: string | null;
  sort_order: number;
}

export interface Panel {
  id: string | null;
  lab_id: string | null;
  cytometer_id: string;
  name: string;
  version: string | null;
  owner_name: string | null;
  panel_date: string;
  n_samples: number;
  surplus_mode: SurplusMode;
  surplus_value: number;
  notes: string | null;
  /** Tejido o tipo de muestra: de él dependen las diluciones */
  tissue?: string | null;
  /** Panel del que se copió */
  parent_panel_id?: string | null;
  /** Marca de la última vez que se guardó; sirve para detectar ediciones simultáneas */
  updated_at?: string | null;
  mixes: PanelMix[];
  rows: PanelRow[];
  reagents: PanelReagent[];
}

export interface Detector {
  detector: string;
  laser_nm: number;
  laser_name: string;
  sort_order: number;
}

/** Mixes por defecto de un panel nuevo. */
export const defaultMixes = (newId: () => string): PanelMix[] => [
  { id: newId(), code: "CXCRc", label: "CXCRc", sort_order: 0, final_volume_ul: 100, mix_volume_ul: 50, buffer_name: "FACS Buffer" },
  { id: newId(), code: "EXTRA", label: "Extracellular", sort_order: 1, final_volume_ul: 100, mix_volume_ul: 50, buffer_name: "FACS Buffer" },
  { id: newId(), code: "INTRA", label: "Intracellular", sort_order: 2, final_volume_ul: 100, mix_volume_ul: 100, buffer_name: "PERM Buffer" },
];

/** «v4» -> «v5»; «2» -> «3»; sin número -> añade «(copia)». */
export const bumpVersion = (version: string | null): string => {
  const v = (version ?? "").trim();
  const m = /^(.*?)(\d+)$/.exec(v);
  if (m) return `${m[1]}${Number(m[2]) + 1}`;
  return v ? `${v} (copia)` : "v2";
};

/**
 * Copia independiente de un panel: sin id (se guardará como panel nuevo), con
 * ids nuevos en mixes, filas y reactivos, y recordando de cuál viene.
 */
export const copyPanel = (src: Panel, newId: () => string, opts: { version?: string | null; name?: string } = {}): Panel => {
  const mixMap = new Map(src.mixes.map((m) => [m.id, newId()]));
  return {
    ...src,
    id: null,
    updated_at: null,
    parent_panel_id: src.id ?? src.parent_panel_id ?? null,
    name: opts.name ?? src.name,
    version: opts.version === undefined ? src.version : opts.version,
    mixes: src.mixes.map((m) => ({ ...m, id: mixMap.get(m.id)! })),
    rows: src.rows.map((r) => ({
      ...r,
      id: newId(),
      mix_ids: r.mix_ids.map((m) => mixMap.get(m)).filter((m): m is string => Boolean(m)),
    })),
    reagents: src.reagents.map((g) => ({
      ...g,
      id: newId(),
      ul_per_sample: Object.fromEntries(
        Object.entries(g.ul_per_sample).flatMap(([m, v]) => (mixMap.has(m) ? [[mixMap.get(m)!, v]] : [])),
      ),
    })),
  };
};

/** Número de muestras con el excedente aplicado. */
export const effectiveSamples = (p: Pick<Panel, "n_samples" | "surplus_mode" | "surplus_value">): number => {
  const n = Math.max(0, p.n_samples || 0);
  if (p.surplus_mode === "percent") return n * (1 + (p.surplus_value || 0) / 100);
  if (p.surplus_mode === "extra") return n + (p.surplus_value || 0);
  return n;
};

export interface LineVolume {
  /** µL por muestra */
  perSample: number;
  /** µL en el mix para todas las muestras */
  total: number;
}

/** Volúmenes de una fila o reactivo, por mix: { [mix_id]: {perSample, total} } */
export type VolumesByMix = Record<string, LineVolume>;

export interface MixSummary {
  mix: PanelMix;
  /** µL de anticuerpos por láser: { Violet: 140, Blue: 300, Red: 32 } */
  byLaser: Record<string, number>;
  antibodies: number;
  reagents: number;
  /** anticuerpos + reactivos */
  total: number;
  /** Vm × n */
  capacity: number;
  /** capacity − lo que se resta según el excedente (negativo si no cabe) */
  buffer: number;
  /** µL de buffer de más para que sobre mix (excedente automático) */
  excess: number;
  overflow: boolean;
}

export interface PanelCalc {
  n: number;
  rows: Map<string, VolumesByMix>;
  reagents: Map<string, VolumesByMix>;
  mixes: MixSummary[];
  /** Láseres presentes, en el orden del citómetro */
  lasers: string[];
  /** Parámetros del excedente automático (para el Excel) */
  autoSurplus: { pct: number; minUl: number };
}

export const calcPanel = (panel: Panel, detectors: Detector[]): PanelCalc => {
  const n = effectiveSamples(panel);
  const mixById = new Map(panel.mixes.map((m) => [m.id, m]));
  const laserOf = new Map(detectors.map((d) => [d.detector, d.laser_name]));
  const lasers = [...new Set([...detectors].sort((a, b) => a.sort_order - b.sort_order).map((d) => d.laser_name))];

  const rows = new Map<string, VolumesByMix>();
  const reagents = new Map<string, VolumesByMix>();
  const acc = new Map<string, { byLaser: Record<string, number>; antibodies: number; reagents: number }>(
    panel.mixes.map((m) => [m.id, { byLaser: {}, antibodies: 0, reagents: 0 }]),
  );

  for (const r of panel.rows) {
    const vols: VolumesByMix = {};
    if (r.dilution && r.dilution > 0) {
      const laser = (r.detector && laserOf.get(r.detector)) || "Sin detector";
      for (const mixId of new Set(r.mix_ids)) {
        const mix = mixById.get(mixId);
        if (!mix) continue;
        const perSample = mix.final_volume_ul / r.dilution;
        const total = perSample * n;
        vols[mixId] = { perSample, total };
        const a = acc.get(mixId)!;
        a.byLaser[laser] = (a.byLaser[laser] ?? 0) + total;
        a.antibodies += total;
      }
    }
    rows.set(r.id, vols);
  }
  for (const g of panel.reagents) {
    const vols: VolumesByMix = {};
    for (const [mixId, ul] of Object.entries(g.ul_per_sample)) {
      if (!mixById.has(mixId) || !(ul > 0)) continue;
      vols[mixId] = { perSample: ul, total: ul * n };
      acc.get(mixId)!.reagents += ul * n;
    }
    reagents.set(g.id, vols);
  }

  const mixes = [...panel.mixes]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((mix): MixSummary => {
      const a = acc.get(mix.id)!;
      const total = a.antibodies + a.reagents;
      const capacity = mix.mix_volume_ul * n;
      const subtracted = total - (panel.surplus_mode === "auto" ? autoSurplusUl(capacity) : 0);
      return {
        mix,
        byLaser: a.byLaser,
        antibodies: a.antibodies,
        reagents: a.reagents,
        total,
        capacity,
        buffer: capacity - subtracted,
        excess: total - subtracted,
        // Tolerancia: los redondeos en coma flotante no son un desbordamiento.
        overflow: subtracted - capacity > 1e-9,
      };
    });

  return { n, rows, reagents, mixes, lasers, autoSurplus: { pct: AUTO_SURPLUS_PCT, minUl: AUTO_SURPLUS_MIN_UL } };
};

// ------------------------------------------------------------------ avisos
export type WarningLevel = "error" | "warning";

export interface PanelWarning {
  level: WarningLevel;
  code:
    | "detector_duplicado"
    | "marcador_repetido"
    | "mix_desbordado"
    | "sin_stock"
    | "agotado"
    | "caducado"
    | "por_pedir"
    | "sin_dilucion"
    | "sin_mix"
    | "sin_detector"
    | "sb_recomendado"
    | "similitud";
  message: string;
  rowIds: string[];
}

export type RowStock = "ok" | "sin_vial" | "agotado" | "caducado";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export const panelWarnings = (
  panel: Panel,
  calc: PanelCalc,
  ctx: {
    /** product_id -> estado del stock */
    stock?: Map<string, RowStock>;
    /** alias de marcador normalizado -> canónico normalizado (CD183 -> CXCR3) */
    markerCanon?: (marker: string) => string;
    /** ¿La fila lleva un fluorocromo Brilliant (BV, BUV, BB)? Para recomendar SB. */
    isBrilliant?: (row: PanelRow) => boolean;
  } = {},
): PanelWarning[] => {
  const out: PanelWarning[] = [];
  const canon = ctx.markerCanon ?? norm;
  const label = (r: PanelRow) => r.marker || "(sin marcador)";

  const byDetector = new Map<string, PanelRow[]>();
  const byMarker = new Map<string, PanelRow[]>();
  for (const r of panel.rows) {
    if (r.detector) byDetector.set(r.detector, [...(byDetector.get(r.detector) ?? []), r]);
    const m = canon(r.marker);
    if (m) byMarker.set(m, [...(byMarker.get(m) ?? []), r]);
  }
  for (const [det, rs] of byDetector) {
    if (rs.length > 1) {
      out.push({
        level: "error",
        code: "detector_duplicado",
        message: `${det}: ${rs.map(label).join(" y ")} comparten detector primario.`,
        rowIds: rs.map((r) => r.id),
      });
    }
  }
  for (const rs of byMarker.values()) {
    if (rs.length > 1) {
      out.push({
        level: "warning",
        code: "marcador_repetido",
        message: `Marcador repetido: ${rs.map(label).join(", ")}.`,
        rowIds: rs.map((r) => r.id),
      });
    }
  }
  for (const m of calc.mixes) {
    if (m.overflow) {
      out.push({
        level: "error",
        code: "mix_desbordado",
        message: `${m.mix.code}: anticuerpos y reactivos suman ${fmtUl(m.total)} µL y solo caben ${fmtUl(m.capacity)} µL (${fmtUl(m.mix.mix_volume_ul)} µL por muestra).`,
        rowIds: panel.rows.filter((r) => r.mix_ids.includes(m.mix.id)).map((r) => r.id),
      });
    }
  }
  if (ctx.isBrilliant) {
    for (const m of calc.mixes) {
      const brilliant = panel.rows.filter((r) => r.mix_ids.includes(m.mix.id) && ctx.isBrilliant!(r));
      const hasSb = panel.reagents.some((g) => g.kind === "buffer" && (g.ul_per_sample[m.mix.id] ?? 0) > 0);
      if (brilliant.length >= SB_MIN_BRILLIANT && !hasSb) {
        out.push({
          level: "warning",
          code: "sb_recomendado",
          message: `${m.mix.code}: lleva ${brilliant.length} fluorocromos Brilliant y no tiene SB Staining Buffer.`,
          rowIds: [],
        });
      }
    }
  }
  for (const r of panel.rows) {
    if (!r.detector) out.push({ level: "warning", code: "sin_detector", message: `${label(r)}: sin detector asignado.`, rowIds: [r.id] });
    if (r.mix_ids.length === 0) out.push({ level: "warning", code: "sin_mix", message: `${label(r)}: sin mix asignado.`, rowIds: [r.id] });
    if (!r.dilution) out.push({ level: "warning", code: "sin_dilucion", message: `${label(r)}: sin dilución.`, rowIds: [r.id] });
    if (!r.product_id) {
      out.push({ level: "warning", code: "por_pedir", message: `${label(r)}: anticuerpo por pedir (no está en el inventario).`, rowIds: [r.id] });
      continue;
    }
    const s = ctx.stock?.get(r.product_id);
    if (s === "sin_vial") out.push({ level: "warning", code: "sin_stock", message: `${label(r)}: sin vial registrado.`, rowIds: [r.id] });
    if (s === "agotado") out.push({ level: "error", code: "agotado", message: `${label(r)}: agotado.`, rowIds: [r.id] });
    if (s === "caducado") out.push({ level: "error", code: "caducado", message: `${label(r)}: caducado.`, rowIds: [r.id] });
  }
  return out;
};

/** A partir de cuántos Brilliant en un mix se recomienda SB (criterio orientativo del laboratorio). */
export const SB_MIN_BRILLIANT = 3;
/** µL de SB por muestra que se ponen por defecto en un mix. */
export const SB_DEFAULT_UL = 5;

/** Polímeros «Brilliant» (BV, BUV, BB): los que piden Brilliant/SB Staining Buffer. */
export const isBrilliantDye = (fluorName: string | null | undefined): boolean =>
  /^(bv|buv|bb)\s?\d|^brilliant\s/i.test((fluorName ?? "").trim());

/** Decimales con los que se enseña un volumen: los de menos de 1 µL tienen que salir exactos (0,125, no 0,13). */
export const UL_DECIMALS = 3;

/** µL con hasta 3 decimales, sin ceros de relleno. */
export const fmtUl = (v: number | null | undefined): string =>
  v === null || v === undefined || !Number.isFinite(v)
    ? "—"
    : v.toLocaleString("es-ES", { maximumFractionDigits: UL_DECIMALS });

// --------------------------------------------------------------- diluciones
/** Dilución usada con un anticuerpo en otro panel guardado. */
export interface DilutionUse {
  dilution: number;
  tissue: string | null;
  panel: string;
  panel_id: string;
  updated_at: string;
}

const normTissue = (t: string | null | undefined) => (t ?? "").trim().toLowerCase();

/** El uso más reciente en el mismo tejido; si no hay, el más reciente a secas. */
export const pickDilutionUse = (uses: DilutionUse[], tissue: string | null, excludePanelId: string | null): DilutionUse | null => {
  const others = uses.filter((u) => u.panel_id !== excludePanelId).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const t = normTissue(tissue);
  return (t && others.find((u) => normTissue(u.tissue) === t)) || others[0] || null;
};

/**
 * Dilución que se propone al meter un anticuerpo en un panel: la del mismo
 * tejido en otro panel; si no hay, la de trabajo del producto; si tampoco, la
 * última usada en cualquier tejido.
 */
export const suggestDilution = (
  uses: DilutionUse[],
  tissue: string | null,
  excludePanelId: string | null,
  working: number | null,
): number | null => {
  const t = normTissue(tissue);
  const pick = pickDilutionUse(uses, tissue, excludePanelId);
  if (pick && t && normTissue(pick.tissue) === t) return pick.dilution;
  return working ?? pick?.dilution ?? null;
};
