// Pruebas de la importación de anticuerpos (src/lib/antibody-import.ts), sin navegador ni base de datos.
// Uso: node scripts/probar-importar-anticuerpos.mjs
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(mkdtempSync(path.join(tmpdir(), "labflow-")), "antibody-import.mjs");
await build({ entryPoints: [path.join(root, "src/lib/antibody-import.ts")], bundle: true, format: "esm", outfile: out, logLevel: "silent" });
const { parseImport, parseCsv, parseSpeciesList, parseApplications, parseDateCell, mapHeaders, importKey } = await import(pathToFileURL(out).href);

let fallos = 0;
const es = (titulo, ok, extra) => {
  if (!ok) fallos++;
  console.log(`${ok ? "OK   " : "FALLO"} ${titulo}${ok ? "" : " -> " + JSON.stringify(extra)}`);
};
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

console.log("— Cabeceras —");
let m = mapHeaders(["Marcador", "Fluorocromo", "Clon", "Especie", "Técnica", "Casa comercial", "Referencia", "Dilución", "Lote", "Caducidad"]);
es("en español, con acentos", igual(m, { marker: 0, conjugate: 1, clone: 2, reactivity: 3, applications: 4, vendor_name: 5, catalog_number: 6, working_dilution: 7, lot: 8, expires_at: 9 }), m);
m = mapHeaders(["Laser/Ex Filter", "Channel", "Em Filter", "Marker", "Color/Format", "Host/Target", "Isotype", "Clone", "Company", "Catalog", "Size", "List Price", "Qty"]);
es("la lista del Full Spectrum Viewer", m.marker === 3 && m.conjugate === 4 && m.host_target === 5 && m.isotype === 6 && m.clone === 7 && m.vendor_name === 8 && m.catalog_number === 9 && m.format === 10 && m.units === 12, m);

console.log("— Especies y técnicas —");
es("Human, Mouse/Rat", igual(parseSpeciesList("Human, Mouse/Rat"), ["Humano", "Ratón", "Rata"]));
es("humano y ratón", igual(parseSpeciesList("humano y ratón"), ["Humano", "Ratón"]));
es("especie desconocida se conserva", igual(parseSpeciesList("xenopus"), ["Xenopus"]));
es("WB, IHC-P, Flow", igual(parseApplications("WB, IHC-P, Flow"), ["wb", "ihc", "flow"]));
es("Citometría / Western blot", igual(parseApplications("Citometría / Western blot"), ["flow", "wb"]));
es("técnica desconocida -> otras", igual(parseApplications("ChIP-seq raro"), ["other"]));

console.log("— Fechas —");
es("fecha de Excel", parseDateCell(new Date(Date.UTC(2027, 4, 31))) === "2027-05-31");
es("31/05/2027", parseDateCell("31/05/2027") === "2027-05-31");
es("2027-5-3", parseDateCell("2027-5-3") === "2027-05-03");
es("05/2027 -> fin de mes", parseDateCell("05/2027") === "2027-05-31");
es("vacía", parseDateCell("") === null);
es("no es fecha", parseDateCell("pronto") === undefined);

console.log("— Hoja completa —");
const tabla = [
  ["Inventario de anticuerpos del grupo"],
  [],
  ["Marcador", "Conjugado", "Clon", "Huésped", "Especie", "Técnicas", "Casa", "Referencia", "Dilución", "Lote", "Caducidad", "Ubicación", "Viales", "Precio"],
  ["CD19", "APC-Fire 810", "HIB19", "Mouse", "Human", "Flow", "BioLegend", "302272", "1:150", "B402113", new Date(Date.UTC(2027, 4, 31)), "Nevera 2", 2, 464],
  ["β-actina", "HRP", "AC-15", "mouse", "Human, Mouse, Rat", "WB", "Sigma", "A3854", "1:25000", "", "", "", "", ""],
  ["", "", "", "", "", "", "", "", "", "", "", "", "", ""],
  ["", "PE", "", "", "", "", "", "X1", "", "", "", "", "", ""],
  ["CD4", "BV510", "", "", "", "", "", "", "a ojo", "L1", "pronto", "", "", ""],
  ["CD19", "APC-Fire 810", "HIB19", "", "", "", "BioLegend", "302272", "", "B402113", "", "", "", ""],
  ["CD8", "", "", "", "", "", "", "", "", "", "", "", 80, ""],
];
const r = parseImport(tabla, { applications: ["ihc"] });
es("encuentra la cabecera en la tercera fila", r.headerRow === 2);
es("ignora la columna Precio", igual(r.ignored, ["Precio"]), r.ignored);
es("salta las filas vacías: 6 filas", r.rows.length === 6, r.rows.length);
const [cd19, actina, sinMarcador, cd4, repe, cd8] = r.rows;
es("CD19: especie, huésped, técnica y dilución", igual(cd19.reactivity, ["Humano"]) && cd19.host_species === "Ratón" && igual(cd19.applications, ["flow"]) && cd19.working_dilution === 150, cd19);
es("CD19: 2 viales con lote y caducidad", cd19.units === 2 && cd19.lot === "B402113" && cd19.expires_at === "2027-05-31" && cd19.location === "Nevera 2", cd19);
es("actina: tres especies, WB, sin vial", actina.reactivity.length === 3 && igual(actina.applications, ["wb"]) && actina.units === 0 && actina.working_dilution === 25000, actina);
es("sin marcador: error", sinMarcador.errors.includes("Falta el marcador"), sinMarcador);
es("sin técnica: la de por defecto", igual(cd4.applications, ["ihc"]), cd4);
es("dilución rara: aviso y a las notas", cd4.working_dilution === null && /a ojo/.test(cd4.notes ?? "") && cd4.warnings.length === 1 && cd4.errors.length === 1, cd4);
es("caducidad no válida: error", cd4.errors.some((e) => /Caducidad/.test(e)), cd4);
es("misma referencia y lote: avisa de repetida", repe.warnings.includes("Repetida en el archivo"), repe);
es("80 viales: error", cd8.errors.some((e) => /50 viales/.test(e)), cd8);
const caja = parseImport([["Marcador", "Caja", "Ubicación"], ["CD3", "Caja 7", "Nevera 1"]], { applications: ["flow"] }).rows[0];
es("Caja y Ubicación son columnas distintas", caja.box === "Caja 7" && caja.location === "Nevera 1" && caja.units === 1, caja);
es("la clave usa la referencia si la hay", importKey(cd19) === "ref:302272" && importKey(cd4) === "mcc:cd4|bv510|");

console.log("— Huésped/Diana —");
const ht = parseImport([["Marker", "Host/Target", "Catalog"], ["CD3", "Mouse anti-Human", "300430"]], { applications: ["flow"] }).rows[0];
es("«Mouse anti-Human» da huésped y especie", ht.host_species === "Ratón" && igual(ht.reactivity, ["Humano"]) && ht.host_target === "Mouse anti-Human", ht);

console.log("— Sin cabecera —");
es("hoja sin columna de marcador", parseImport([["a", "b"], [1, 2]], { applications: ["flow"] }).headerRow === -1);

console.log("— CSV —");
const csv = parseCsv(String.fromCharCode(0xfeff) + 'Marcador;Conjugado;Notas\r\nCD3;"BV510";"con ; y ""comillas"""\r\nCD4;PE;\r\n');
es("punto y coma, comillas y marca inicial", igual(csv, [["Marcador", "Conjugado", "Notas"], ["CD3", "BV510", 'con ; y "comillas"'], ["CD4", "PE", ""]]), csv);
es("comas", igual(parseCsv("a,b\n1,2"), [["a", "b"], ["1", "2"]]));

console.log(fallos ? `\n${fallos} FALLOS` : "\nTodo OK");
process.exit(fallos ? 1 : 0);
