import React from "react";
import { cn } from "@/lib/utils";

interface Props {
  items: { id: string; fluor: string; marker: string }[];
  /** spread[j][i]: dispersión que el fluorocromo j (fila) mete en el i (columna). null si no se puede calcular. */
  spread: number[][] | null;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

const fmt = (v: number) => (v < 0.005 ? "0" : v.toFixed(2).replace(".", ","));

/**
 * Matriz de dispersión por desmezclado, ESTIMADA a partir de las firmas (ruido
 * de fotones). No es la SSM medida de Cytek: sirve para comparar pares dentro
 * del panel, no como valor absoluto.
 */
const SpreadMatrix: React.FC<Props> = ({ items, spread, selectedId, onSelect }) => {
  if (items.length < 2) {
    return <p className="p-4 text-sm text-muted-foreground">Hacen falta al menos dos fluorocromos con firma espectral.</p>;
  }
  if (!spread) {
    return (
      <p className="p-4 text-sm text-amber-700 dark:text-amber-300">
        No se puede calcular: hay dos fluorocromos con firmas indistinguibles en este citómetro.
      </p>
    );
  }
  const max = Math.max(...spread.flat(), 1e-9);
  const rowSum = spread.map((r) => r.reduce((s, v) => s + v, 0));
  const colSum = items.map((_, i) => spread.reduce((s, r) => s + r[i], 0));
  const shade = (v: number) => ({
    background: `rgba(234, 179, 8, ${Math.min(1, v / max).toFixed(2)})`,
    color: v / max > 0.25 ? "#000" : undefined,
  });
  return (
    <div className="overflow-x-auto">
      <table className="border-collapse text-[11px]">
        <thead>
          <tr>
            <th className="border px-2 py-1 text-left font-normal text-muted-foreground">mete ↓ · recibe →</th>
            {items.map((c) => (
              <th key={c.id} className={cn("h-44 w-10 border align-bottom font-normal", selectedId === c.id && "bg-primary/15")}>
                <span className="inline-block origin-bottom-left translate-x-6 -rotate-90 whitespace-nowrap">{c.fluor}</span>
              </th>
            ))}
            <th className="border px-2 py-1 font-medium">Total</th>
          </tr>
        </thead>
        <tbody>
          {items.map((row, j) => (
            <tr key={row.id}>
              <th scope="row" className={cn("border px-2 py-1 text-left font-normal", selectedId === row.id && "bg-primary/15")}>
                <button type="button" className="whitespace-nowrap" title={row.marker} onClick={() => onSelect(selectedId === row.id ? null : row.id)}>
                  {row.fluor}
                </button>
              </th>
              {items.map((col, i) =>
                i === j ? (
                  <td key={col.id} className="h-7 w-10 border bg-muted" />
                ) : (
                  <td
                    key={col.id}
                    title={`${row.fluor} dispersa en ${col.fluor}: ${fmt(spread[j][i])}`}
                    className="h-7 w-10 border text-center tabular-nums"
                    style={shade(spread[j][i])}
                  >
                    {fmt(spread[j][i])}
                  </td>
                ),
              )}
              <td className="border px-2 text-right font-medium tabular-nums">{fmt(rowSum[j])}</td>
            </tr>
          ))}
          <tr>
            <th scope="row" className="border px-2 py-1 text-left font-medium">
              Total
            </th>
            {colSum.map((v, i) => (
              <td key={items[i].id} className="border text-center font-medium tabular-nums">
                {fmt(v)}
              </td>
            ))}
            <td className="border" />
          </tr>
        </tbody>
      </table>
      <p className="mt-2 max-w-3xl text-xs text-muted-foreground">
        Cuánto dispersa el fluorocromo de la fila en el de la columna; cuanto más bajo, mejor. Es una estimación propia,
        no la SSM de Cytek: sale de las firmas públicas suponiendo solo ruido de fotones, sin el brillo real de cada
        fluorocromo. En un panel de 13 colores comparado con Cytek Cloud ordena los pares de forma parecida (correlación
        0,84), pero los valores son más bajos y se queda corta con los fluorocromos muy brillantes, como PE.
      </p>
    </div>
  );
};

export default SpreadMatrix;
