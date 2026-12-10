/**
 * Lab activo según el dominio. Cada laboratorio vive en su subdominio
 * (cardio.lab-flow.es…): el primer tramo es el `slug` del lab. El lab por
 * defecto (FarBioQ) no tiene subdominio: vive en el dominio base, lab-flow.es.
 *
 * - En un subdominio de BASE_DOMAIN, manda el subdominio.
 * - En el dominio base, en `www`/`app` o en el dominio actual de producción,
 *   se usa el lab por defecto (FarBioQ) para no romper lo que ya funciona.
 * - Solo en desarrollo (localhost) y previews de Vercel se puede forzar con
 *   `?lab=cardio`. En un dominio de producción esa vía no existe.
 *
 * Que el cliente diga cuál es su lab NO concede acceso: la base de datos solo
 * deja ver los labs de los que la persona es miembro, y esta cabecera solo
 * acota a uno de ellos.
 */

const RESERVADOS = new Set(["www", "app", "api", "admin", "mail", "auth", "static"]);

export const BASE_DOMAIN = (
  (import.meta.env.VITE_BASE_DOMAIN as string | undefined) || "lab-flow.es"
).toLowerCase();

export const DEFAULT_LAB_SLUG = (
  (import.meta.env.VITE_DEFAULT_LAB_SLUG as string | undefined) || "farbioq"
).toLowerCase();

const CLAVE_PRUEBAS = "labflow.lab-pruebas";

const esEntornoDePruebas = (host: string): boolean =>
  host === "localhost" ||
  host === "127.0.0.1" ||
  host.endsWith(".localhost") ||
  host.endsWith(".vercel.app");

const slugValido = (valor: string | null | undefined): valor is string =>
  Boolean(valor && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(valor));

export const resolveLabSlug = (loc: Pick<Location, "hostname" | "search"> = window.location): string => {
  const host = loc.hostname.toLowerCase();

  if (host.endsWith(`.${BASE_DOMAIN}`)) {
    const sub = host.slice(0, -(BASE_DOMAIN.length + 1));
    if (!sub.includes(".") && !RESERVADOS.has(sub)) return sub;
    return DEFAULT_LAB_SLUG;
  }
  if (host === BASE_DOMAIN) return DEFAULT_LAB_SLUG;

  if (esEntornoDePruebas(host)) {
    try {
      const pedido = new URLSearchParams(loc.search).get("lab")?.toLowerCase();
      if (slugValido(pedido)) {
        sessionStorage.setItem(CLAVE_PRUEBAS, pedido);
        return pedido;
      }
      const guardado = sessionStorage.getItem(CLAVE_PRUEBAS);
      if (slugValido(guardado)) return guardado;
    } catch {
      // sin sessionStorage: se usa el lab por defecto
    }
  }
  return DEFAULT_LAB_SLUG;
};

/** Se calcula una vez al cargar: cambiar de lab es cambiar de dirección. */
export const ACTIVE_LAB_SLUG: string = resolveLabSlug();

/** Host de un lab: el lab por defecto vive en el dominio base, sin subdominio. */
const hostDeLab = (slug: string): string =>
  slug.toLowerCase() === DEFAULT_LAB_SLUG ? BASE_DOMAIN : `${slug}.${BASE_DOMAIN}`;

/** Dirección de otro lab, para el selector. */
export const labUrl = (
  slug: string,
  loc: Pick<Location, "hostname" | "port" | "protocol" | "origin" | "pathname"> = window.location
): string => {
  const host = loc.hostname.toLowerCase();
  const puerto = loc.port ? `:${loc.port}` : "";
  if (host === BASE_DOMAIN || host.endsWith(`.${BASE_DOMAIN}`)) {
    return `${loc.protocol}//${hostDeLab(slug)}${puerto}/`;
  }
  if (esEntornoDePruebas(host)) {
    return `${loc.origin}${loc.pathname}?lab=${encodeURIComponent(slug)}#/dashboard`;
  }
  // Dominio de producción anterior a las subwebs: se manda al subdominio del lab.
  return `${loc.protocol}//${hostDeLab(slug)}/`;
};
