/**
 * Acceso a datos de CryoVault para el conector MCP.
 *
 * Como en datos.ts, todo va con el token de la persona: las políticas RLS de
 * las tablas `cv_*` (función `cv_can`) deciden qué se ve y qué se puede crear,
 * igual que en la web. Aquí solo se lee y se añade; no se saca, mueve ni borra nada.
 *
 * Las políticas dejan ver a la vez todos los laboratorios de la persona, así
 * que cada consulta se acota además al laboratorio elegido (`lab_id`).
 */
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.76.1";
import type { AjustesCryo, Caja, Congelador, Muestra, RepositorioCryo } from "./cryovault-tipos.ts";
import { exigir, exigirAccion, leerTodo, trocear, type Fila } from "./datos.ts";
import { patronDeBusqueda } from "./busqueda.ts";
import { ErrorDeHerramienta } from "./protocolo.ts";

const SELECT_CAJA =
  "id, name, freezer_id, rows, columns, occupancy, box_type, status, archived, shelf_number, description";
const SELECT_MUESTRA =
  "id, sample_code, patient_code, subject_code, project, sample_type, subtype, volume, units, concentration, " +
  "freeze_date, collection_date, thaw_count, status, notes, box_id, position_row, position_column, position_label";
/** Columnas de texto en las que se busca una muestra. */
const COLUMNAS_DE_BUSQUEDA = ["sample_code", "patient_code", "subject_code", "project", "sample_type", "subtype", "notes"] as const;
const CODIGOS_POR_CONSULTA = 50;
const CODIGO_DUPLICADO = "23505";
const CARACTER_DELICADO = /["\\]/;

/** Los mismos valores por defecto que la web (src/modules/cryovault/lib/settingsOptions.ts). */
const TIPOS_DE_MUESTRA = ["tissue", "blood", "serum", "plasma", "urine", "csf", "saliva", "dna", "rna", "protein", "other"];
const AJUSTES_POR_DEFECTO: AjustesCryo = {
  tipos_muestra: TIPOS_DE_MUESTRA,
  tipo_muestra: TIPOS_DE_MUESTRA[0],
  estado_muestra: "active",
  unidades: "mL",
  max_descongelaciones: 3,
  filas_caja: 9,
  columnas_caja: 9,
  tipo_caja: "standard",
  estado_caja: "active",
};

const numeroONull = (valor: unknown): number | null => (valor === null || valor === undefined ? null : Number(valor));

const aCongelador = (fila: Fila): Congelador => ({
  id: fila.id,
  nombre: fila.name,
  temperatura: numeroONull(fila.temperature),
  ubicacion: [fila.building, fila.room, fila.location].filter(Boolean).join(", ") || null,
});

const aCaja = (fila: Fila): Caja => ({
  id: fila.id,
  nombre: fila.name,
  congelador_id: fila.freezer_id,
  filas: fila.rows,
  columnas: fila.columns,
  ocupacion: Number(fila.occupancy) || 0,
  tipo: fila.box_type ?? null,
  estado: fila.status,
  archivada: fila.archived === true,
  zona: fila.shelf_number ?? null,
  descripcion: fila.description ?? null,
});

const aMuestra = (fila: Fila): Muestra => ({
  id: fila.id,
  codigo: fila.sample_code,
  paciente: fila.patient_code ?? null,
  sujeto: fila.subject_code ?? null,
  proyecto: fila.project ?? null,
  tipo: fila.sample_type,
  subtipo: fila.subtype ?? null,
  volumen: numeroONull(fila.volume),
  unidades: fila.units ?? null,
  concentracion: numeroONull(fila.concentration),
  fecha_congelacion: fila.freeze_date ?? null,
  fecha_recogida: fila.collection_date ?? null,
  descongelaciones: Number(fila.thaw_count) || 0,
  estado: fila.status,
  notas: fila.notes ?? null,
  caja_id: fila.box_id ?? null,
  fila: fila.position_row ?? null,
  columna: fila.position_column ?? null,
  posicion: fila.position_label ?? null,
});

const listaLimpia = (valor: unknown, porDefecto: readonly string[]): readonly string[] => {
  const limpia = Array.isArray(valor) ? [...new Set(valor.map((v) => String(v).trim()).filter(Boolean))] : [];
  return limpia.length > 0 ? limpia : porDefecto;
};

const aAjustes = (fila: Fila | null): AjustesCryo => {
  if (!fila) return AJUSTES_POR_DEFECTO;
  const tipos = listaLimpia(fila.sample_types, AJUSTES_POR_DEFECTO.tipos_muestra);
  return {
    tipos_muestra: tipos,
    tipo_muestra: fila.default_sample_type || tipos[0],
    estado_muestra: fila.default_sample_status || AJUSTES_POR_DEFECTO.estado_muestra,
    unidades: fila.default_units || AJUSTES_POR_DEFECTO.unidades,
    max_descongelaciones: fila.default_max_thaws || AJUSTES_POR_DEFECTO.max_descongelaciones,
    filas_caja: fila.default_box_rows || AJUSTES_POR_DEFECTO.filas_caja,
    columnas_caja: fila.default_box_columns || AJUSTES_POR_DEFECTO.columnas_caja,
    tipo_caja: fila.default_box_type || AJUSTES_POR_DEFECTO.tipo_caja,
    estado_caja: fila.default_box_status || AJUSTES_POR_DEFECTO.estado_caja,
  };
};

export const crearRepositorioCryo = (cliente: SupabaseClient, usuarioId: string, labId: string): RepositorioCryo => {
  const congeladores: RepositorioCryo["congeladores"] = async () =>
    (await leerTodo(
      () => cliente.from("cv_freezers").select("id, name, temperature, location, room, building").eq("lab_id", labId).is("deleted_at", null).order("name").order("id"),
      "No se pudieron leer los congeladores"
    )).map(aCongelador);

  const cajas: RepositorioCryo["cajas"] = async (congeladorId) =>
    (await leerTodo(() => {
      const consulta = cliente.from("cv_boxes").select(SELECT_CAJA).eq("lab_id", labId).is("deleted_at", null);
      const filtrada = congeladorId ? consulta.eq("freezer_id", congeladorId) : consulta;
      return filtrada.order("name").order("id");
    }, "No se pudieron leer las cajas")).map(aCaja);

  const cajaPorId: RepositorioCryo["cajaPorId"] = async (id) => {
    const filas = exigir<Fila[]>(
      await cliente.from("cv_boxes").select(SELECT_CAJA).eq("lab_id", labId).eq("id", id).is("deleted_at", null).limit(1),
      "No se pudo leer la caja"
    );
    return filas.length > 0 ? aCaja(filas[0]) : null;
  };

  const nombreDeCajaUsado: RepositorioCryo["nombreDeCajaUsado"] = async (congeladorId, nombre) =>
    exigir<Fila[]>(
      await cliente.from("cv_boxes").select("id").eq("lab_id", labId).eq("freezer_id", congeladorId).eq("name", nombre).limit(1),
      "No se pudo comprobar el nombre de la caja"
    ).length > 0;

  const muestrasDeCaja: RepositorioCryo["muestrasDeCaja"] = async (cajaId) =>
    (await leerTodo(
      () => cliente.from("cv_samples").select(SELECT_MUESTRA).eq("lab_id", labId).eq("box_id", cajaId).is("deleted_at", null).order("position_row").order("position_column").order("id"),
      "No se pudieron leer las muestras de la caja"
    )).map(aMuestra);

  // Una consulta por columna en vez de un `or(...)`: así el texto de la persona
  // nunca se mete dentro de la sintaxis de filtros de PostgREST.
  const buscarMuestras: RepositorioCryo["buscarMuestras"] = async (buscado, limite) => {
    const patron = patronDeBusqueda(buscado);
    const porColumna = await Promise.all(
      COLUMNAS_DE_BUSQUEDA.map(async (columna) =>
        exigir<Fila[]>(
          await cliente.from("cv_samples").select(SELECT_MUESTRA).eq("lab_id", labId).is("deleted_at", null).ilike(columna, patron).order("sample_code").order("id").limit(limite),
          "No se pudieron buscar las muestras"
        )
      )
    );
    const porId = new Map(porColumna.flat().map((fila) => [fila.id as string, fila]));
    return [...porId.values()].map(aMuestra).sort((a, b) => a.codigo.localeCompare(b.codigo, "es"));
  };

  const codigosExistentes: RepositorioCryo["codigosExistentes"] = async (codigos) => {
    const activas = () => cliente.from("cv_samples").select("sample_code").eq("lab_id", labId).is("deleted_at", null);
    const que = "No se pudieron comprobar los códigos de muestra";
    const encontrados = new Set<string>();
    // El cliente no escapa comillas ni barras dentro de un `in (...)`: esos códigos se miran de uno en uno.
    const delicados = codigos.filter((codigo) => CARACTER_DELICADO.test(codigo));
    for (const trozo of trocear(codigos.filter((codigo) => !CARACTER_DELICADO.test(codigo)), CODIGOS_POR_CONSULTA)) {
      const filas = exigir<Fila[]>(await activas().in("sample_code", trozo).limit(trozo.length * 20), que);
      for (const fila of filas) encontrados.add(fila.sample_code);
    }
    for (const codigo of delicados) {
      if (exigir<Fila[]>(await activas().eq("sample_code", codigo).limit(1), que).length > 0) encontrados.add(codigo);
    }
    return [...encontrados];
  };

  const ajustes: RepositorioCryo["ajustes"] = async () =>
    aAjustes(
      exigir<Fila | null>(
        await cliente.from("cv_settings").select("*").eq("lab_id", labId).maybeSingle(),
        "No se pudieron leer los ajustes de CryoVault"
      )
    );

  const crearCaja: RepositorioCryo["crearCaja"] = async (caja) => {
    const resultado = await cliente
      .from("cv_boxes")
      .insert({
        freezer_id: caja.congelador_id,
        name: caja.nombre,
        description: caja.descripcion,
        rows: caja.filas,
        columns: caja.columnas,
        box_type: caja.tipo,
        status: caja.estado,
        occupancy: 0,
        archived: false,
        created_by: usuarioId,
      })
      .select("id")
      .single();
    if (resultado.error?.code === CODIGO_DUPLICADO) {
      throw new ErrorDeHerramienta(`Ya hay una caja «${caja.nombre}» en ese congelador (puede estar en la papelera). Elige otro nombre.`);
    }
    const creada = exigirAccion<Fila>(resultado, "No se pudo crear la caja");
    console.info(`[mcp] Caja creada: usuario ${usuarioId}, caja ${creada.id}`);
    return { id: creada.id };
  };

  // Una sola inserción: o entran todas las muestras o ninguna.
  const crearMuestras: RepositorioCryo["crearMuestras"] = async (cajaId, muestras) => {
    const resultado = await cliente.from("cv_samples").insert(
      muestras.map((muestra) => ({
        sample_code: muestra.codigo,
        patient_code: muestra.paciente,
        subject_code: muestra.sujeto,
        project: muestra.proyecto,
        sample_type: muestra.tipo,
        subtype: muestra.subtipo,
        volume: muestra.volumen,
        units: muestra.unidades,
        concentration: muestra.concentracion,
        freeze_date: muestra.fecha_congelacion,
        collection_date: muestra.fecha_recogida,
        notes: muestra.notas,
        status: muestra.estado,
        thaw_count: 0,
        max_thaws: muestra.max_descongelaciones,
        box_id: cajaId,
        position_row: muestra.fila,
        position_column: muestra.columna,
        position_label: muestra.posicion,
        lab_id: labId,
        created_by: usuarioId,
      }))
    );
    if (resultado.error?.code === CODIGO_DUPLICADO) {
      throw new ErrorDeHerramienta("Alguna de las celdas se ha ocupado mientras tanto. Vuelve a pedir el reparto (sin «confirmar») y revísalo.");
    }
    exigirAccion({ data: true, error: resultado.error }, "No se pudieron guardar las muestras");
    console.info(`[mcp] Muestras guardadas: usuario ${usuarioId}, caja ${cajaId}, ${muestras.length} muestras`);
  };

  return { congeladores, cajas, cajaPorId, nombreDeCajaUsado, muestrasDeCaja, buscarMuestras, codigosExistentes, ajustes, crearCaja, crearMuestras };
};
