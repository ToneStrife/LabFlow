import React from "react";
import { SIMILARITY_WARNING } from "@/lib/spectral";
import { cn } from "@/lib/utils";

interface Props {
  items: { id: string; fluor: string; marker: string }[];
  /** sim[i][j] entre 0 y 1, en el orden de `items` */
  sim: number[][];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

const fmt = (v: number) => (v >= 0.995 ? "1" : v < 0.005 ? "0" : v.toFixed(2).replace(".", ","));

/** Matriz triangular de similitud entre los fluorocromos del panel: más oscuro, más parecidos. */
const SimilarityMatrix: React.FC<Props> = ({ items, sim, selectedId, onSelect }) => {
  if (items.length < 2) {
    return <p className="p-4 text-sm text-muted-foreground">Hacen falta al menos dos fluorocromos con firma espectral.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="border-collapse text-[11px]">
        <tbody>
          {items.map((row, i) => (
            <tr key={row.id}>
              <th scope="row" className={cn("border px-2 py-1 text-center font-normal", selectedId === row.id && "bg-primary/15")}>
                <button type="button" className="whitespace-nowrap" title={row.marker} onClick={() => onSelect(selectedId === row.id ? null : row.id)}>
                  {row.fluor}
                </button>
              </th>
              {items.slice(0, i + 1).map((col, j) => {
                const v = i === j ? 1 : sim[i][j];
                const alto = i !== j && v >= SIMILARITY_WARNING;
                return (
                  <td
                    key={col.id}
                    title={`${row.fluor} / ${col.fluor}: ${fmt(v)}`}
                    className={cn(
                      "h-7 w-10 border text-center tabular-nums",
                      i === j && "bg-muted font-medium",
                      alto && "font-bold outline outline-2 -outline-offset-2 outline-red-500",
                    )}
                    style={
                      i === j
                        ? undefined
                        : { background: `rgba(30, 64, 125, ${Math.min(1, v).toFixed(2)})`, color: v > 0.45 ? "#fff" : undefined }
                    }
                  >
                    {fmt(v)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted-foreground">
        Con borde rojo, los pares con similitud ≥ {SIMILARITY_WARNING.toLocaleString("es-ES")}: conviene separarlos o cambiar uno.
      </p>
    </div>
  );
};

export default SimilarityMatrix;
