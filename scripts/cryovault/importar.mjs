#!/usr/bin/env node
/**
 * Importa CryoVault (proyecto Supabase aparte) al módulo cv_* de LabFlow.
 *
 *   node scripts/cryovault/importar.mjs               simulación: no escribe nada
 *   node scripts/cryovault/importar.mjs --aplicar     escribe en LabFlow
 *   node scripts/cryovault/importar.mjs --verificar   compara origen y destino
 *
 * Garantías:
 *   · El ORIGEN solo se lee (únicamente `.select`). CryoVault no se toca.
 *   · Repetible: conserva los UUID originales y solo escribe lo que falta o ha
 *     cambiado, así que puede lanzarse otra vez en el corte final.
 *   · No borra nada del destino: lo que sobre se informa.
 *   · No crea usuarios ni miembros: los casa por email y lo que no case se informa.
 *
 * Variables de entorno (claves service_role de CADA proyecto; no se guardan en
 * ningún archivo):
 *   CV_SRC_URL  CV_SRC_KEY   proyecto de CryoVault   (solo lectura)
 *   CV_DST_URL  CV_DST_KEY   proyecto de LabFlow
 *
 * Mapeo (lab destino, sede de cada congelador, ...): scripts/cryovault/mapeo.json
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const aqui = dirname(fileURLToPath(import.meta.url));
let mapeo;
try {
  mapeo = JSON.parse(readFileSync(join(aqui, 'mapeo.json'), 'utf8'));
} catch {
  console.error('Falta scripts/cryovault/mapeo.json. Copia mapeo.ejemplo.json a mapeo.json y rellénalo.');
  process.exit(2);
}

const args = new Set(process.argv.slice(2));
const MODO = args.has('--aplicar') ? 'aplicar' : args.has('--verificar') ? 'verificar' : 'simular';

for (const v of ['CV_SRC_URL', 'CV_SRC_KEY', 'CV_DST_URL', 'CV_DST_KEY']) {
  if (!process.env[v]) {
    console.error(`Falta la variable de entorno ${v}.`);
    process.exit(2);
  }
}
if (process.env.CV_SRC_URL === process.env.CV_DST_URL) {
  console.error('Origen y destino son el mismo proyecto. Abortado.');
  process.exit(2);
}

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const src = createClient(process.env.CV_SRC_URL, process.env.CV_SRC_KEY, opts);
const dst = createClient(process.env.CV_DST_URL, process.env.CV_DST_KEY, opts);

const LAB = mapeo.labDestino;

// ------------------------------------------------------------------
// Definición de tablas, en orden de dependencia
// ------------------------------------------------------------------
const lab = () => ({ lab_id: LAB });
const TABLAS = [
  {
    src: 'freezers', dst: 'cv_freezers', quitar: ['laboratory'],
    extra: (r) => ({ lab_id: LAB, sede_id: mapeo.sedePorCongelador[r.name] ?? mapeo.sedePorDefecto ?? null }),
    usuarios: ['created_by'],
  },
  { src: 'racks', dst: 'cv_racks', extra: lab, usuarios: ['created_by'] },
  { src: 'boxes', dst: 'cv_boxes', extra: lab, usuarios: ['created_by', 'deleted_by'], ignorarAlComparar: ['occupancy'] },
  { src: 'samples', dst: 'cv_samples', quitar: ['laboratory'], extra: lab, usuarios: ['created_by', 'deleted_by'] },
  { src: 'sample_movements', dst: 'cv_sample_movements', usuarios: ['moved_by'] },
  { src: 'freezer_zones', dst: 'cv_freezer_zones' },
  { src: 'rack_zones', dst: 'cv_rack_zones' },
  {
    // Un solo ajuste por lab: se importa el del laboratorio principal.
    src: 'settings', dst: 'cv_settings', quitar: ['laboratory'], extra: lab,
    filtro: (r) => r.laboratory === mapeo.laboratorioOrigenPrincipal,
  },
  { src: 'audit_logs', dst: 'cv_audit_logs', extra: lab, usuarios: ['user_id'] },
];

// ------------------------------------------------------------------
// Utilidades
// ------------------------------------------------------------------
async function leerTodo(cli, tabla) {
  const filas = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await cli.from(tabla).select('*').order('id').range(desde, desde + 999);
    if (error) throw new Error(`${tabla}: ${error.message}`);
    filas.push(...data);
    if (data.length < 1000) break;
  }
  return filas;
}

function normalizar(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(v)) {
    const t = Date.parse(v);
    return Number.isNaN(t) ? v : new Date(t).toISOString();
  }
  if (typeof v === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/.test(v)) {
    const t = Date.parse(v.replace(' ', 'T').replace(/\+00$/, 'Z'));
    return Number.isNaN(t) ? v : new Date(t).toISOString();
  }
  if (Array.isArray(v)) return v.map(normalizar);
  if (typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, normalizar(v[k])]));
  }
  return v;
}
const huella = (fila, claves) =>
  JSON.stringify(Object.fromEntries(claves.map((k) => [k, normalizar(fila[k])])));

// src user id -> dst user id (por email). null si no hay equivalente.
async function mapaUsuarios() {
  const { data: perfiles, error } = await src.from('profiles').select('id,email,full_name,role,laboratory');
  if (error) throw new Error(`profiles (origen): ${error.message}`);

  const dstPorEmail = new Map();
  for (let page = 1; ; page++) {
    const { data, error: e } = await dst.auth.admin.listUsers({ page, perPage: 1000 });
    if (e) throw new Error(`auth.users (destino): ${e.message}`);
    for (const u of data.users) if (u.email) dstPorEmail.set(u.email.toLowerCase(), u.id);
    if (data.users.length < 1000) break;
  }

  const equivalencias = Object.fromEntries(
    Object.entries(mapeo.equivalenciasEmail ?? {}).map(([k, v]) => [k.toLowerCase(), v.toLowerCase()]),
  );
  const ignorados = new Set((mapeo.usuariosIgnorados ?? []).map((e) => e.toLowerCase()));

  const mapa = new Map();
  const sinCuenta = [];
  for (const p of perfiles) {
    const email = p.email?.toLowerCase();
    const id = email ? dstPorEmail.get(equivalencias[email] ?? email) : undefined;
    mapa.set(p.id, id ?? null);
    if (!id && !(email && ignorados.has(email))) sinCuenta.push(p);
  }
  for (const [origen, destino] of Object.entries(equivalencias)) {
    if (!dstPorEmail.has(destino)) {
      throw new Error(`La equivalencia ${origen} -> ${destino} apunta a una cuenta que no existe en LabFlow.`);
    }
  }
  return { mapa, perfiles, sinCuenta };
}

function transformar(t, fila, mapa) {
  const o = { ...fila };
  for (const c of t.quitar ?? []) delete o[c];
  for (const c of t.usuarios ?? []) if (o[c]) o[c] = mapa.get(o[c]) ?? null;
  return { ...o, ...(t.extra ? t.extra(fila) : {}) };
}

// ------------------------------------------------------------------
// Programa
// ------------------------------------------------------------------
async function main() {
  console.log(`\nCryoVault → LabFlow · modo: ${MODO.toUpperCase()}\n`);

  // Comprobaciones previas en el destino
  const { data: labFila, error: eLab } = await dst.from('labs').select('id,slug,features').eq('id', LAB).maybeSingle();
  if (eLab || !labFila) throw new Error(`El lab destino ${LAB} no existe en LabFlow.`);
  console.log(`Lab destino: ${labFila.slug} (funciones: ${(labFila.features ?? []).join(', ') || 'ninguna'})`);

  const sedesUsadas = [...new Set(Object.values(mapeo.sedePorCongelador).concat(mapeo.sedePorDefecto)).values()].filter(Boolean);
  if (sedesUsadas.length) {
    const { data: sedes } = await dst.from('sedes').select('id,lab_id').in('id', sedesUsadas);
    for (const s of sedesUsadas) {
      const f = (sedes ?? []).find((x) => x.id === s);
      if (!f) throw new Error(`La sede "${s}" no existe en LabFlow.`);
      if (f.lab_id !== LAB) throw new Error(`La sede "${s}" no es del lab destino.`);
    }
  }

  const { mapa, perfiles, sinCuenta } = await mapaUsuarios();
  const conCuenta = [...mapa.values()].filter(Boolean).length;
  console.log(`Usuarios de CryoVault: ${perfiles.length} · con cuenta en LabFlow: ${conCuenta} · ignorados (pruebas): ${(mapeo.usuariosIgnorados ?? []).length}`);
  for (const p of sinCuenta) {
    console.log(`  ⚠ sin cuenta en LabFlow: ${p.full_name ?? '?'} <${p.email}> (${p.role}). Sus registros quedarán sin autor.`);
  }

  const problemas = [];
  const resumen = [];

  for (const t of TABLAS) {
    const origen = (await leerTodo(src, t.src)).filter(t.filtro ?? (() => true));
    const destino = await leerTodo(dst, t.dst);
    const destPorId = new Map(destino.map((r) => [r.id, r]));

    const filasOrigen = origen.map((r) => transformar(t, r, mapa));
    const claves = Object.keys(filasOrigen[0] ?? {}).filter((k) => !(t.ignorarAlComparar ?? []).includes(k));

    const nuevas = [];
    const cambiadas = [];
    for (const f of filasOrigen) {
      const d = destPorId.get(f.id);
      if (!d) nuevas.push(f);
      else if (huella(f, claves) !== huella(d, claves)) cambiadas.push(f);
    }
    const idsOrigen = new Set(filasOrigen.map((f) => f.id));
    const sobran = destino.filter((d) => !idsOrigen.has(d.id));

    // Usuarios no resueltos
    let sinAutor = 0;
    for (const c of t.usuarios ?? []) {
      sinAutor += origen.filter((r) => r[c] && !mapa.get(r[c])).length;
    }

    resumen.push({
      tabla: t.dst, origen: origen.length, destino: destino.length,
      nuevas: nuevas.length, cambiadas: cambiadas.length, sobran: sobran.length, sinAutor,
    });

    if (MODO === 'aplicar') {
      const pendientes = [...nuevas, ...cambiadas];
      for (let i = 0; i < pendientes.length; i += 500) {
        const lote = pendientes.slice(i, i + 500);
        const { error } = await dst.from(t.dst).upsert(lote, { onConflict: 'id' });
        if (error) throw new Error(`${t.dst}: ${error.message}`);
      }
    }
  }

  console.table(resumen);

  if (MODO === 'aplicar') await aplicarPermisos(perfiles, mapa);
  else console.log('(Sin escribir. Los permisos individuales —solo lectura— se aplican con --aplicar.)');

  // Verificación (en aplicar se repite tras escribir)
  if (MODO !== 'simular') {
    console.log('\nVerificación tras la importación:');
    const fallos = await verificar(mapa);
    if (fallos.length) {
      console.error(`\n✖ ${fallos.length} problema(s):`);
      for (const f of fallos) console.error('  - ' + f);
      process.exit(1);
    }
    console.log('\n✔ Origen y destino coinciden.');
  } else {
    const pend = resumen.reduce((n, r) => n + r.nuevas + r.cambiadas, 0);
    console.log(`\nSimulación: ${pend} fila(s) por escribir. Nada se ha modificado.`);
  }

  void problemas;
}

// read_only de CryoVault → permiso individual cryovault.manage = false
async function aplicarPermisos(perfiles, mapa) {
  const solo = perfiles.filter((p) => p.role === 'read_only' && mapa.get(p.id));
  if (!solo.length) return;
  const filas = solo.map((p) => ({ user_id: mapa.get(p.id), permission_key: 'cryovault.manage', allowed: false }));
  const { error } = await dst.from('user_permissions').upsert(filas, { onConflict: 'user_id,permission_key' });
  if (error) throw new Error(`user_permissions: ${error.message}`);
  console.log(`Permisos individuales de solo lectura: ${filas.length}`);
}

async function verificar(mapa) {
  const fallos = [];
  const filasVer = [];
  for (const t of TABLAS) {
    const origen = (await leerTodo(src, t.src)).filter(t.filtro ?? (() => true));
    const destino = await leerTodo(dst, t.dst);
    const destPorId = new Map(destino.map((r) => [r.id, r]));
    const filasOrigen = origen.map((r) => transformar(t, r, mapa));
    const claves = Object.keys(filasOrigen[0] ?? {}).filter((k) => !(t.ignorarAlComparar ?? []).includes(k));

    let faltan = 0;
    let distintas = 0;
    for (const f of filasOrigen) {
      const d = destPorId.get(f.id);
      if (!d) faltan++;
      else if (huella(f, claves) !== huella(d, claves)) distintas++;
    }
    const ids = new Set(filasOrigen.map((f) => f.id));
    const sobran = destino.filter((d) => !ids.has(d.id)).length;

    filasVer.push({ tabla: t.dst, origen: origen.length, destino: destino.length, faltan, distintas, sobran });
    if (origen.length !== destino.length) fallos.push(`${t.dst}: ${origen.length} en origen, ${destino.length} en destino`);
    if (faltan) fallos.push(`${t.dst}: faltan ${faltan} fila(s) en destino`);
    if (distintas) fallos.push(`${t.dst}: ${distintas} fila(s) con contenido distinto`);

    if (t.dst === 'cv_boxes') {
      const mal = filasOrigen.filter((f) => destPorId.get(f.id) && destPorId.get(f.id).occupancy !== f.occupancy).length;
      if (mal) fallos.push(`cv_boxes: ${mal} caja(s) con ocupación distinta a la de origen`);
    }
    if (t.dst === 'cv_samples') {
      const celdas = (filas) => {
        const m = new Map();
        for (const s of filas) {
          if (s.deleted_at || !s.box_id || s.position_row == null) continue;
          const k = `${s.box_id}:${s.position_row}:${s.position_column}`;
          m.set(k, (m.get(k) ?? 0) + 1);
        }
        return [...m.values()].filter((n) => n > 1).length;
      };
      const dupO = celdas(origen);
      const dupD = celdas(destino);
      if (dupD > dupO) fallos.push(`cv_samples: ${dupD} celdas con más de una muestra (origen: ${dupO})`);
    }
  }
  console.table(filasVer);
  return fallos;
}

main().catch((e) => {
  console.error('\n✖ ' + e.message);
  process.exit(1);
});
