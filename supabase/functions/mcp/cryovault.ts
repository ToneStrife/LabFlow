/**
 * Consultas de CryoVault en el conector MCP: congeladores, cajas y muestras.
 * La que da de alta muestras está en cryovault-acciones.ts.
 *
 * Como el resto del conector, piden los datos a un repositorio que consulta
 * con el token de la persona: solo se ve lo que la web le deja ver.
 */
import { ErrorDeHerramienta, type Herramienta } from "./protocolo.ts";
import { cabeEnCuadricula, celdasLibres, etiquetaDe, type Celda } from "./cryovault-colocacion.ts";
import type { Caja, Congelador, Muestra, RepositorioCryo } from "./cryovault-tipos.ts";
import {
  AVISO_TEXTO_LIBRE,
  elegirLaboratorio,
  identificador,
  limiteDe,
  PARAMETRO_LAB,
  PARAMETRO_LIMITE,
  recortar,
  texto,
  textoLibre,
  UUID,
  type Contexto,
  type Laboratorio,
} from "./herramientas.ts";

export interface AmbitoCryo {
  lab: Laboratorio;
  cryo: RepositorioCryo;
  urlWeb: string;
}

export const PARAMETRO_CONGELADOR = {
  type: "string",
  description: "Nombre del congelador (como aparece en la web) o su id.",
  maxLength: 100,
} as const;

export const PARAMETRO_CAJA = {
  type: "string",
  description: "Nombre de la caja (como aparece en la web) o su id.",
  maxLength: 100,
} as const;

const SIN_CONGELADORES =
  "No hay ningún congelador de CryoVault que puedas ver en este laboratorio: o el laboratorio no usa CryoVault, o tu cuenta no tiene permiso para verlo.";

export const abrirCryo = async (argumentos: Record<string, unknown>, contexto: Contexto): Promise<AmbitoCryo> => {
  const lab = elegirLaboratorio(await contexto.laboratorios(), texto(argumentos.laboratorio));
  return { lab, cryo: contexto.cryovault(lab), urlWeb: contexto.urlWeb(lab) };
};

const igual = (a: string, b: string): boolean => a.trim().toLocaleLowerCase("es") === b.trim().toLocaleLowerCase("es");

export const buscarCongelador = (congeladores: readonly Congelador[], referencia: string): Congelador => {
  if (congeladores.length === 0) throw new ErrorDeHerramienta(SIN_CONGELADORES);
  const encontrados = congeladores.filter((congelador) =>
    UUID.test(referencia) ? congelador.id === referencia.toLowerCase() : igual(congelador.nombre, referencia)
  );
  if (encontrados.length === 1) return encontrados[0];
  const nombres = congeladores.map((congelador) => `«${congelador.nombre}»`).join(", ");
  throw new ErrorDeHerramienta(`No hay ningún congelador «${referencia}». Los que puedes ver son: ${nombres}.`);
};

/** La caja por id, o por nombre (dentro del congelador indicado, si se indica). */
export const buscarCaja = async (cryo: RepositorioCryo, referencia: string, congelador: Congelador | null): Promise<Caja> => {
  if (UUID.test(referencia)) {
    const caja = await cryo.cajaPorId(referencia);
    if (!caja) throw new ErrorDeHerramienta(`No hay ninguna caja con el id «${referencia}» que puedas ver.`);
    return caja;
  }
  const candidatas = (await cryo.cajas(congelador?.id)).filter((caja) => igual(caja.nombre, referencia));
  if (candidatas.length === 1) return candidatas[0];
  if (candidatas.length === 0) {
    const donde = congelador ? ` en el congelador «${congelador.nombre}»` : "";
    throw new ErrorDeHerramienta(`No hay ninguna caja «${referencia}»${donde} que puedas ver. Usa cryovault_listar_cajas para ver las que hay.`);
  }
  throw new ErrorDeHerramienta(`Hay ${candidatas.length} cajas llamadas «${referencia}» en congeladores distintos: indica también el congelador.`);
};

export const enlaceCaja = (urlWeb: string, cajaId: string): string => `${urlWeb}/#/cryovault/box/${cajaId}`;

const resumirCaja = (caja: Caja, nombreCongelador: (id: string) => string, urlWeb: string) => ({
  id: caja.id,
  nombre: identificador(caja.nombre),
  congelador: nombreCongelador(caja.congelador_id),
  zona: caja.zona,
  filas: caja.filas,
  columnas: caja.columnas,
  celdas: caja.filas * caja.columnas,
  ocupadas: caja.ocupacion,
  libres: Math.max(0, caja.filas * caja.columnas - caja.ocupacion),
  tipo: caja.tipo,
  estado: caja.estado,
  archivada: caja.archivada,
  descripcion: textoLibre(caja.descripcion),
  enlace: enlaceCaja(urlWeb, caja.id),
});

const resumirMuestra = (muestra: Muestra) => ({
  codigo: identificador(muestra.codigo),
  posicion: muestra.posicion ?? (muestra.fila !== null && muestra.columna !== null ? etiquetaDe({ fila: muestra.fila, columna: muestra.columna }) : null),
  tipo: identificador(muestra.tipo),
  subtipo: identificador(muestra.subtipo),
  paciente: identificador(muestra.paciente),
  sujeto: identificador(muestra.sujeto),
  proyecto: identificador(muestra.proyecto),
  volumen: muestra.volumen,
  unidades: identificador(muestra.unidades),
  concentracion: muestra.concentracion,
  fecha_congelacion: muestra.fecha_congelacion,
  fecha_recogida: muestra.fecha_recogida,
  descongelaciones: muestra.descongelaciones,
  estado: muestra.estado,
  notas: textoLibre(muestra.notas),
});

const nombresDe = (congeladores: readonly Congelador[]) => {
  const porId = new Map(congeladores.map((congelador) => [congelador.id, identificador(congelador.nombre)]));
  return (id: string): string => porId.get(id) ?? "Desconocido";
};

/** Celdas con muestra dentro (las que están fuera, en uso, no ocupan celda). */
export const celdasOcupadas = (muestras: readonly Muestra[]): Celda[] =>
  muestras.flatMap((muestra) => (muestra.fila !== null && muestra.columna !== null ? [{ fila: muestra.fila, columna: muestra.columna }] : []));

const listarCongeladores: Herramienta<Contexto> = {
  name: "cryovault_listar_congeladores",
  title: "CryoVault: congeladores",
  description:
    "Congeladores de CryoVault (el banco de muestras criopreservadas del laboratorio) con su temperatura, ubicación, número de cajas y celdas ocupadas y libres." + AVISO_TEXTO_LIBRE,
  parametros: { laboratorio: PARAMETRO_LAB },
  ejecutar: async (argumentos, contexto) => {
    const ambito = await abrirCryo(argumentos, contexto);
    const [congeladores, cajas] = await Promise.all([ambito.cryo.congeladores(), ambito.cryo.cajas()]);
    if (congeladores.length === 0) throw new ErrorDeHerramienta(SIN_CONGELADORES);
    return congeladores.map((congelador) => {
      const suyas = cajas.filter((caja) => caja.congelador_id === congelador.id);
      const celdas = suyas.reduce((suma, caja) => suma + caja.filas * caja.columnas, 0);
      const ocupadas = suyas.reduce((suma, caja) => suma + caja.ocupacion, 0);
      return {
        id: congelador.id,
        nombre: identificador(congelador.nombre),
        temperatura: congelador.temperatura,
        ubicacion: identificador(congelador.ubicacion),
        cajas: suyas.length,
        celdas_ocupadas: ocupadas,
        celdas_libres: Math.max(0, celdas - ocupadas),
        enlace: `${ambito.urlWeb}/#/cryovault/freezers/${congelador.id}`,
      };
    });
  },
};

const listarCajas: Herramienta<Contexto> = {
  name: "cryovault_listar_cajas",
  title: "CryoVault: cajas",
  description:
    "Cajas de CryoVault con su congelador, tamaño y celdas ocupadas y libres. Se puede filtrar por congelador y por texto (nombre o descripción). Sirve para saber dónde hay sitio." + AVISO_TEXTO_LIBRE,
  parametros: {
    laboratorio: PARAMETRO_LAB,
    congelador: PARAMETRO_CONGELADOR,
    buscar: { type: "string", description: "Texto a buscar en el nombre o la descripción de la caja.", maxLength: 100 },
    limite: PARAMETRO_LIMITE,
  },
  ejecutar: async (argumentos, contexto) => {
    const ambito = await abrirCryo(argumentos, contexto);
    const congeladores = await ambito.cryo.congeladores();
    const referencia = texto(argumentos.congelador);
    const congelador = referencia ? buscarCongelador(congeladores, referencia) : null;
    const buscado = texto(argumentos.buscar)?.toLocaleLowerCase("es") ?? null;
    const cajas = (await ambito.cryo.cajas(congelador?.id)).filter(
      (caja) => !buscado || [caja.nombre, caja.descripcion].some((campo) => (campo ?? "").toLocaleLowerCase("es").includes(buscado))
    );
    return recortar(cajas.map((caja) => resumirCaja(caja, nombresDe(congeladores), ambito.urlWeb)), limiteDe(argumentos));
  },
};

const verCaja: Herramienta<Contexto> = {
  name: "cryovault_ver_caja",
  title: "CryoVault: contenido de una caja",
  description:
    "Contenido de una caja de CryoVault: cada muestra con su posición (fila con letra y columna con número, como A3), las muestras que están fuera de la caja en uso, y las posiciones libres." + AVISO_TEXTO_LIBRE,
  parametros: { laboratorio: PARAMETRO_LAB, caja: PARAMETRO_CAJA, congelador: PARAMETRO_CONGELADOR },
  obligatorios: ["caja"],
  ejecutar: async (argumentos, contexto) => {
    const ambito = await abrirCryo(argumentos, contexto);
    const congeladores = await ambito.cryo.congeladores();
    const referencia = texto(argumentos.congelador);
    const caja = await buscarCaja(ambito.cryo, String(argumentos.caja).trim(), referencia ? buscarCongelador(congeladores, referencia) : null);
    const muestras = await ambito.cryo.muestrasDeCaja(caja.id);
    const estaDentro = (muestra: Muestra): boolean => muestra.fila !== null && muestra.columna !== null;
    const dentro = muestras.filter(estaDentro);
    return {
      ...resumirCaja(caja, nombresDe(congeladores), ambito.urlWeb),
      ocupadas: dentro.length,
      libres: Math.max(0, caja.filas * caja.columnas - dentro.length),
      muestras: dentro.map(resumirMuestra),
      fuera_de_la_caja: muestras.filter((muestra) => !estaDentro(muestra)).map(resumirMuestra),
      // Una caja fuera de medida no se recorre celda a celda: basta con el recuento de arriba.
      posiciones_libres: cabeEnCuadricula(caja) ? celdasLibres(caja.filas, caja.columnas, celdasOcupadas(muestras)).map(etiquetaDe) : null,
    };
  },
};

const buscarMuestras: Herramienta<Contexto> = {
  name: "cryovault_buscar_muestras",
  title: "CryoVault: buscar muestras",
  description:
    "Busca muestras de CryoVault por texto (código, paciente, sujeto, proyecto, tipo, subtipo o notas) y dice dónde está cada una: congelador, caja y posición." + AVISO_TEXTO_LIBRE,
  parametros: {
    laboratorio: PARAMETRO_LAB,
    buscar: { type: "string", description: "Texto a buscar, de al menos 2 caracteres.", maxLength: 100 },
    limite: PARAMETRO_LIMITE,
  },
  obligatorios: ["buscar"],
  ejecutar: async (argumentos, contexto) => {
    const ambito = await abrirCryo(argumentos, contexto);
    const buscado = texto(argumentos.buscar);
    if (!buscado || buscado.length < 2) throw new ErrorDeHerramienta("Indica al menos 2 caracteres en «buscar».");
    const limite = limiteDe(argumentos);
    const [muestras, congeladores, cajas] = await Promise.all([
      ambito.cryo.buscarMuestras(buscado, limite),
      ambito.cryo.congeladores(),
      ambito.cryo.cajas(),
    ]);
    const cajaPorId = new Map(cajas.map((caja) => [caja.id, caja]));
    const nombreCongelador = nombresDe(congeladores);
    const filas = muestras.map((muestra) => {
      const caja = muestra.caja_id ? cajaPorId.get(muestra.caja_id) : undefined;
      return {
        ...resumirMuestra(muestra),
        caja: caja ? identificador(caja.nombre) : null,
        congelador: caja ? nombreCongelador(caja.congelador_id) : null,
        enlace: caja ? enlaceCaja(ambito.urlWeb, caja.id) : null,
      };
    });
    return { ...recortar(filas, limite), nota: filas.length >= limite ? "Puede haber más coincidencias: afina la búsqueda." : undefined };
  },
};

export const HERRAMIENTAS_CRYO: readonly Herramienta<Contexto>[] = [listarCongeladores, listarCajas, verCaja, buscarMuestras];
