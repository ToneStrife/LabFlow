/** Búsqueda de texto en la base de datos. Sin dependencias, para poder probarlo con Node. */

/**
 * Patrón de `ilike` que busca el texto tal cual: `%`, `_` y `\` van escapados.
 * PostgREST además trata `*` como comodín y no admite escaparlo, así que se
 * cambia por «un carácter cualquiera».
 */
export const patronDeBusqueda = (buscado: string): string =>
  `%${buscado.replace(/[\\%_]/g, "\\$&").replace(/\*/g, "_")}%`;
