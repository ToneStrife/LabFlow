import React from "react";
import { laserHex } from "./panel-colors";

export interface SpectrumSeries {
  id: string;
  /** «CD19 · APC-Fire 810» */
  label: string;
  color: string;
  /** Señal (0–100) en cada detector, en el orden de `detectors`; null si no hay firma */
  vector: number[] | null;
}

interface Props {
  series: SpectrumSeries[];
  detectors: { detector: string; laser_name: string }[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

/** Firmas espectrales del panel sobre los detectores del citómetro, con la banda de láseres debajo. */
const PanelSpectrum: React.FC<Props> = ({ series, detectors, selectedId, onSelect }) => {
  const W = 900;
  const H = 210;
  const pad = { l: 30, r: 10, t: 8, b: 40 };
  const n = Math.max(detectors.length - 1, 1);
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / n;
  const y = (v: number) => pad.t + (1 - Math.min(100, Math.max(0, v)) / 100) * (H - pad.t - pad.b);
  const step = (W - pad.l - pad.r) / n;
  const drawn = series.filter((s) => s.vector);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full min-w-[560px]"
      role="img"
      aria-label="Firmas espectrales de los fluorocromos del panel"
      onClick={() => onSelect(null)}
    >
      {[0, 20, 40, 60, 80, 100].map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={0.5} />
          <text x={pad.l - 4} y={y(v) + 3} textAnchor="end" className="fill-muted-foreground" fontSize={9}>
            {v}
          </text>
        </g>
      ))}
      {detectors.map((d, i) => (
        <g key={d.detector}>
          <line x1={x(i)} x2={x(i)} y1={pad.t} y2={H - pad.b} className="stroke-border" strokeWidth={0.3} />
          {/* banda de láser bajo el eje */}
          <rect x={x(i) - step / 2} y={H - pad.b} width={step} height={5} fill={laserHex(d.laser_name)} />
          <text
            x={x(i)}
            y={H - pad.b + 14}
            fontSize={8}
            textAnchor="end"
            transform={`rotate(-60 ${x(i)} ${H - pad.b + 14})`}
            className="fill-muted-foreground"
          >
            {d.detector}
          </text>
        </g>
      ))}
      {drawn.map((s) => {
        const dim = selectedId !== null && selectedId !== s.id;
        return (
          <polyline
            key={s.id}
            fill="none"
            stroke={s.color}
            strokeWidth={selectedId === s.id ? 3 : 1.5}
            strokeLinejoin="round"
            opacity={dim ? 0.2 : 1}
            className="cursor-pointer"
            points={s.vector!.map((v, k) => `${x(k)},${y(v)}`).join(" ")}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(selectedId === s.id ? null : s.id);
            }}
          >
            <title>{s.label}</title>
          </polyline>
        );
      })}
      {drawn.length === 0 && (
        <text x={W / 2} y={H / 2 - 10} textAnchor="middle" className="fill-muted-foreground" fontSize={12}>
          Añade fluorocromos para ver sus firmas
        </text>
      )}
    </svg>
  );
};

export default PanelSpectrum;
