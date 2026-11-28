export function getAppOrigin() {
  return window.location.origin;
}

export function appPath(path: string) {
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${getAppOrigin()}${base}/#${normalized}`;
}

export function boxPath(boxId: string) {
  return `/cryovault/box/${boxId}`;
}

export function sampleSearchPath(sampleCode: string) {
  return `/cryovault/search?${new URLSearchParams({ code: sampleCode }).toString()}`;
}

export async function copyAppLink(path: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(appPath(path));
    return true;
  } catch {
    return false;
  }
}


