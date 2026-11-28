// Recrea el Panel 1 (MBC2 phenotyping v4) y comprueba los cálculos corregidos
// (sección 4.1 y 5.3 del encargo): 24 muestras, Vf = 100 µL en los tres mixes.
// Uso (Node 22.6+):  node --experimental-strip-types scripts/probar-panel-calc.mjs
import { calcPanel, copyPanel, defaultMixes, effectiveSamples, panelWarnings } from "../src/lib/panel-calc.ts";

let seq = 0;
const id = () => `id-${++seq}`;
const mixes = defaultMixes(id);
const mix = Object.fromEntries(mixes.map((m) => [m.code, m.id]));

const detectors = [
  ...Array.from({ length: 16 }, (_, i) => ({ detector: `V${i + 1}`, laser_nm: 405, laser_name: "Violet", sort_order: i + 1 })),
  ...Array.from({ length: 14 }, (_, i) => ({ detector: `B${i + 1}`, laser_nm: 488, laser_name: "Blue", sort_order: 101 + i })),
  ...Array.from({ length: 8 }, (_, i) => ({ detector: `R${i + 1}`, laser_nm: 640, laser_name: "Red", sort_order: 201 + i })),
];

// [detector, marcador, dilución, mix] tal cual la hoja de Granada (columnas B/D/E y L/N/O)
const filas = [
  ["V1", "CD23", 50, "EXTRA"], ["V3", "CD11c", 200, "EXTRA"], ["V7", "CD27", 200, "EXTRA"],
  ["V10", "CXCR3", 25, "CXCRc"], ["V10", "CD10", 50, "EXTRA"], ["V13", "CD73", 200, "EXTRA"],
  ["V15", "IgD", 300, "EXTRA"],
  ["B2", "IgG2", 50, "EXTRA"], ["B2", "IgG4", 25, "EXTRA"], ["B4", "IL4RA", 50, "CXCRc"],
  ["B7", "CD86", 25, "EXTRA"], ["B9", "IgM", 200, "EXTRA"], ["B10", "IgG2", 100, "EXTRA"],
  ["B12", "IgG1", 100, "EXTRA"],
  ["R1", "IgE", 100, "INTRA"], ["R3", "CD38", 150, "EXTRA"], ["R7", "IgA", 100, "INTRA"],
  ["R8", "CD19", 150, "EXTRA"],
];
const base = {
  id: null, lab_id: null, cytometer_id: "nl3l", name: "Panel 1. MBC2 phenotyping v4", version: "v4",
  owner_name: null, panel_date: "2026-11-28", n_samples: 24, surplus_mode: "none", surplus_value: 0, notes: null,
  mixes,
  rows: filas.map(([detector, marker, dilution, m], i) => ({
    id: id(), mix_ids: [mix[m]], detector, marker, fluorochrome_id: null, product_id: "p" + i,
    dilution, highlight: false, notes: null, sort_order: i,
  })),
  reagents: [],
};
const fila = (p, marker) => p.rows.find((r) => r.marker === marker);

let fallos = 0;
const cerca = (titulo, valor, esperado) => {
  const ok = typeof valor === "number" && Math.abs(valor - esperado) < 1e-6;
  if (!ok) fallos++;
  console.log(`${ok ? "OK   " : "FALLO"} ${titulo}: ${typeof valor === "number" ? Math.round(valor * 1000) / 1000 : valor} (esperado ${Math.round(esperado * 1000) / 1000})`);
};
const es = (titulo, cond) => {
  if (!cond) fallos++;
  console.log(`${cond ? "OK   " : "FALLO"} ${titulo}`);
};

const c = calcPanel(base, detectors);
const m = Object.fromEntries(c.mixes.map((x) => [x.mix.code, x]));

console.log("— Anticuerpos, sin reactivos (comparable con los totales de la hoja) —");
cerca("CXCRc Violet", m.CXCRc.byLaser.Violet, 96);
cerca("CXCRc Blue", m.CXCRc.byLaser.Blue, 48);
cerca("CXCRc total anticuerpos", m.CXCRc.total, 144);
cerca("CXCRc FACS Buffer (24×50 − 144)", m.CXCRc.buffer, 1056);
cerca("EXTRA Violet", m.EXTRA.byLaser.Violet, 140);
cerca("EXTRA Blue", m.EXTRA.byLaser.Blue, 300);
cerca("EXTRA Red (corregido: la hoja daba 0; CD38 16 + CD19 16)", m.EXTRA.byLaser.Red, 32);
cerca("EXTRA total anticuerpos (la hoja daba 440)", m.EXTRA.total, 472);
cerca("EXTRA FACS Buffer (la hoja daba 760)", m.EXTRA.buffer, 728);
cerca("INTRA Red (corregido: la hoja daba 40; IgE 24 + IgA 24)", m.INTRA.byLaser.Red, 48);
cerca("INTRA PERM Buffer (24×100 − 48; la hoja daba 2360)", m.INTRA.buffer, 2352);
cerca("Por muestra IgG1 1:100 (la hoja lo tenía invertido)", c.rows.get(fila(base, "IgG1").id)[mix.EXTRA].perSample, 1);
cerca("Por muestra IgD 1:300", c.rows.get(fila(base, "IgD").id)[mix.EXTRA].perSample, 100 / 300);
es("Ningún mix desbordado", c.mixes.every((x) => !x.overflow));

console.log("— Vf distinto por mix: cada fila usa el de SU mix —");
const vf = structuredClone(base);
vf.mixes.find((x) => x.code === "INTRA").final_volume_ul = 200;
const cv = calcPanel(vf, detectors);
cerca("IgE (INTRA, Vf 200, 1:100) por muestra", cv.rows.get(fila(vf, "IgE").id)[mix.INTRA].perSample, 2);
cerca("CD23 (EXTRA, Vf 100, 1:50) por muestra no cambia", cv.rows.get(fila(vf, "CD23").id)[mix.EXTRA].perSample, 2);

console.log("— Un anticuerpo en dos mixes (como CD4 en EXTRA e INTRA en los paneles Th2) —");
const doble = structuredClone(base);
fila(doble, "IgM").mix_ids = [mix.EXTRA, mix.INTRA]; // 1:200 -> 0,5 µL/muestra -> 12 µL en cada mix
const cd = calcPanel(doble, detectors);
const md = Object.fromEntries(cd.mixes.map((x) => [x.mix.code, x]));
cerca("IgM en EXTRA", cd.rows.get(fila(doble, "IgM").id)[mix.EXTRA].total, 12);
cerca("IgM en INTRA", cd.rows.get(fila(doble, "IgM").id)[mix.INTRA].total, 12);
cerca("EXTRA no cambia", md.EXTRA.total, 472);
cerca("INTRA suma el IgM (48 + 12)", md.INTRA.total, 60);
cerca("INTRA Blue", md.INTRA.byLaser.Blue, 12);
es("Una fila en dos mixes no avisa de detector duplicado por sí sola",
  !panelWarnings(doble, cd).some((w) => w.code === "detector_duplicado" && w.message.includes("B9")));

console.log("— Reactivos en µL por muestra y por mix (SB 5 µL en CXCRc y EXTRA, como las hojas Th2) —");
const conSb = structuredClone(base);
conSb.reagents = [
  { id: id(), name: "SB Staining Buffer", kind: "buffer", ul_per_sample: { [mix.CXCRc]: 5, [mix.EXTRA]: 5 }, notes: null, sort_order: 0 },
  { id: id(), name: "TruStain FcX", kind: "blocking", ul_per_sample: { [mix.CXCRc]: 5 }, notes: null, sort_order: 1 },
  { id: id(), name: "Zombie NIR", kind: "viability", ul_per_sample: {}, notes: "1:2000, paso previo", sort_order: 2 },
];
const cs = calcPanel(conSb, detectors);
const ms = Object.fromEntries(cs.mixes.map((x) => [x.mix.code, x]));
cerca("SB en EXTRA (5 × 24)", cs.reagents.get(conSb.reagents[0].id)[mix.EXTRA].total, 120);
cerca("CXCRc reactivos (SB 120 + FcX 120)", ms.CXCRc.reagents, 240);
cerca("CXCRc FACS Buffer (1200 − 144 − 240)", ms.CXCRc.buffer, 816);
cerca("EXTRA FACS Buffer (1200 − 472 − 120)", ms.EXTRA.buffer, 608);
cerca("INTRA no lleva reactivos", ms.INTRA.reagents, 0);
es("La viabilidad fuera de los mixes no suma", Object.keys(cs.reagents.get(conSb.reagents[2].id)).length === 0);
es("Con SB a 5 µL nada se desborda", cs.mixes.every((x) => !x.overflow));

console.log("— Desbordamiento: 20 µL de suero + 20 µL de SB dentro de EXTRA —");
const lleno = structuredClone(base);
lleno.reagents = [
  { id: id(), name: "Mouse Serum", kind: "blocking", ul_per_sample: { [mix.EXTRA]: 20 }, notes: null, sort_order: 0 },
  { id: id(), name: "SB Staining Buffer", kind: "buffer", ul_per_sample: { [mix.EXTRA]: 20 }, notes: null, sort_order: 1 },
];
const cl = calcPanel(lleno, detectors);
const ex = cl.mixes.find((x) => x.mix.code === "EXTRA");
cerca("EXTRA total", ex.total, 1432);
cerca("EXTRA buffer (negativo: no cabe)", ex.buffer, -232);
es("EXTRA marca desbordamiento", ex.overflow);

console.log("— Excedente —");
cerca("+10 % sobre 24", effectiveSamples({ n_samples: 24, surplus_mode: "percent", surplus_value: 10 }), 26.4);
cerca("n + 1", effectiveSamples({ n_samples: 24, surplus_mode: "extra", surplus_value: 1 }), 25);
const sp = calcPanel({ ...base, surplus_mode: "extra", surplus_value: 1 }, detectors);
cerca("CXCRc buffer con n + 1 (25×50 − 150)", sp.mixes.find((x) => x.mix.code === "CXCRc").buffer, 1100);

// Excedente automático: buffer de más, sin anticuerpo de más
const au = calcPanel({ ...base, surplus_mode: "auto" }, detectors).mixes.find((x) => x.mix.code === "CXCRc");
cerca("Auto, 24 muestras: sobra el 10 % (120 µL)", au.excess, 120);
cerca("y los anticuerpos no cambian", au.antibodies, 144);
cerca("buffer = 1200 − 144 + 120", au.buffer, 1176);
const a2 = calcPanel({ ...base, n_samples: 2, surplus_mode: "auto" }, detectors).mixes.find((x) => x.mix.code === "CXCRc");
cerca("Auto, 2 muestras: manda el mínimo (20 µL)", a2.excess, 20);
cerca("buffer = 100 − 12 + 20", a2.buffer, 108);

console.log("— Avisos —");
const w = panelWarnings(lleno, cl, { stock: new Map([["p0", "caducado"], ["p1", "agotado"], ["p2", "sin_vial"]]) });
const tiene = (lista, code, texto) => lista.some((x) => x.code === code && (!texto || x.message.includes(texto)));
es("Detector duplicado en V10 (CXCR3 y CD10)", tiene(w, "detector_duplicado", "V10"));
es("Detector duplicado en B2 (IgG2 e IgG4)", tiene(w, "detector_duplicado", "B2"));
es("Marcador repetido IgG2", tiene(w, "marcador_repetido", "IgG2"));
es("Mix EXTRA desbordado", tiene(w, "mix_desbordado", "EXTRA"));
es("Caducado / agotado / sin vial", tiene(w, "caducado", "CD23") && tiene(w, "agotado", "CD11c") && tiene(w, "sin_stock", "CD27"));
const porPedir = structuredClone(base);
porPedir.rows[0].product_id = null;
porPedir.rows[1].mix_ids = [];
const wp = panelWarnings(porPedir, calcPanel(porPedir, detectors));
es("Anticuerpo por pedir", tiene(wp, "por_pedir", "CD23"));
es("Sin mix", tiene(wp, "sin_mix", "CD11c"));

console.log("— SB recomendado con 3 o más Brilliant en un mix —");
const violetas = (r) => r.detector?.startsWith("V"); // en esta prueba, los del láser violeta
es("EXTRA (6 violetas) sin SB avisa", tiene(panelWarnings(base, c, { isBrilliant: violetas }), "sb_recomendado", "EXTRA"));
es("CXCRc (1 violeta) no avisa", !tiene(panelWarnings(base, c, { isBrilliant: violetas }), "sb_recomendado", "CXCRc"));
es("Con SB en EXTRA deja de avisar", !tiene(panelWarnings(conSb, cs, { isBrilliant: violetas }), "sb_recomendado", "EXTRA"));
const intra3 = structuredClone(base);
for (const mk of ["CD23", "CD11c", "CD27"]) fila(intra3, mk).mix_ids = [mix.INTRA];
es("INTRA con 3 violetas y sin SB avisa", tiene(panelWarnings(intra3, calcPanel(intra3, detectors), { isBrilliant: violetas }), "sb_recomendado", "INTRA"));

console.log("— Copia de un panel —");
const copia = copyPanel({ ...conSb, id: "orig" }, id, { version: "v5" });
const cc = calcPanel(copia, detectors);
es("La copia no comparte ids y recuerda el origen",
  copia.id === null && copia.parent_panel_id === "orig" && copia.mixes.every((x) => !mixes.some((y) => y.id === x.id)));
cerca("La copia da el mismo buffer en CXCRc", cc.mixes.find((x) => x.mix.code === "CXCRc").buffer, 816);
cerca("y en EXTRA", cc.mixes.find((x) => x.mix.code === "EXTRA").buffer, 608);

process.exit(fallos ? 1 : 0);
