/**
 * Deja pasar solo URLs de imagen que el navegador puede mostrar sin riesgo:
 * `blob:` (la vista previa de un archivo que la persona acaba de elegir),
 * `https:` y `http:` (las imágenes ya subidas). Cualquier otro esquema
 * (`javascript:`, `data:`…) se descarta.
 *
 * Es una barrera a propósito, aunque la fuente sea el propio archivo de la
 * persona: así el origen de la URL no importa a la hora de pintarla.
 */
const ESQUEMA_SEGURO = /^(blob:|https?:\/\/)/i;

export function urlImagenSegura(url: string | null | undefined): string | undefined {
  if (url && ESQUEMA_SEGURO.test(url)) return url;
  return undefined;
}
