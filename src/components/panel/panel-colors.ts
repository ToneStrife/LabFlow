/** Color de cada láser (cabeceras de la matriz, barras bajo el fluorocromo, eje del espectro). */
export const LASER_HEX: Record<string, string> = {
  UV: "#64748b",
  Violet: "#7c3aed",
  Blue: "#2563eb",
  YellowGreen: "#65a30d",
  Red: "#dc2626",
};
export const laserHex = (laser: string | null | undefined): string => (laser && LASER_HEX[laser]) || "#94a3b8";

/** Color propio de cada fluorocromo del panel: el mismo en la lista, el espectro y la matriz. */
export const seriesColor = (i: number, n: number): string =>
  `hsl(${Math.round((i * 360) / Math.max(n, 1))} 70% 45%)`;
