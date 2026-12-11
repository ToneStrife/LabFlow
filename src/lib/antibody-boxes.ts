// Cajas de anticuerpos: una lista propia (nombre, color, sede) para no escribir
// el nombre cada vez. Cada vial físico está en una caja.

export interface AbBox {
  id: string;
  lab_id: string | null;
  sede_id: string | null;
  name: string;
  color: string | null;
  created_at: string;
}

export interface BoxColor {
  id: string;
  label: string;
  /** Clase de Tailwind del punto de color */
  dot: string;
}

export const BOX_COLORS: BoxColor[] = [
  { id: "amarillo", label: "Amarillo", dot: "bg-yellow-400" },
  { id: "naranja", label: "Naranja", dot: "bg-orange-500" },
  { id: "rojo", label: "Rojo", dot: "bg-red-500" },
  { id: "rosa", label: "Rosa", dot: "bg-pink-400" },
  { id: "morado", label: "Morado", dot: "bg-purple-500" },
  { id: "azul", label: "Azul", dot: "bg-blue-500" },
  { id: "verde", label: "Verde", dot: "bg-green-500" },
  { id: "gris", label: "Gris", dot: "bg-slate-400" },
  { id: "blanco", label: "Blanco", dot: "bg-white" },
  { id: "negro", label: "Negro", dot: "bg-slate-900" },
];

const NO_COLOR_DOT = "bg-transparent";

const COLOR_WORD: Record<string, RegExp> = {
  amarillo: /^amarill[oa]s?$/,
  naranja: /^naranjas?$/,
  rojo: /^roj[oa]s?$/,
  rosa: /^rosas?$/,
  morado: /^(morad[oa]s?|lilas?|violetas?)$/,
  azul: /^azul(es)?$/,
  verde: /^verdes?$/,
  gris: /^gris(es)?$/,
  blanco: /^blanc[oa]s?$/,
  negro: /^negr[oa]s?$/,
};

export const boxDotClass = (color: string | null | undefined): string =>
  BOX_COLORS.find((c) => c.id === color)?.dot ?? NO_COLOR_DOT;

/** Color que sugiere el propio nombre («Caja Amarilla en uso» → amarillo). */
export const guessBoxColor = (name: string): string | null => {
  const words = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
  // La primera palabra del nombre que sea un color (con su femenino o plural)
  for (const w of words) {
    const hit = BOX_COLORS.find((c) => COLOR_WORD[c.id].test(w));
    if (hit) return hit.id;
  }
  return null;
};

/** Cajas que se ofrecen en una sede: las suyas y las de todo el laboratorio. */
export const boxesForSede = (boxes: AbBox[], sedeId: string | null): AbBox[] =>
  boxes
    .filter((b) => !sedeId || b.sede_id === sedeId || b.sede_id === null)
    .sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));

/** La caja con ese nombre (sin mirar mayúsculas ni espacios), si existe. */
export const findBoxByName = (boxes: AbBox[], name: string | null | undefined): AbBox | null => {
  const n = (name ?? "").trim().toLowerCase();
  if (!n) return null;
  return boxes.find((b) => b.name.trim().toLowerCase() === n) ?? null;
};
