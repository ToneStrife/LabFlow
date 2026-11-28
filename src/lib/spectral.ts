// Similitud espectral e índice de complejidad de un panel.
//
// Firma = intensidad normalizada (% del pico) de un fluorocromo en cada detector.
//   · Similitud entre dos fluorocromos: coseno entre sus firmas (0 = nada que ver,
//     1 = idénticas).
//   · Índice de complejidad del panel: número de condición de la matriz de firmas
//     (σ máx / σ mín). Es como lo llama el visor de Cytek en su código
//     («ConditionNumber»). Contrastado con Cytek Cloud en un panel de 3 colores:
//     2,93 aquí frente a 2,91 allí (las firmas públicas vienen redondeadas al 1 %).

/** Firma dispersa: { V1: 63, V2: 100, ... } */
export type Signature = Record<string, number>;

const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);

/** Vector de la firma sobre una lista de detectores (los que falten valen 0). */
export const toVector = (sig: Signature, detectors: readonly string[]): number[] =>
  detectors.map((d) => Math.max(0, sig[d] ?? 0));

export const cosineSimilarity = (a: number[], b: number[]): number => {
  const den = Math.sqrt(dot(a, a) * dot(b, b));
  return den === 0 ? 0 : dot(a, b) / den;
};

/** Matriz simétrica de similitud, en el mismo orden que `vectors`. */
export const similarityMatrix = (vectors: number[][]): number[][] =>
  vectors.map((a) => vectors.map((b) => cosineSimilarity(a, b)));

/** Autovalores de una matriz simétrica (rotaciones de Jacobi). */
const symmetricEigenvalues = (input: number[][]): number[] => {
  const n = input.length;
  const A = input.map((r) => r.slice());
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        off += A[p][q] ** 2;
        if (Math.abs(A[p][q]) < 1e-300) continue;
        const theta = (A[q][q] - A[p][p]) / (2 * A[p][q]);
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = A[k][p];
          const akq = A[k][q];
          A[k][p] = c * akp - s * akq;
          A[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = A[p][k];
          const aqk = A[q][k];
          A[p][k] = c * apk - s * aqk;
          A[q][k] = s * apk + c * aqk;
        }
      }
    }
    if (off < 1e-22) break;
  }
  return A.map((r, i) => r[i]);
};

/**
 * Índice de complejidad: número de condición de la matriz de firmas.
 * 1 con un solo fluorocromo; Infinity si dos firmas son indistinguibles.
 * null si no hay firmas.
 */
export const complexityIndex = (vectors: number[][]): number | null => {
  if (vectors.length === 0) return null;
  if (vectors.some((v) => dot(v, v) === 0)) return Infinity;
  const gram = vectors.map((a) => vectors.map((b) => dot(a, b)));
  const eig = symmetricEigenvalues(gram);
  const max = Math.max(...eig);
  const min = Math.min(...eig);
  // Los autovalores de Gram son σ²; por debajo de la precisión numérica, singular.
  if (min <= max * 1e-12) return Infinity;
  return Math.sqrt(max / min);
};

/** Umbral orientativo a partir del cual dos fluorocromos son difíciles de separar. */
export const SIMILARITY_WARNING = 0.9;

export interface SimilarPair {
  a: number;
  b: number;
  similarity: number;
}

/** Pares con similitud ≥ umbral, de mayor a menor. Índices sobre `vectors`. */
export const similarPairs = (vectors: number[][], threshold = SIMILARITY_WARNING): SimilarPair[] => {
  const out: SimilarPair[] = [];
  for (let a = 0; a < vectors.length; a++) {
    for (let b = a + 1; b < vectors.length; b++) {
      const similarity = cosineSimilarity(vectors[a], vectors[b]);
      if (similarity >= threshold) out.push({ a, b, similarity });
    }
  }
  return out.sort((x, y) => y.similarity - x.similarity);
};

/** Inversa por Gauss-Jordan con pivote; null si la matriz es (casi) singular. */
const invert = (a: number[][]): number[][] | null => {
  const n = a.length;
  const m = a.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
    if (Math.abs(m[piv][c]) < 1e-10) return null;
    [m[c], m[piv]] = [m[piv], m[c]];
    const d = m[c][c];
    for (let k = 0; k < 2 * n; k++) m[c][k] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c];
      if (f !== 0) for (let k = 0; k < 2 * n; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((row) => row.slice(n));
};

/**
 * Dispersión por desmezclado, ESTIMADA. spread[j][i] = cuánto ensucia el
 * fluorocromo j (brillante) la medida del fluorocromo i.
 *
 * Modelo: desmezclado por mínimos cuadrados (W = (MᵀM)⁻¹Mᵀ) y ruido de fotones
 * (la varianza de cada detector es proporcional a su señal). Para una célula
 * con solo el fluorocromo j, la varianza del canal desmezclado i es
 * Σ_d W[i][d]² · M[d][j]; se devuelve su raíz. Es relativa: sirve para comparar
 * pares dentro de un panel. NO es la SSM medida de Cytek.
 * null si hay menos de dos firmas o dos son indistinguibles.
 */
export const spreadMatrix = (vectors: number[][]): number[][] | null => {
  if (vectors.length < 2) return null;
  const m = vectors.map((v) => {
    const max = Math.max(...v);
    return max > 0 ? v.map((x) => x / max) : v;
  });
  const inv = invert(m.map((a) => m.map((b) => dot(a, b))));
  if (!inv) return null;
  const nDet = m[0].length;
  const w = inv.map((row) => Array.from({ length: nDet }, (_, d) => row.reduce((s, x, k) => s + x * m[k][d], 0)));
  return m.map((mj, j) =>
    w.map((wi, i) => (i === j ? 0 : Math.sqrt(wi.reduce((s, x, d) => s + x * x * Math.max(0, mj[d]), 0)))),
  );
};
