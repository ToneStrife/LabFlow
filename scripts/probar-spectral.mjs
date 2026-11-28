// Comprueba src/lib/spectral.ts contra los valores que da Cytek Cloud.
// Uso (Node 22.6+):  node --experimental-strip-types scripts/probar-spectral.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { complexityIndex, cosineSimilarity, similarPairs, toVector } from "../src/lib/spectral.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lines = fs
  .readFileSync(path.join(root, "docs/referencia/cytek/cytek-spectrum-5L.csv"), "utf8")
  .replace(new RegExp("^" + String.fromCharCode(0xfeff)), "")
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => l.split(","));
const hdr = lines[0].map((h) => h.trim());
const detectors3L = hdr.filter((h) => /^[VBR]\d+$/.test(h));
const sig = (name) => {
  const row = lines.find((r) => r[0].trim() === name);
  if (!row) throw new Error(`No está ${name}`);
  return Object.fromEntries(hdr.slice(1).map((h, i) => [h, parseFloat(row[i + 1]) || 0]));
};
const vec = (name) => toVector(sig(name), detectors3L);

let fallos = 0;
const cerca = (titulo, valor, esperado, tol) => {
  const ok = Math.abs(valor - esperado) <= tol;
  if (!ok) fallos++;
  console.log(`${ok ? "OK   " : "FALLO"} ${titulo}: ${valor.toFixed(3)} (Cytek Cloud: ${esperado}, tolerancia ±${tol})`);
};

// Valores leídos en Cytek Cloud (config. 3L 16V-14B-8R) el 2026-11-28
cerca("Similitud BV421 / Pacific Blue", cosineSimilarity(vec("BV421"), vec("Pacific Blue")), 0.78, 0.01);
cerca("Similitud BV421 / PE-Fire 810", cosineSimilarity(vec("BV421"), vec("PE-Fire 810")), 0, 0.01);
cerca("Complejidad [Pacific Blue]", complexityIndex([vec("Pacific Blue")]), 1, 0.001);
cerca(
  "Complejidad [BV421, Pacific Blue, PE-Fire 810]",
  complexityIndex([vec("BV421"), vec("Pacific Blue"), vec("PE-Fire 810")]),
  2.91,
  0.03,
);

const dup = complexityIndex([vec("PE"), vec("PE")]);
console.log(`${dup === Infinity ? "OK   " : "FALLO"} Dos firmas idénticas -> ${dup}`);
if (dup !== Infinity) fallos++;
const pares = similarPairs([vec("FITC"), vec("Alexa Fluor 488"), vec("APC")]);
console.log(`${pares.length === 1 ? "OK   " : "FALLO"} FITC / Alexa Fluor 488 avisan (${pares[0]?.similarity.toFixed(2)})`);
if (pares.length !== 1) fallos++;

process.exit(fallos ? 1 : 0);
