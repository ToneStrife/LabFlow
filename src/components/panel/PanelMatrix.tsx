import React from "react";
import { cn } from "@/lib/utils";
import { laserHex } from "./panel-colors";

export interface MatrixDetector {
  detector: string;
  laser_name: string;
  laser_nm: number;
  sort_order: number;
  center_nm?: number | null;
}

export interface MatrixRow {
  id: string;
  detector: string | null;
  marker: string;
  fluor: string;
  highlight: boolean;
  level?: "error" | "warning";
}

interface Props {
  detectors: MatrixDetector[];
  rows: MatrixRow[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

/**
 * Detectores con emisión parecida comparten fila, sea cual sea el láser. La
 * tolerancia es amplia (13 nm) para no abrir una fila por cada pequeña
 * diferencia entre láseres: quedan solo los huecos que tiene el citómetro.
 */
const emissionBins = (detectors: MatrixDetector[]): { nm: number; byLaser: Map<string, MatrixDetector> }[] => {
  const sorted = detectors
    .filter((d) => d.center_nm != null)
    .sort((a, b) => a.center_nm! - b.center_nm! || a.sort_order - b.sort_order);
  const bins: { nm: number; byLaser: Map<string, MatrixDetector> }[] = [];
  for (const d of sorted) {
    const last = bins[bins.length - 1];
    if (last && d.center_nm! - last.nm <= 13 && !last.byLaser.has(d.laser_name)) last.byLaser.set(d.laser_name, d);
    else bins.push({ nm: d.center_nm!, byLaser: new Map([[d.laser_name, d]]) });
  }
  return bins;
};

/**
 * Matriz del panel: una fila por emisión y, por cada láser, marcador y
 * fluorocromo. En gris, donde ese láser no tiene detector.
 */
const PanelMatrix: React.FC<Props> = ({ detectors, rows, selectedId, onSelect }) => {
  const lasers = React.useMemo(() => {
    const seen = new Map<string, MatrixDetector>();
    [...detectors].sort((a, b) => a.sort_order - b.sort_order).forEach((d) => !seen.has(d.laser_name) && seen.set(d.laser_name, d));
    return [...seen.values()];
  }, [detectors]);
  const bins = React.useMemo(() => emissionBins(detectors), [detectors]);
  const byDetector = React.useMemo(() => {
    const m = new Map<string, MatrixRow[]>();
    for (const r of rows) if (r.detector) m.set(r.detector, [...(m.get(r.detector) ?? []), r]);
    return m;
  }, [rows]);
  const known = new Set(detectors.map((d) => d.detector));
  const unplaced = rows.filter((r) => !r.detector || !known.has(r.detector));

  const rowButton = (r: MatrixRow, laser: string, part: "marker" | "fluor") => (
    <button
      key={r.id}
      type="button"
      onClick={() => onSelect(selectedId === r.id ? null : r.id)}
      aria-pressed={selectedId === r.id}
      title={`${r.marker} · ${r.fluor || "sin fluorocromo"}`}
      className={cn(
        "block w-full truncate border-b-2 px-2 py-1 text-center text-xs hover:bg-primary/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
        part === "marker" && "font-medium",
        r.highlight && "bg-yellow-100 dark:bg-yellow-900/40",
        selectedId === r.id && "bg-primary/15",
        r.level === "error" && "text-red-700 dark:text-red-300",
        r.level === "warning" && "text-amber-700 dark:text-amber-300",
      )}
      style={{ borderBottomColor: laserHex(laser) }}
    >
      {part === "marker" ? r.marker || "—" : r.fluor || "—"}
    </button>
  );

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] table-fixed border-collapse text-xs">
        <colgroup>
          <col className="w-16" />
          {lasers.map((l) => (
            <React.Fragment key={l.laser_name}>
              <col />
              <col />
            </React.Fragment>
          ))}
        </colgroup>
        <thead>
          <tr>
            <th className="border bg-card" />
            {lasers.map((l) => (
              <th
                key={l.laser_name}
                colSpan={2}
                className="border px-2 py-1.5 text-center font-semibold text-white"
                style={{ background: laserHex(l.laser_name) }}
              >
                {l.laser_name[0]} {l.laser_nm}
              </th>
            ))}
          </tr>
          <tr className="text-muted-foreground">
            <th className="border px-1 py-1 font-normal">Emisión</th>
            {lasers.map((l) => (
              <React.Fragment key={l.laser_name}>
                <th className="border px-1 py-1 font-normal">Marcador</th>
                <th className="border px-1 py-1 font-normal">Fluorocromo</th>
              </React.Fragment>
            ))}
          </tr>
        </thead>
        <tbody>
          {bins.map((bin) => (
            <tr key={bin.nm}>
              <th scope="row" className="border px-1 py-1 text-center font-normal tabular-nums text-muted-foreground">
                {Math.round(bin.nm)}
              </th>
              {lasers.map((l) => {
                const det = bin.byLaser.get(l.laser_name);
                if (!det) {
                  return (
                    <td
                      key={l.laser_name}
                      colSpan={2}
                      title={`El láser ${l.laser_name} no tiene detector en esta emisión`}
                      className="border bg-muted/40 text-center text-[10px] text-muted-foreground/40"
                    >
                      ·
                    </td>
                  );
                }
                const rs = byDetector.get(det.detector) ?? [];
                if (rs.length === 0) {
                  return (
                    <React.Fragment key={l.laser_name}>
                      <td className="border px-1 text-center text-[10px] text-muted-foreground/60">{det.detector}</td>
                      <td className="border" />
                    </React.Fragment>
                  );
                }
                return (
                  <React.Fragment key={l.laser_name}>
                    <td className="border p-0 align-top">{rs.map((r) => rowButton(r, l.laser_name, "marker"))}</td>
                    <td className="border p-0 align-top">{rs.map((r) => rowButton(r, l.laser_name, "fluor"))}</td>
                  </React.Fragment>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {unplaced.length > 0 && (
        <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
          Sin detector asignado:{" "}
          {unplaced.map((r, i) => (
            <React.Fragment key={r.id}>
              {i > 0 && ", "}
              <button type="button" className="underline" onClick={() => onSelect(r.id)}>
                {r.marker} {r.fluor}
              </button>
            </React.Fragment>
          ))}
        </p>
      )}
    </div>
  );
};

export default PanelMatrix;
