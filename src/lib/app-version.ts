/**
 * Detecta que se ha publicado una versión nueva mientras la pestaña seguía
 * abierta. Cada build cambia el nombre del script de entrada
 * (`assets/index-<hash>.js`), así que basta comparar el que cargó esta pestaña
 * con el que anuncia el `index.html` publicado ahora.
 */

const SELECTOR_ENTRADA = 'script[type="module"][src]';

/** Script de entrada que declara un `index.html`, o null si no lo tiene. */
export const entryScriptFromHtml = (html: string): string | null => {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return doc.querySelector(SELECTOR_ENTRADA)?.getAttribute("src") ?? null;
};

/** Script de entrada con el que arrancó esta pestaña. */
export const loadedEntryScript = (): string | null =>
  document.querySelector(SELECTOR_ENTRADA)?.getAttribute("src") ?? null;

/**
 * true solo cuando se ha podido leer la versión publicada y es distinta de la
 * cargada. Sin red, con una respuesta rara o en desarrollo devuelve false:
 * ante la duda no se molesta a nadie.
 */
export const hasNewVersion = async (signal?: AbortSignal): Promise<boolean> => {
  const cargado = loadedEntryScript();
  if (!cargado) return false;

  const respuesta = await fetch(`${import.meta.env.BASE_URL}index.html`, {
    cache: "no-store",
    signal,
  });
  if (!respuesta.ok) return false;

  const publicado = entryScriptFromHtml(await respuesta.text());
  return publicado !== null && publicado !== cargado;
};
