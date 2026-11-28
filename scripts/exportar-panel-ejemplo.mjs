// Genera el Excel del Panel 1 (MBC2 phenotyping v4) con el exportador de LabFlow,
// sin base de datos, para revisarlo a mano en Excel o LibreOffice.
// Uso (Node 22.6+):
//   node --experimental-strip-types scripts/exportar-panel-ejemplo.mjs [salida.xlsx]
// Variables: SOLO_USADOS=1 (sin alternativas), EXCEDENTE=none|auto|percent|extra; MUESTRAS=n
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { calcPanel, defaultMixes } from "../src/lib/panel-calc.ts";
import { addPanelSheet, panelFileName } from "../src/lib/panel-excel.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let seq = 0;
const id = () => `id-${++seq}`;
const mixes = defaultMixes(id);
const mix = Object.fromEntries(mixes.map((m) => [m.code, m.id]));

// Longitudes de onda centrales del 3L (eje del visor de Cytek)
const V = [428, 443, 458, 473, 508, 525, 542, 581, 598, 615, 664, 692, 720, 750, 780, 812];
const B = [508, 525, 542, 581, 598, 615, 661, 679, 697, 717, 738, 760, 783, 812];
const R = [661, 679, 697, 717, 738, 760, 783, 812];
const detectors = [
  ...V.map((c, i) => ({ detector: `V${i + 1}`, laser_nm: 405, laser_name: "Violet", sort_order: i + 1, center_nm: c })),
  ...B.map((c, i) => ({ detector: `B${i + 1}`, laser_nm: 488, laser_name: "Blue", sort_order: 101 + i, center_nm: c })),
  ...R.map((c, i) => ({ detector: `R${i + 1}`, laser_nm: 640, laser_name: "Red", sort_order: 201 + i, center_nm: c })),
];

// Alternativas por detector: la lista de la plantilla, leída de la migración.
const sql = fs.readFileSync(path.join(root, "supabase/migrations/20261128100000_anticuerpos_inventario.sql"), "utf8");
const lista = sql.slice(sql.indexOf("CREATE TEMP TABLE _ab_m"), sql.indexOf("INSERT INTO public.fluorochromes (name, verified)"));
const alternatives = new Map();
for (const [, det, name] of lista.matchAll(/\('([VBR]\d+)','([^']+)'\)/g)) {
  alternatives.set(det, [...(alternatives.get(det) ?? []), name]);
}

// [detector, fluorocromo, marcador, dilución, mixes, clon, casa, referencia]
const filas = [
  ["V1", "BV421", "CD23", 50, ["EXTRA"], "M-L233", "BD Biosciences", "740790"],
  ["V3", "Pacific Blue", "CD11c", 200, ["EXTRA"], "Bu15", "BioLegend", "337212"],
  ["V7", "BV510", "CD27", 200, ["EXTRA"], null, null, null],
  ["V10", "BV605", "CXCR3", 25, ["CXCRc"], "G025H7", "BioLegend", "353727"],
  ["V10", "eVolve 605", "CD10", 50, ["EXTRA"], null, null, null],
  ["V13", "BV711", "CD73", 200, ["EXTRA"], null, null, null],
  ["V15", "BV785", "IgD", 300, ["EXTRA"], "IA6-2", "BioLegend", "348241"],
  ["B2", "Alexa Fluor 488", "IgG2", 50, ["EXTRA"], null, null, null],
  ["B2", "Vio 515", "IgG4", 25, ["EXTRA"], null, null, null],
  ["B4", "PE", "IL4RA", 50, ["CXCRc"], null, null, null],
  ["B7", "PE-Fire 640", "CD86", 25, ["EXTRA"], "IT2.2", "BioLegend", "305457"],
  ["B9", "PerCP-Cy5.5", "IgM", 200, ["EXTRA"], null, null, null],
  ["B10", "RB744", "IgG2", 100, ["EXTRA"], null, null, null],
  ["B12", "", "IgG1", 100, ["EXTRA"], null, null, null],
  ["R1", "APC", "IgE", 100, ["INTRA"], null, null, null],
  ["R3", "APC-Cy5.5", "CD38", 150, ["EXTRA"], null, null, null],
  ["R7", "APC/Fire 750", "IgA", 100, ["INTRA"], null, null, null],
  ["R8", "APC-Fire 810", "CD19", 150, ["EXTRA"], "HIB19", "BioLegend", "302272"],
];

const fluorName = new Map();
const products = new Map();
const rows = filas.map(([detector, fluor, marker, dilution, ms, clone, vendor, cat], i) => {
  const fid = fluor ? `f-${fluor}` : null;
  if (fid) fluorName.set(fid, fluor);
  const pid = vendor ? `p-${i}` : null;
  if (pid) {
    products.set(pid, {
      marker, fluorochrome: fluor, clone, host_target: "Mouse anti-Human", isotype: "IgG1 κ",
      vendor_name: vendor, catalog_number: cat, format: "25 Tests", price: null,
    });
  }
  return {
    id: id(), mix_ids: ms.map((m) => mix[m]), detector, marker, fluorochrome_id: fid, product_id: pid,
    dilution, highlight: marker === "CD10", notes: null, sort_order: i,
  };
});

export const panel = {
  id: null, lab_id: null, cytometer_id: "nl3l", name: "Panel 1. MBC2 phenotyping", version: "v4",
  owner_name: "Ejemplo", panel_date: "2026-11-28", n_samples: Number(process.env.MUESTRAS ?? 24), surplus_mode: process.env.EXCEDENTE ?? "none", surplus_value: 0, notes: null,
  mixes, rows,
  reagents: [
    { id: id(), name: "SB Staining Buffer", kind: "buffer", ul_per_sample: { [mix.CXCRc]: 5, [mix.EXTRA]: 5 }, notes: null, sort_order: 0 },
    { id: id(), name: "Zombie NIR", kind: "viability", ul_per_sample: {}, notes: "1:2000, paso previo", sort_order: 1 },
  ],
};

const calc = calcPanel(panel, detectors);
const wb = new ExcelJS.Workbook();
wb.creator = "LabFlow";
wb.calcProperties.fullCalcOnLoad = true;
addPanelSheet(wb, { panel, calc, detectors, alternatives, fluorName, products, onlyUsed: process.env.SOLO_USADOS === "1" });

const out = path.resolve(process.argv[2] ?? panelFileName(panel));
await wb.xlsx.writeFile(out);
console.log("Escrito:", out);
