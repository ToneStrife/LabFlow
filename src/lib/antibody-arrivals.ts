// Anticuerpos que han llegado en un pedido pero no están en el inventario de
// anticuerpos: o no existe el producto, o existe y no se registraron sus viales.
// Funciones puras: la consulta está en use-antibody-arrivals.ts.
import { abNorm, type AbApplication, type AbProduct, type AbVial, type Fluorochrome } from "@/lib/antibodies";

/** Una línea recibida en un albarán, con lo que hace falta para reconocerla. */
export interface ReceivedLine {
  /** id de received_items */
  id: string;
  quantity: number;
  request_item_id: string;
  request_id: string;
  /** Fecha del albarán (ISO) */
  received_at: string;
  product_name: string;
  catalog_number: string | null;
  brand: string | null;
  format: string | null;
  lab_id: string | null;
  sede_id: string | null;
}

/** Lo que se deduce del nombre comercial, para rellenar el alta. */
export interface ArrivalGuess {
  marker: string;
  fluorochrome: string;
  clone: string;
  application: AbApplication | null;
}

export interface Arrival {
  line: ReceivedLine;
  /** Producto del inventario con la misma referencia; null si aún no existe */
  product: AbProduct | null;
  guess: ArrivalGuess;
}

/** Margen para dar por registrado un vial añadido a mano cerca de la recepción. */
const MANUAL_VIAL_MARGIN_DAYS = 3;
const MAX_FLUOR_TOKENS = 4;

const clean = (name: string): string =>
  name
    .replace(/[™®©]/g, "")
    .replace(/Brilliant\s+Ultra\s*Violet/gi, "BUV")
    .replace(/Brilliant\s+Violet/gi, "BV")
    .replace(/Brilliant\s+Blue/gi, "BB")
    .replace(/Cyanine/gi, "Cy");

/**
 * Fluorocromo del catálogo nombrado en el producto. Compara por palabras
 * completas («PE» no sale de «Peroxidase») y se queda con el nombre más largo.
 */
export const guessFluorochrome = (productName: string, fluors: Pick<Fluorochrome, "name">[]): string => {
  const byNorm = new Map(fluors.map((f) => [abNorm(f.name), f.name]));
  const tokens = clean(productName).split(/[^A-Za-z0-9.]+/).filter(Boolean);
  let best = "";
  for (let i = 0; i < tokens.length; i++) {
    for (let n = 1; n <= MAX_FLUOR_TOKENS && i + n <= tokens.length; n++) {
      const hit = byNorm.get(abNorm(tokens.slice(i, i + n).join("")));
      if (hit && abNorm(hit).length > abNorm(best).length) best = hit;
    }
  }
  if (best) return best;
  // Familias con nombre regular que quizá aún no estén en el catálogo (RV828, BUV805…)
  return clean(productName).match(/\b(R[VBY]\d{3}|BU?V\d{3}|BB\d{3})\b/)?.[1] ?? "";
};

const SPECIES = "human|mouse|rat|rabbit|goat|hamster|humano|rat[oó]n|rata|conejo|cabra";

const firstPart = (s: string): string => s.split(/\s\(|[–,]/)[0].trim();

/** Marcador deducido del nombre comercial; cadena vacía si no se reconoce. */
export const guessMarker = (productName: string): string => {
  const name = clean(productName).trim();
  const beforeAntibody = name.match(/^(.+?)\s+(?:Monoclonal|Polyclonal|Recombinant)\s+Antibody/i)?.[1];
  if (beforeAntibody) return firstPart(beforeAntibody);
  const cd = name.match(/\b(CD\d+[A-Za-z]?(?:\/[A-Za-z0-9-]+)?)/)?.[1];
  if (cd) return cd;
  const afterSpecies = name.match(new RegExp(`anti[- ](?:(?:${SPECIES})\\/?)+\\s+(.+?)(?:\\s+antibody|$)`, "i"))?.[1];
  if (afterSpecies && /^[A-Za-z0-9]/.test(firstPart(afterSpecies))) return firstPart(afterSpecies);
  const ig = name.match(/\b(Ig[GAMDE]\d?)\b/)?.[1];
  if (ig) return ig;
  const anti = name.match(/\banti-([A-Za-z0-9-]+)/i)?.[1];
  return anti && !new RegExp(`^(?:${SPECIES})$`, "i").test(anti) ? anti : "";
};

/** Clon, si el nombre lo trae: «Antibody (AD2)» o «clone 12D10». */
export const guessClone = (productName: string): string =>
  productName.match(/\bclone:?\s*([A-Za-z0-9.-]+)/i)?.[1] ??
  productName.match(/Antibody\s*\(([A-Za-z0-9.-]+)\)/i)?.[1] ??
  "";

export const guessFromName = (productName: string, fluors: Pick<Fluorochrome, "name">[]): ArrivalGuess => {
  const fluorochrome = guessFluorochrome(productName, fluors);
  return {
    marker: guessMarker(productName),
    fluorochrome,
    clone: guessClone(productName),
    application: fluorochrome ? "flow" : /peroxidas|\bHRP\b/i.test(productName) ? "wb" : null,
  };
};

/** El nombre comercial parece el de un anticuerpo. */
export const looksLikeAntibody = (productName: string, fluors: Pick<Fluorochrome, "name">[]): boolean =>
  /anti[- ]|antibod|anticuerpo/i.test(productName) ||
  (/\b(CD\d+|Ig[GAMDE]\d?)\b/.test(productName) && guessFluorochrome(productName, fluors) !== "");

const day = (iso: string): number => new Date(iso.slice(0, 10)).getTime();

export interface FindArrivalsInput {
  lines: ReceivedLine[];
  products: AbProduct[];
  vials: AbVial[];
  fluors: Pick<Fluorochrome, "name">[];
  /** ids de received_items que el usuario ha descartado */
  ignored: ReadonlySet<string>;
  sedeActiva: string | null;
}

/** Líneas recibidas que son anticuerpos y no tienen viales registrados, de la más reciente a la más antigua. */
export const findArrivals = ({ lines, products, vials, fluors, ignored, sedeActiva }: FindArrivalsInput): Arrival[] => {
  const withVials = new Set(vials.map((v) => v.received_item_id).filter(Boolean));
  const itemsWithVials = new Set(vials.map((v) => v.request_item_id).filter(Boolean));
  const labs = new Set(products.map((p) => p.lab_id).filter(Boolean));
  const byCatalog = new Map<string, AbProduct[]>();
  for (const p of products) {
    const key = abNorm(p.catalog_number);
    if (key) byCatalog.set(key, [...(byCatalog.get(key) ?? []), p]);
  }
  const marginMs = MANUAL_VIAL_MARGIN_DAYS * 24 * 60 * 60 * 1000;
  const manualVialAfter = (productId: string, receivedAt: string): boolean =>
    vials.some(
      (v) =>
        v.product_id === productId &&
        !v.received_item_id &&
        v.received_at !== null &&
        day(v.received_at) >= day(receivedAt) - marginMs,
    );

  const out: Arrival[] = [];
  for (const line of lines) {
    if (line.quantity <= 0 || ignored.has(line.id)) continue;
    if (withVials.has(line.id) || itemsWithVials.has(line.request_item_id)) continue;
    if (sedeActiva && line.sede_id && line.sede_id !== sedeActiva) continue;
    // Con varios laboratorios, solo los que llevan inventario de anticuerpos
    if (labs.size > 0 && line.lab_id && !labs.has(line.lab_id)) continue;

    const key = abNorm(line.catalog_number);
    const product =
      (key ? byCatalog.get(key) ?? [] : []).find((p) => !p.lab_id || !line.lab_id || p.lab_id === line.lab_id) ?? null;
    if (product) {
      if (manualVialAfter(product.id, line.received_at)) continue;
    } else if (!looksLikeAntibody(line.product_name, fluors)) {
      continue;
    }
    out.push({ line, product, guess: guessFromName(line.product_name, fluors) });
  }
  return out.sort((a, b) => b.line.received_at.localeCompare(a.line.received_at));
};
