/**
 * Colocación de muestras en la cuadrícula de una caja de CryoVault.
 * Lógica pura (sin base de datos), que se prueba con scripts/probar-mcp.mjs.
 */
import { ErrorDeHerramienta } from "./protocolo.ts";

export interface Celda {
  fila: number;
  columna: number;
}

export type Orden = "por_filas" | "por_columnas";

/** Las filas se nombran con una letra (A-Z), como en la web y en la base de datos. */
export const MAX_FILAS = 26;
export const MAX_COLUMNAS = 50;

/** La caja se puede recorrer y nombrar celda a celda (la web deja crear cajas de cualquier tamaño). */
export const cabeEnCuadricula = (caja: { filas: number; columnas: number }): boolean =>
  caja.filas >= 1 && caja.filas <= MAX_FILAS && caja.columnas >= 1 && caja.columnas <= MAX_COLUMNAS;

const FORMA_POSICION = /^([A-Za-z])\s*0*(\d{1,2})$/;

/** Fila 1, columna 3 → «A3» (igual que `cv_position_label`). */
export const etiquetaDe = ({ fila, columna }: Celda): string => `${String.fromCharCode(64 + fila)}${columna}`;

/** «a3» o «A 03» → fila 1, columna 3; null si no tiene forma de posición. */
export const leerPosicion = (texto: string): Celda | null => {
  const partes = FORMA_POSICION.exec(texto.trim());
  if (!partes) return null;
  const celda = { fila: partes[1].toUpperCase().charCodeAt(0) - 64, columna: Number(partes[2]) };
  return celda.columna >= 1 ? celda : null;
};

const clave = (celda: Celda): string => `${celda.fila}:${celda.columna}`;

/** Todas las celdas de la caja en el orden en que se rellenan. */
const recorrer = (filas: number, columnas: number, orden: Orden): Celda[] => {
  const celdas: Celda[] = [];
  const [externo, interno] = orden === "por_filas" ? [filas, columnas] : [columnas, filas];
  for (let a = 1; a <= externo; a++) {
    for (let b = 1; b <= interno; b++) {
      celdas.push(orden === "por_filas" ? { fila: a, columna: b } : { fila: b, columna: a });
    }
  }
  return celdas;
};

export const celdasLibres = (filas: number, columnas: number, ocupadas: readonly Celda[], orden: Orden = "por_filas"): Celda[] => {
  const tomadas = new Set(ocupadas.map(clave));
  return recorrer(filas, columnas, orden).filter((celda) => !tomadas.has(clave(celda)));
};

export interface Dimensiones {
  nombre: string;
  filas: number;
  columnas: number;
}

/**
 * Decide la celda de cada muestra, en el orden de la lista. Las que traen
 * posición la conservan; las demás ocupan las celdas libres que queden, en el
 * orden pedido. Si algo no cabe o choca, no se coloca nada y se explica por qué.
 */
export const colocar = (
  caja: Dimensiones,
  ocupadas: readonly Celda[],
  pedidas: readonly { codigo: string; posicion: string | null }[],
  orden: Orden,
): Celda[] => {
  const tomadas = new Map(ocupadas.map((celda) => [clave(celda), "otra muestra de la caja"]));
  const fijas = pedidas.map((pedida) => {
    if (pedida.posicion === null) return null;
    const celda = leerPosicion(pedida.posicion);
    if (!celda) {
      throw new ErrorDeHerramienta(`«${pedida.posicion}» no es una posición válida para «${pedida.codigo}». Se escribe con la letra de la fila y el número de la columna, por ejemplo A3.`);
    }
    if (celda.fila > caja.filas || celda.columna > caja.columnas) {
      throw new ErrorDeHerramienta(
        `La posición ${etiquetaDe(celda)} de «${pedida.codigo}» no existe en la caja «${caja.nombre}», que tiene ${caja.filas} filas y ${caja.columnas} columnas (hasta ${etiquetaDe({ fila: caja.filas, columna: caja.columnas })}).`
      );
    }
    const ocupante = tomadas.get(clave(celda));
    if (ocupante) throw new ErrorDeHerramienta(`La posición ${etiquetaDe(celda)} que se pide para «${pedida.codigo}» ya está ocupada por ${ocupante}.`);
    tomadas.set(clave(celda), `«${pedida.codigo}»`);
    return celda;
  });

  const libres = recorrer(caja.filas, caja.columnas, orden).filter((celda) => !tomadas.has(clave(celda)));
  const sinPosicion = fijas.filter((celda) => celda === null).length;
  if (sinPosicion > libres.length) {
    throw new ErrorDeHerramienta(
      `No caben: hay ${sinPosicion} muestras sin posición indicada y en la caja «${caja.nombre}» solo quedan ${libres.length} celdas libres. Repártelas en más de una caja.`
    );
  }
  let siguiente = 0;
  return fijas.map((celda) => celda ?? libres[siguiente++]);
};
