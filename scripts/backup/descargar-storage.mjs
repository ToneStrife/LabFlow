// Descarga TODOS los archivos de TODOS los buckets de Supabase Storage.
// Solo lee (listar + descargar). Uso: node descargar-storage.mjs DIRECTORIO
// Variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const clave = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const destino = resolve(process.argv[2] || '');
if (!url || !clave || !process.argv[2]) {
  console.error('Uso: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node descargar-storage.mjs DIRECTORIO');
  process.exit(1);
}
const cabeceras = { Authorization: `Bearer ${clave}`, apikey: clave };

async function api(ruta, opciones = {}, intentos = 4) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(`${url}/storage/v1/${ruta}`, { ...opciones, headers: { ...cabeceras, ...(opciones.headers || {}) } });
      if (!r.ok) throw new Error(`HTTP ${r.status} en ${ruta}`);
      return r;
    } catch (e) {
      if (i >= intentos) throw e;
      await new Promise((ok) => setTimeout(ok, 1000 * i));
    }
  }
}

// Lista recursivamente (las carpetas aparecen con id === null).
async function listar(bucket, prefijo = '') {
  const archivos = [];
  for (let offset = 0; ; offset += 100) {
    const r = await api(`object/list/${encodeURIComponent(bucket)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix: prefijo, limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    const lote = await r.json();
    for (const it of lote) {
      const ruta = prefijo ? `${prefijo}/${it.name}` : it.name;
      if (it.id === null) archivos.push(...(await listar(bucket, ruta)));
      else archivos.push({ ruta, tam: Number(it.metadata?.size ?? 0) });
    }
    if (lote.length < 100) break;
  }
  return archivos;
}

const buckets = await (await api('bucket')).json();
const resumen = [];
let fallos = 0;
for (const b of buckets) {
  const archivos = await listar(b.name);
  let descargados = 0;
  let bytes = 0;
  for (const a of archivos) {
    const dst = resolve(join(destino, b.name, a.ruta));
    if (!dst.startsWith(destino + sep)) { console.error(`Ruta sospechosa omitida: ${a.ruta}`); fallos++; continue; }
    try {
      const r = await api(`object/${encodeURIComponent(b.name)}/${a.ruta.split('/').map(encodeURIComponent).join('/')}`);
      const buf = Buffer.from(await r.arrayBuffer());
      await mkdir(dirname(dst), { recursive: true });
      await writeFile(dst, buf);
      descargados++;
      bytes += buf.length;
    } catch (e) {
      console.error(`Fallo al descargar ${b.name}/${a.ruta}: ${e.message}`);
      fallos++;
    }
  }
  console.log(`bucket ${b.name}: ${descargados}/${archivos.length} archivos, ${bytes} bytes`);
  resumen.push({ bucket: b.name, publico: b.public, listados: archivos.length, descargados, bytes });
}
await mkdir(destino, { recursive: true });
await writeFile(join(destino, 'MANIFIESTO.json'), JSON.stringify({ fecha: new Date().toISOString(), buckets: resumen }, null, 2));
if (fallos > 0) {
  console.error(`${fallos} archivo(s) no se pudieron copiar`);
  process.exit(1);
}
