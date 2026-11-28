// Inventario de anticuerpos de citometría: tipos y reglas de avisos/búsqueda.

export type VialStatus = "sealed" | "open" | "low" | "empty";

export const VIAL_STATUS_LABEL: Record<VialStatus, string> = {
  sealed: "Sin abrir",
  open: "Abierto",
  low: "Por acabarse",
  empty: "Agotado",
};

export interface Fluorochrome {
  id: string;
  name: string;
  verified: boolean;
}

export interface AbProduct {
  id: string;
  lab_id: string | null;
  marker: string;
  fluorochrome_id: string | null;
  clone: string | null;
  host_target: string | null;
  isotype: string | null;
  vendor_name: string | null;
  catalog_number: string | null;
  format: string | null;
  /** Dilución de trabajo 1:N (se guarda N) */
  working_dilution: number | null;
  titrated_on: string | null;
  titrated_by: string | null;
  notes: string | null;
  seeded: boolean;
  created_at: string;
  updated_at: string;
  fluorochromes: { name: string } | null;
}

export interface AbVial {
  id: string;
  product_id: string;
  sede_id: string | null;
  lot: string | null;
  received_at: string | null;
  expires_at: string | null;
  opened_at: string | null;
  location: string | null;
  status: VialStatus;
  request_id: string | null;
  request_item_id: string | null;
  notes: string | null;
  created_at: string;
}

/** Último precio de un producto, tomado de los pedidos de LabFlow. */
export interface AbLastPrice {
  product_id: string;
  unit_price: number;
  price_date: string;
  request_id: string;
}

export interface AbMarkerAlias {
  alias_norm: string;
  alias: string;
  marker: string;
}

export interface DetectorFluorochrome {
  detector: string;
  fluorochrome_id: string;
  verified: boolean;
  /** Se lista como alternativa del detector en el Excel del panel */
  show_in_sheet: boolean;
}

/** Misma normalización que ab_norm() en la base de datos. */
export const abNorm = (s: string | null | undefined): string =>
  (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Etiqueta por anticuerpo: «Marcador Fluorocromo Clon». */
export const abLabel = (p: Pick<AbProduct, "marker" | "clone" | "fluorochromes">): string =>
  [p.marker, p.fluorochromes?.name, p.clone].filter(Boolean).join(" ");

export const EXPIRY_WARNING_DAYS = 30;

const startOfToday = (now: Date) => new Date(now.getFullYear(), now.getMonth(), now.getDate());

/** Días hasta la caducidad (negativo = ya caducado); null si no hay fecha. */
export const daysToExpiry = (expiresAt: string | null, now = new Date()): number | null => {
  if (!expiresAt) return null;
  const [y, m, d] = expiresAt.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return null;
  const ms = new Date(y, m - 1, d).getTime() - startOfToday(now).getTime();
  return Math.round(ms / 86_400_000);
};

export type StockFlag =
  | "sin_vial"
  | "agotado"
  | "caducado"
  | "por_acabarse"
  | "caduca_pronto"
  | "ok";

export const STOCK_FLAG_LABEL: Record<StockFlag, string> = {
  sin_vial: "Sin vial registrado",
  agotado: "Agotado",
  caducado: "Caducado",
  por_acabarse: "Por acabarse",
  caduca_pronto: "Caduca pronto",
  ok: "En stock",
};

export interface ProductStock {
  /** Viales que no están agotados */
  vialsLive: AbVial[];
  /** Viales utilizables: no agotados y no caducados */
  vialsUsable: AbVial[];
  /** Avisos del producto, el más grave primero */
  flags: StockFlag[];
}

/** Resume el stock de un producto a partir de sus viales. */
export const summarizeStock = (vials: AbVial[], now = new Date()): ProductStock => {
  if (vials.length === 0) return { vialsLive: [], vialsUsable: [], flags: ["sin_vial"] };

  const vialsLive = vials.filter((v) => v.status !== "empty");
  if (vialsLive.length === 0) return { vialsLive, vialsUsable: [], flags: ["agotado"] };

  const vialsUsable = vialsLive.filter((v) => {
    const d = daysToExpiry(v.expires_at, now);
    return d === null || d >= 0;
  });
  if (vialsUsable.length === 0) return { vialsLive, vialsUsable, flags: ["caducado"] };

  const flags: StockFlag[] = [];
  if (vialsUsable.every((v) => v.status === "low")) flags.push("por_acabarse");
  if (vialsLive.length > vialsUsable.length) flags.push("caducado");
  if (
    vialsUsable.some((v) => {
      const d = daysToExpiry(v.expires_at, now);
      return d !== null && d <= EXPIRY_WARNING_DAYS;
    })
  ) {
    flags.push("caduca_pronto");
  }
  if (flags.length === 0) flags.push("ok");
  return { vialsLive, vialsUsable, flags };
};

/** Aviso de un vial concreto, para la lista de viales. */
export const vialFlag = (v: AbVial, now = new Date()): StockFlag => {
  if (v.status === "empty") return "agotado";
  const d = daysToExpiry(v.expires_at, now);
  if (d !== null && d < 0) return "caducado";
  if (v.status === "low") return "por_acabarse";
  if (d !== null && d <= EXPIRY_WARNING_DAYS) return "caduca_pronto";
  return "ok";
};

export interface SearchContext {
  aliases: AbMarkerAlias[];
  /** fluorochrome_id -> detector (V1, B14, R8…) */
  detectorByFluor: Map<string, string>;
}

/**
 * Búsqueda por marcador (con alias: CD183 = CXCR3), fluorocromo, clon,
 * casa, referencia o detector. Cada palabra de la consulta debe encajar en
 * algún campo.
 */
export const productMatches = (p: AbProduct, query: string, ctx: SearchContext): boolean => {
  const words = query.split(/\s+/).map(abNorm).filter(Boolean);
  if (words.length === 0) return true;

  const markerNorm = abNorm(p.marker);
  const markerAliases = ctx.aliases
    .filter((a) => abNorm(a.marker) === markerNorm || a.alias_norm === markerNorm)
    .flatMap((a) => [a.alias_norm, abNorm(a.marker)]);
  const detector = p.fluorochrome_id ? ctx.detectorByFluor.get(p.fluorochrome_id) : undefined;

  const haystack = [
    markerNorm,
    ...markerAliases,
    abNorm(p.fluorochromes?.name),
    abNorm(p.clone),
    abNorm(p.vendor_name),
    abNorm(p.catalog_number),
    abNorm(p.host_target),
    abNorm(detector),
  ].filter(Boolean);

  return words.every((w) => haystack.some((h) => (w.length <= 3 && /^[vbr]\d+$/.test(w) ? h === w : h.includes(w))));
};

/** "1:50" -> 50; vacío -> null; no válido -> undefined */
export const parseDilution = (text: string): number | null | undefined => {
  const t = text.trim();
  if (!t) return null;
  const m = /^(?:1\s*[:/]\s*)?(\d+(?:[.,]\d+)?)$/.exec(t);
  if (!m) return undefined;
  const n = Math.round(Number(m[1].replace(",", ".")));
  return n > 0 ? n : undefined;
};

export const formatDilution = (n: number | null): string => (n ? `1:${n}` : "—");
