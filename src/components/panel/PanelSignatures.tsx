import React from "react";
import { cn } from "@/lib/utils";
import { laserHex } from "./panel-colors";
import type { SpectrumSeries } from "./PanelSpectrum";

interface Props {
  series: SpectrumSeries[];
  detectors: { detector: string; laser_name: string }[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

/** Firma de cada fluorocromo por separado: una barra por detector, del color de su láser. */
const PanelSignatures: React.FC<Props> = ({ series, detectors, selectedId, onSelect }) => {
  const drawn = series.filter((s) => s.vector);
  if (drawn.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">Ningún fluorocromo del panel tiene firma espectral.</p>;
  }
  const W = 420;
  const H = 130;
  const pad = { l: 24, r: 4, t: 6, b: 26 };
  const bw = (W - pad.l - pad.r) / Math.max(detectors.length, 1);
  const y = (v: number) => pad.t + (1 - Math.min(100, Math.max(0, v)) / 100) * (H - pad.t - pad.b);
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {drawn.map((s) => (
        <button
          key={s.id}
          type="button"
          aria-pressed={selectedId === s.id}
          onClick={() => onSelect(selectedId === s.id ? null : s.id)}
          className={cn(
            "rounded-md border p-2 text-left hover:bg-muted/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
            selectedId === s.id && "border-primary bg-primary/5",
          )}
        >
          <span className="flex items-center gap-1.5 text-xs font-medium">
            <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: s.color }} />
            <span className="truncate">{s.label}</span>
          </span>
          <svg viewBox={`0 0 ${W} ${H}`} className="mt-1 w-full" role="img" aria-label={`Firma de ${s.label}`}>
            {[0, 50, 100].map((v) => (
              <g key={v}>
                <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={0.5} />
                <text x={pad.l - 3} y={y(v) + 3} textAnchor="end" className="fill-muted-foreground" fontSize={8}>
                  {v}
                </text>
              </g>
            ))}
            {detectors.map((d, i) => {
              const v = s.vector![i] ?? 0;
              return (
                <g key={d.detector}>
                  <rect x={pad.l + i * bw + 0.5} y={y(v)} width={Math.max(bw - 1, 1)} height={H - pad.b - y(v)} fill={laserHex(d.laser_name)}>
                    <title>{`${d.detector}: ${Math.round(v)}`}</title>
                  </rect>
                  {i % 2 === 0 && (
                    <text
                      x={pad.l + i * bw + bw / 2}
                      y={H - pad.b + 9}
                      fontSize={6.5}
                      textAnchor="end"
                      transform={`rotate(-60 ${pad.l + i * bw + bw / 2} ${H - pad.b + 9})`}
                      className="fill-muted-foreground"
                    >
                      {d.detector}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </button>
      ))}
    </div>
  );
};

export default PanelSignatures;
