/**
 * Pantalla de consentimiento OAuth (conector MCP para Claude y similares).
 *
 * Supabase Auth manda aquí a la persona con `?authorization_id=…` cuando una
 * aplicación externa pide entrar con su cuenta de LabFlow. La ruta va en el
 * path (no en el hash) porque es Supabase quien construye la dirección:
 * Site URL + ruta de autorización. Ver docs/conector-mcp.md.
 */
export const RUTA_CONSENTIMIENTO = "/oauth/consent";

export const esRutaDeConsentimiento = (pathname: string): boolean =>
  pathname.replace(/\/+$/, "").endsWith(RUTA_CONSENTIMIENTO);

const ANFITRIONES_LOCALES = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Sitios a los que vuelve el conector oficial de Claude. Cualquier otra
 * aplicación se enseña como «no verificada»: con el registro dinámico de
 * clientes activado, cualquiera puede registrar una que se llame «Claude».
 */
const ANFITRIONES_DE_CONFIANZA = new Set(["claude.ai", "claude.com"]);

const MAX_NOMBRE_APLICACION = 60;

const comoUrl = (destino: string): URL | null => {
  try {
    return new URL(destino);
  } catch {
    return null;
  }
};

const esLocal = (url: URL): boolean => url.protocol === "http:" && ANFITRIONES_LOCALES.has(url.hostname);

/**
 * Comprueba la dirección a la que hay que devolver a la persona. Solo se
 * navega a https o a http en la propia máquina (aplicaciones de escritorio);
 * nada de esquemas propios, que en el navegador pueden abrir otros programas.
 */
export const esRedireccionSegura = (destino: string): boolean => {
  const url = comoUrl(destino);
  return url !== null && (url.protocol === "https:" || esLocal(url));
};

/** La aplicación vuelve a un sitio conocido (Claude) o a la propia máquina. */
export const esDestinoDeConfianza = (destino: string): boolean => {
  const url = comoUrl(destino);
  if (!url) return false;
  return esLocal(url) || (url.protocol === "https:" && ANFITRIONES_DE_CONFIANZA.has(url.hostname));
};

/** Sitio al que se vuelve, para enseñarlo antes de autorizar. */
export const anfitrionDe = (destino: string): string => comoUrl(destino)?.host || destino;

/**
 * El nombre lo elige quien registra la aplicación: se le quitan los caracteres
 * de control y de dirección del texto y se acorta, para que no pueda disfrazar
 * la pantalla.
 */
export const nombreDeAplicacion = (nombre: string | null | undefined): string => {
  const limpio = (nombre ?? "")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!limpio) return "Una aplicación";
  return limpio.length > MAX_NOMBRE_APLICACION ? `${limpio.slice(0, MAX_NOMBRE_APLICACION)}…` : limpio;
};
