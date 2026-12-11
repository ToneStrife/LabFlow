// Sube a un proyecto Supabase NUEVO los archivos descomprimidos de una copia de Storage.
// Uso: node restaurar-storage.mjs DIRECTORIO_DESCOMPRIMIDO
// Variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  (del proyecto NUEVO)
// Estructura esperada: DIRECTORIO/<bucket>/<ruta...>. Los buckets deben existir
// (restaurar-db.sh los crea). Usa upsert, asi que puede repetirse sin problema.
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';

const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const clave = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const origen = resolve(process.argv[2] || '');
if (!url || !clave || !process.argv[2]) {
  console.error('Uso: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node restaurar-storage.mjs DIRECTORIO');
  process.exit(1);
}

async function* recorrer(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* recorrer(p);
    else yield p;
  }
}

let ok = 0, fallos = 0;
for await (const fichero of recorrer(origen)) {
  const rel = relative(origen, fichero).split(/[\\/]/);
  if (rel.length < 2) continue; // MANIFIESTO.json u otros sueltos
  const [bucket, ...resto] = rel;
  const ruta = resto.map(encodeURIComponent).join('/');
  const r = await fetch(`${url}/storage/v1/object/${encodeURIComponent(bucket)}/${ruta}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${clave}`, apikey: clave, 'x-upsert': 'true', 'Content-Type': 'application/octet-stream' },
    body: await readFile(fichero),
  });
  if (r.ok) ok++;
  else { fallos++; console.error(`Fallo ${bucket}/${resto.join('/')}: HTTP ${r.status}`); }
}
console.log(`Subidos: ${ok}, fallidos: ${fallos}`);
process.exit(fallos ? 1 : 0);
