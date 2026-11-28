// Importación de anticuerpos desde una hoja de cálculo (Excel o CSV).
//
// Funciones puras: reciben la tabla ya leída (filas de celdas) y devuelven las
// filas interpretadas, con sus errores. La lectura del archivo y el guardado
// viven fuera, para poder probar esto en Node.
import { AB_APPLICATIONS, parseDilution, type AbApplication } from "./antibodies";

/** Minúsculas, sin acentos y sin nada que no sea letra o número. */
export const normText = (s: unknown): string =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

export type ImportField =
  | "marker" | "conjugate" | "clone" | "host_species" | "host_target" | "isotype" | "reactivity" | "applications"
  | "vendor_name" | "catalog_number" | "format" | "working_dilution" | "notes"
  | "box" | "lot" | "expires_at" | "location" | "units";

/** Campos que se reconocen, con el nombre de columna de la plantilla y sus sinónimos. */
export const IMPORT_FIELDS: { key: ImportField; label: string; synonyms: string[] }[] = [
  { key: "marker", label: "Marcador", synonyms: ["marker", "antigeno", "antigen", "diana", "target", "especificidad", "specificity", "anticuerpo", "antibody", "nombre", "name"] },
  { key: "conjugate", label: "Conjugado", synonyms: ["fluorocromo", "fluorochrome", "fluor", "fluoroforo", "conjugate", "conjugacion", "color", "colorformat", "label"] },
  { key: "clone", label: "Clon", synonyms: ["clone"] },
  { key: "host_species", label: "Huésped", synonyms: ["host", "hostspecies", "especiehuesped", "origen", "raisedin", "hechoen"] },
  { key: "host_target", label: "Huésped/Diana", synonyms: ["hosttarget"] },
  { key: "isotype", label: "Isotipo", synonyms: ["isotype"] },
  { key: "reactivity", label: "Especie", synonyms: ["especies", "reactividad", "reactivity", "species", "speciesreactivity", "targetspecies", "reacciona"] },
  { key: "applications", label: "Técnicas", synonyms: ["tecnica", "aplicacion", "aplicaciones", "application", "applications", "uso", "usos"] },
  { key: "vendor_name", label: "Casa", synonyms: ["casacomercial", "marca", "proveedor", "company", "vendor", "brand", "fabricante", "supplier"] },
  { key: "catalog_number", label: "Referencia", synonyms: ["ref", "catalogo", "catalog", "catalognumber", "cat", "catno", "catnumber", "numerodecatalogo", "codigo", "sku"] },
  { key: "format", label: "Formato", synonyms: ["size", "tamano", "presentacion", "volumen"] },
  { key: "working_dilution", label: "Dilución", synonyms: ["dilution", "diluciondetrabajo", "workingdilution", "titulo"] },
  { key: "notes", label: "Notas", synonyms: ["notes", "comentarios", "observaciones", "comments"] },
  { key: "box", label: "Caja", synonyms: ["box", "cajas", "ncaja", "numerodecaja"] },
  { key: "lot", label: "Lote", synonyms: ["lot", "lotnumber", "numerodelote", "batch"] },
  { key: "expires_at", label: "Caducidad", synonyms: ["caduca", "expiry", "expiration", "expirationdate", "expirydate", "fechadecaducidad", "exp"] },
  { key: "location", label: "Ubicación", synonyms: ["location", "posicion", "localizacion", "almacen", "nevera"] },
  { key: "units", label: "Viales", synonyms: ["unidades", "cantidad", "qty", "quantity", "units", "nviales", "numerodeviales"] },
];

const FIELD_BY_HEADER = new Map<string, ImportField>(
  IMPORT_FIELDS.flatMap((f) => [normText(f.label), ...f.synonyms].map((s) => [s, f.key] as [string, ImportField])),
);

export type ImportMapping = Partial<Record<ImportField, number>>;

/** A qué campo corresponde cada columna de la cabecera. La primera que encaja gana. */
export const mapHeaders = (headers: unknown[]): ImportMapping => {
  const out: ImportMapping = {};
  headers.forEach((h, i) => {
    const field = FIELD_BY_HEADER.get(normText(h));
    if (field && out[field] === undefined) out[field] = i;
  });
  return out;
};

const SPECIES: [string, string[]][] = [
  ["Humano", ["human", "humano", "hu", "h", "hs", "homosapiens", "humana"]],
  ["Ratón", ["mouse", "raton", "ms", "mu", "mm", "m", "murino", "murine"]],
  ["Rata", ["rat", "rata", "rt", "r"]],
  ["Conejo", ["rabbit", "conejo", "rb"]],
  ["Cabra", ["goat", "cabra", "gt"]],
  ["Burro", ["donkey", "burro", "dk"]],
  ["Oveja", ["sheep", "oveja"]],
  ["Hámster", ["hamster", "hamsterarmenio", "armenianhamster", "hamstersirio", "syrianhamster"]],
  ["Cerdo", ["pig", "cerdo", "porcino", "porcine", "swine"]],
  ["Perro", ["dog", "perro", "canino", "canine"]],
  ["Primate no humano", ["monkey", "mono", "nhp", "primatenohumano", "nonhumanprimate", "rhesus", "cynomolgus", "macaco"]],
  ["Pollo", ["chicken", "pollo", "ck"]],
  ["Cobaya", ["guineapig", "cobaya", "gp"]],
  ["Vaca", ["bovine", "cow", "vaca", "bovino"]],
  ["Caballo", ["horse", "caballo", "equino", "equine"]],
  ["Pez cebra", ["zebrafish", "pezcebra"]],
];
const SPECIES_BY_NORM = new Map(SPECIES.flatMap(([name, syn]) => [normText(name), ...syn].map((s) => [s, name] as [string, string])));
export const KNOWN_SPECIES = SPECIES.map(([name]) => name);

/** «Human» -> «Humano». Lo que no se reconoce se deja como viene, con mayúscula inicial. */
export const canonSpecies = (text: string): string => {
  const t = text.trim();
  return SPECIES_BY_NORM.get(normText(t)) ?? (t ? t[0].toUpperCase() + t.slice(1) : "");
};

/** «Human, Mouse/Rat» -> [Humano, Ratón, Rata] */
export const parseSpeciesList = (text: unknown): string[] => {
  const parts = String(text ?? "")
    .split(/[,;/+&|\n]|\s+y\s+|\s+and\s+/i)
    .map((p) => canonSpecies(p))
    .filter(Boolean);
  return [...new Set(parts)];
};

const APP_SYNONYMS: [AbApplication, string[]][] = [
  ["flow", ["flow", "citometria", "citometriadeflujo", "flowcytometry", "fc", "fcm", "facs", "cytek", "aurora"]],
  ["wb", ["wb", "western", "westernblot", "inmunoblot", "immunoblot"]],
  ["ihc", ["ihc", "ihcp", "ihcf", "ihq", "inmunohistoquimica", "immunohistochemistry"]],
  ["if", ["if", "icc", "iccif", "inmunofluorescencia", "immunofluorescence", "inmunocitoquimica", "immunocytochemistry"]],
  ["elisa", ["elisa"]],
  ["ip", ["ip", "inmunoprecipitacion", "immunoprecipitation", "chip"]],
  ["other", ["otra", "otras", "other", "otros"]],
];
const APP_BY_NORM = new Map(APP_SYNONYMS.flatMap(([id, syn]) => syn.map((s) => [s, id] as [string, AbApplication])));
for (const a of AB_APPLICATIONS) APP_BY_NORM.set(normText(a.label), a.id);

/** «WB, IHC-P, Flow» -> [wb, ihc, flow]; lo no reconocido cuenta como «other». */
export const parseApplications = (text: unknown): AbApplication[] => {
  const parts = String(text ?? "")
    .split(/[,;/+&|\n]|\s+y\s+|\s+and\s+/i)
    .map((p) => normText(p))
    .filter(Boolean)
    .map((p) => APP_BY_NORM.get(p) ?? "other");
  return [...new Set(parts)];
};

/** Fecha de una celda (Date de Excel, «2027-05-31», «31/05/2027», «05-2027») -> «2027-05-31». */
export const parseDateCell = (v: unknown): string | null | undefined => {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? undefined : v.toISOString().slice(0, 10);
  const t = String(v).trim();
  if (!t) return null;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(t);
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  // Solo mes y año: se toma el último día del mes
  m = /^(\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) {
    const last = new Date(Date.UTC(Number(m[2]), Number(m[1]), 0)).getUTCDate();
    return `${m[2]}-${m[1].padStart(2, "0")}-${String(last).padStart(2, "0")}`;
  }
  return undefined;
};

export interface ImportRow {
  /** Número de fila en la hoja (1 = primera) */
  line: number;
  marker: string;
  conjugate: string | null;
  clone: string | null;
  host_species: string | null;
  host_target: string | null;
  isotype: string | null;
  reactivity: string[];
  applications: AbApplication[];
  vendor_name: string | null;
  catalog_number: string | null;
  format: string | null;
  working_dilution: number | null;
  notes: string | null;
  /** Caja en la que se guarda el anticuerpo */
  box: string | null;
  lot: string | null;
  expires_at: string | null;
  location: string | null;
  /** Viales a crear (0 = solo el producto) */
  units: number;
  /** Impiden importar la fila */
  errors: string[];
  /** No lo impiden */
  warnings: string[];
}

export interface ImportResult {
  /** Fila (base 0) donde está la cabecera; -1 si no se encontró */
  headerRow: number;
  mapping: ImportMapping;
  /** Cabeceras que no se han reconocido y se ignoran */
  ignored: string[];
  rows: ImportRow[];
}

const text = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const t = (v instanceof Date ? v.toISOString().slice(0, 10) : String(v)).trim();
  return t || null;
};

/** Clave para detectar repetidos: la referencia si la hay; si no, marcador + conjugado + clon. */
export const importKey = (r: { marker: string; conjugate?: string | null; clone?: string | null; catalog_number?: string | null }): string => {
  const cat = normText(r.catalog_number);
  return cat ? `ref:${cat}` : `mcc:${normText(r.marker)}|${normText(r.conjugate)}|${normText(r.clone)}`;
};

/**
 * Interpreta la tabla. La cabecera es la primera de las 15 primeras filas con
 * una columna de marcador y al menos otra reconocida.
 */
export const parseImport = (table: unknown[][], defaults: { applications: AbApplication[] }): ImportResult => {
  let headerRow = -1;
  let mapping: ImportMapping = {};
  for (let i = 0; i < Math.min(table.length, 15); i++) {
    const m = mapHeaders(table[i] ?? []);
    if (m.marker !== undefined && Object.keys(m).length >= 2) {
      headerRow = i;
      mapping = m;
      break;
    }
  }
  if (headerRow < 0) return { headerRow, mapping: {}, ignored: [], rows: [] };

  const used = new Set(Object.values(mapping));
  const ignored = (table[headerRow] ?? []).map((h, i) => (used.has(i) ? null : text(h))).filter((h): h is string => Boolean(h));
  const at = (row: unknown[], f: ImportField) => (mapping[f] === undefined ? undefined : row[mapping[f]!]);

  const rows: ImportRow[] = [];
  const seen = new Set<string>();
  for (let i = headerRow + 1; i < table.length; i++) {
    const row = table[i] ?? [];
    if (row.every((c) => text(c) === null)) continue;
    const errors: string[] = [];
    const warnings: string[] = [];

    const marker = text(at(row, "marker")) ?? "";
    if (!marker) errors.push("Falta el marcador");

    let host = text(at(row, "host_species"));
    let reactivity = parseSpeciesList(at(row, "reactivity"));
    const hostTarget = text(at(row, "host_target"));
    if (hostTarget) {
      // «Mouse anti-Human»: huésped y especie salen de ahí si no vienen en su columna
      const m = /^(.+?)\s+anti[-\s]?(.+)$/i.exec(hostTarget);
      if (m) {
        host = host ?? m[1];
        if (reactivity.length === 0) reactivity = parseSpeciesList(m[2]);
      }
    }

    const apps = parseApplications(at(row, "applications"));
    const dilText = text(at(row, "working_dilution"));
    const dil = dilText ? parseDilution(dilText) : null;
    let notes = text(at(row, "notes"));
    if (dil === undefined) {
      warnings.push(`Dilución «${dilText}» no reconocida: va a las notas`);
      notes = [notes, `Dilución: ${dilText}`].filter(Boolean).join(" · ");
    }

    const exp = parseDateCell(at(row, "expires_at"));
    if (exp === undefined) errors.push(`Caducidad «${text(at(row, "expires_at"))}» no es una fecha`);
    const lot = text(at(row, "lot"));
    const location = text(at(row, "location"));
    const unitsText = text(at(row, "units"));
    let units = unitsText ? Math.round(Number(unitsText.replace(",", "."))) : lot || exp || location ? 1 : 0;
    if (!Number.isFinite(units) || units < 0) {
      errors.push(`Viales «${unitsText}» no es un número`);
      units = 0;
    } else if (units > 50) {
      errors.push("Más de 50 viales en una fila");
    }

    const out: ImportRow = {
      line: i + 1,
      marker,
      conjugate: text(at(row, "conjugate")),
      clone: text(at(row, "clone")),
      host_species: host ? canonSpecies(host) : null,
      host_target: hostTarget,
      isotype: text(at(row, "isotype")),
      reactivity,
      applications: apps.length > 0 ? apps : defaults.applications,
      vendor_name: text(at(row, "vendor_name")),
      catalog_number: text(at(row, "catalog_number")),
      format: text(at(row, "format")),
      working_dilution: dil ?? null,
      notes,
      box: text(at(row, "box")),
      lot,
      expires_at: exp ?? null,
      location,
      units,
      errors,
      warnings,
    };
    if (marker) {
      const key = `${importKey(out)}|${normText(lot)}`;
      if (seen.has(key)) warnings.push("Repetida en el archivo");
      seen.add(key);
    }
    rows.push(out);
  }
  return { headerRow, mapping, ignored, rows };
};

/** CSV con comas, punto y coma o tabuladores, y comillas dobles. */
export const parseCsv = (input: string): string[][] => {
  // Algunos CSV empiezan por la marca de orden de bytes (65279): se quita.
  const src = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const firstLine = src.slice(0, src.search(/\r?\n/) === -1 ? src.length : src.search(/\r?\n/));
  const count = (ch: string) => firstLine.split(ch).length - 1;
  const sep = count("\t") > count(";") && count("\t") > count(",") ? "\t" : count(";") > count(",") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
};

/** Cabeceras y dos filas de ejemplo para la plantilla descargable. */
export const TEMPLATE_HEADERS = IMPORT_FIELDS.filter((f) => f.key !== "host_target").map((f) => f.label);
export const TEMPLATE_EXAMPLES: (string | number)[][] = [
  ["CD19", "APC-Fire 810", "HIB19", "Ratón", "IgG1 κ", "Humano", "Citometría", "BioLegend", "302272", "100 tests", "1:150", "", "Caja 3", "B402113", "2027-05-31", "Nevera 2", 1],
  ["β-actina", "HRP", "AC-15", "Ratón", "IgG1", "Humano, Ratón, Rata", "WB", "Sigma", "A3854", "200 µL", "1:25000", "", "Caja WB", "", "", "Congelador -20", 1],
];
