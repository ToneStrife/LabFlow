/**
 * Alta de muestras en CryoVault desde el conector MCP.
 *
 * Una sola acción: guardar una lista de muestras en una caja, que puede
 * crearse en el momento, decidiendo aquí la celda de cada una. Solo añade:
 * sacar, mover, editar o borrar muestras se hace en la web. Va con el token
 * de la persona, así que hace falta el mismo permiso que en la web.
 */
import { ErrorDeHerramienta, type Herramienta, type ParametroLista } from "./protocolo.ts";
import { cabeEnCuadricula, colocar, etiquetaDe, MAX_COLUMNAS, MAX_FILAS, type Dimensiones, type Orden } from "./cryovault-colocacion.ts";
import type { AjustesCryo, Caja, Congelador, MuestraNueva } from "./cryovault-tipos.ts";
import {
  abrirCryo,
  buscarCaja,
  buscarCongelador,
  celdasOcupadas,
  enlaceCaja,
  PARAMETRO_CAJA,
  PARAMETRO_CONGELADOR,
  type AmbitoCryo,
} from "./cryovault.ts";
import { AVISO_TEXTO_LIBRE, PARAMETRO_LAB, texto, UUID, type Contexto } from "./herramientas.ts";

const MAX_MUESTRAS = 200;
const MAX_NOTAS = 500;
const MAX_CANTIDAD = 1_000_000;
const FORMA_FECHA = /^(19|20)\d{2}-\d{2}-\d{2}$/;
/** Estado de una caja que se ha sacado entera del congelador (`cv_checkout_box`). */
const ESTADO_FUERA = "in_use";

/** Nombres en español de los tipos de muestra que trae la web de serie. */
const TIPO_POR_NOMBRE: Readonly<Record<string, string>> = {
  tejido: "tissue", sangre: "blood", suero: "serum", orina: "urine", lcr: "csf",
  adn: "dna", arn: "rna", proteina: "protein", "proteína": "protein", otro: "other",
};

const campoTexto = (description: string, maxLength = 100) => ({ type: "string", description, maxLength }) as const;

const PARAMETRO_MUESTRAS: ParametroLista = {
  type: "array",
  description:
    "Muestras que se van a guardar, en el orden en que deben ocupar la caja. Solo es obligatorio el código; lo que no se sepa se deja sin poner, no se inventa.",
  minItems: 1,
  maxItems: MAX_MUESTRAS,
  items: {
    type: "object",
    properties: {
      codigo: campoTexto("Código de la muestra, tal como está rotulado en el tubo."),
      posicion: campoTexto("Celda concreta, con la letra de la fila y el número de la columna (por ejemplo A3). Sin indicar, se le asigna la siguiente celda libre.", 5),
      paciente: campoTexto("Código de paciente."),
      sujeto: campoTexto("Código de sujeto o animal."),
      proyecto: campoTexto("Proyecto al que pertenece."),
      tipo: campoTexto("Tipo de muestra, uno de los que admite el laboratorio (por ejemplo tissue, blood, serum, plasma, dna, rna). Sin indicar, el tipo por defecto del laboratorio.", 50),
      subtipo: campoTexto("Subtipo o detalle del tipo."),
      volumen: { type: "number", description: "Volumen o cantidad, en las unidades indicadas.", minimum: 0, maximum: MAX_CANTIDAD },
      unidades: campoTexto("Unidades del volumen (mL, µL, mg…). Sin indicar, las del laboratorio.", 20),
      concentracion: { type: "number", description: "Concentración.", minimum: 0, maximum: MAX_CANTIDAD },
      fecha_congelacion: campoTexto("Fecha de congelación, AAAA-MM-DD.", 10),
      fecha_recogida: campoTexto("Fecha de recogida, AAAA-MM-DD.", 10),
      notas: campoTexto("Notas.", MAX_NOTAS),
    },
    required: ["codigo"],
    additionalProperties: false,
  },
};

type Pedida = Record<string, unknown>;

const fechaDe = (valor: unknown, campo: string, codigo: string): string | null => {
  const fecha = texto(valor);
  if (fecha === null) return null;
  const valida = FORMA_FECHA.test(fecha) && !Number.isNaN(Date.parse(`${fecha}T00:00:00Z`)) &&
    new Date(`${fecha}T00:00:00Z`).toISOString().slice(0, 10) === fecha;
  if (!valida) throw new ErrorDeHerramienta(`La ${campo} de «${codigo}» («${fecha}») no es una fecha válida. Se escribe AAAA-MM-DD.`);
  return fecha;
};

const tipoDe = (valor: unknown, codigo: string, ajustes: AjustesCryo): string => {
  const pedido = texto(valor);
  if (pedido === null) return ajustes.tipo_muestra;
  const minusculas = pedido.toLocaleLowerCase("es");
  const candidatos = [minusculas, TIPO_POR_NOMBRE[minusculas]];
  const tipo = ajustes.tipos_muestra.find((admitido) => candidatos.includes(admitido.toLocaleLowerCase("es")));
  if (!tipo) {
    throw new ErrorDeHerramienta(`«${pedido}» no es un tipo de muestra de este laboratorio (muestra «${codigo}»). Los admitidos son: ${ajustes.tipos_muestra.join(", ")}.`);
  }
  return tipo;
};

/** Valida los datos de cada muestra (todo menos la celda) y rechaza códigos repetidos en la lista. */
const leerMuestras = (pedidas: readonly Pedida[], ajustes: AjustesCryo) => {
  const vistos = new Set<string>();
  return pedidas.map((pedida) => {
    const codigo = texto(pedida.codigo);
    if (!codigo) throw new ErrorDeHerramienta("Hay una muestra sin código.");
    const clave = codigo.toLocaleLowerCase("es");
    if (vistos.has(clave)) throw new ErrorDeHerramienta(`El código «${codigo}» aparece dos veces en la lista.`);
    vistos.add(clave);
    return {
      codigo,
      posicion: texto(pedida.posicion),
      paciente: texto(pedida.paciente),
      sujeto: texto(pedida.sujeto),
      proyecto: texto(pedida.proyecto),
      tipo: tipoDe(pedida.tipo, codigo, ajustes),
      subtipo: texto(pedida.subtipo),
      volumen: typeof pedida.volumen === "number" ? pedida.volumen : null,
      unidades: texto(pedida.unidades) ?? ajustes.unidades,
      concentracion: typeof pedida.concentracion === "number" ? pedida.concentracion : null,
      fecha_congelacion: fechaDe(pedida.fecha_congelacion, "fecha de congelación", codigo),
      fecha_recogida: fechaDe(pedida.fecha_recogida, "fecha de recogida", codigo),
      notas: texto(pedida.notas),
      estado: ajustes.estado_muestra,
      max_descongelaciones: ajustes.max_descongelaciones,
    };
  });
};

interface Destino {
  congelador: Congelador;
  /** La caja que ya existe, o null si hay que crearla. */
  existente: Caja | null;
  dimensiones: Dimensiones;
  descripcion: string | null;
  ocupadas: ReturnType<typeof celdasOcupadas>;
}

const destinoNuevo = async (
  ambito: AmbitoCryo, argumentos: Record<string, unknown>, congeladores: readonly Congelador[], ajustes: AjustesCryo,
): Promise<Destino> => {
  const nombre = String(argumentos.caja).trim();
  const referencia = texto(argumentos.congelador);
  if (!referencia) throw new ErrorDeHerramienta("Para crear una caja hay que indicar en qué congelador va. Usa cryovault_listar_congeladores para verlos.");
  if (!nombre || UUID.test(nombre)) throw new ErrorDeHerramienta("Para crear una caja, «caja» tiene que ser el nombre que va a tener.");
  const congelador = buscarCongelador(congeladores, referencia);
  if (await ambito.cryo.nombreDeCajaUsado(congelador.id, nombre)) {
    throw new ErrorDeHerramienta(
      `Ya hay una caja «${nombre}» en el congelador «${congelador.nombre}» (puede estar en la papelera). Elige otro nombre o, si quieres añadir a esa caja, quita «crear_caja».`
    );
  }
  const filas = typeof argumentos.filas === "number" ? argumentos.filas : Math.min(ajustes.filas_caja, MAX_FILAS);
  const columnas = typeof argumentos.columnas === "number" ? argumentos.columnas : Math.min(ajustes.columnas_caja, MAX_COLUMNAS);
  return { congelador, existente: null, dimensiones: { nombre, filas, columnas }, descripcion: texto(argumentos.descripcion), ocupadas: [] };
};

const destinoExistente = async (
  ambito: AmbitoCryo, argumentos: Record<string, unknown>, congeladores: readonly Congelador[],
): Promise<Destino> => {
  for (const soloAlCrear of ["filas", "columnas", "descripcion"]) {
    if (argumentos[soloAlCrear] !== undefined && argumentos[soloAlCrear] !== null) {
      throw new ErrorDeHerramienta(`«${soloAlCrear}» solo se indica al crear una caja («crear_caja»: verdadero). El tamaño de una caja existente no se cambia desde aquí.`);
    }
  }
  const referencia = texto(argumentos.congelador);
  const caja = await buscarCaja(ambito.cryo, String(argumentos.caja).trim(), referencia ? buscarCongelador(congeladores, referencia) : null);
  if (caja.archivada) throw new ErrorDeHerramienta(`La caja «${caja.nombre}» está archivada: no se le añaden muestras.`);
  if (caja.estado === ESTADO_FUERA) {
    throw new ErrorDeHerramienta(`La caja «${caja.nombre}» está fuera del congelador, en uso: devuélvela en la web antes de añadirle muestras.`);
  }
  if (!cabeEnCuadricula(caja)) {
    throw new ErrorDeHerramienta(`La caja «${caja.nombre}» es demasiado grande (${caja.filas} × ${caja.columnas}) para colocar muestras desde aquí: añádelas desde la web.`);
  }
  const congelador = congeladores.find((candidato) => candidato.id === caja.congelador_id);
  if (!congelador) throw new ErrorDeHerramienta(`No puedes ver el congelador de la caja «${caja.nombre}».`);
  return {
    congelador,
    existente: caja,
    dimensiones: { nombre: caja.nombre, filas: caja.filas, columnas: caja.columnas },
    descripcion: null,
    ocupadas: celdasOcupadas(await ambito.cryo.muestrasDeCaja(caja.id)),
  };
};

const describir = (muestras: readonly MuestraNueva[]) =>
  muestras.map(({ posicion, codigo, tipo, paciente, proyecto, volumen, unidades }) => ({
    posicion, codigo, tipo, paciente, proyecto, volumen, unidades: volumen === null ? null : unidades,
  }));

const guardarMuestras: Herramienta<Contexto> = {
  name: "cryovault_guardar_muestras",
  title: "CryoVault: guardar muestras en una caja",
  description:
    "Da de alta una lista de muestras en una caja de CryoVault, ya existente o creada en el momento («crear_caja»), y decide la posición de cada una: las que traen «posicion» la conservan y las demás ocupan, en el orden de la lista, las celdas libres. " +
    "Hace falta el mismo permiso que en la web para gestionar muestras; la vista previa no lo comprueba, así que el rechazo, si lo hay, llega al confirmar. " +
    "Si quieres un orden concreto (por paciente, por fecha…), ordena tú la lista antes de enviarla. Solo añade: no saca, mueve, edita ni borra muestras (eso se hace en la web). " +
    "Cambia datos de LabFlow y va en dos pasos: sin «confirmar» no guarda nada, solo devuelve la caja y la posición que tendría cada muestra. Enseña ese reparto a la persona y, solo cuando lo apruebe, repite la llamada con los mismos datos y «confirmar»: verdadero. " +
    "No la repitas si ya ha respondido «guardado»: duplicaría las muestras." + AVISO_TEXTO_LIBRE,
  escribe: true,
  parametros: {
    laboratorio: PARAMETRO_LAB,
    caja: { ...PARAMETRO_CAJA, description: "Nombre de la caja (o su id si ya existe). Con «crear_caja», el nombre que tendrá la caja nueva." },
    congelador: { ...PARAMETRO_CONGELADOR, description: "Nombre o id del congelador. Obligatorio al crear una caja; si no, solo hace falta cuando hay varias cajas con el mismo nombre." },
    crear_caja: { type: "boolean", description: "Verdadero para crear la caja. Si falta, la caja tiene que existir ya." },
    filas: { type: "integer", description: "Filas de la caja nueva. Sin indicar, las habituales del laboratorio.", minimum: 1, maximum: MAX_FILAS },
    columnas: { type: "integer", description: "Columnas de la caja nueva. Sin indicar, las habituales del laboratorio.", minimum: 1, maximum: MAX_COLUMNAS },
    descripcion: campoTexto("Descripción de la caja nueva.", MAX_NOTAS),
    muestras: PARAMETRO_MUESTRAS,
    orden: {
      type: "string",
      description: "Cómo se rellenan las celdas libres: por_filas (A1, A2, A3… y luego B1; es lo habitual) o por_columnas (A1, B1, C1… y luego A2).",
      enum: ["por_filas", "por_columnas"],
    },
    confirmar: { type: "boolean", description: "Verdadero para guardar de verdad. Si falta, solo se devuelve el reparto que se haría." },
  },
  obligatorios: ["caja", "muestras"],
  ejecutar: async (argumentos, contexto) => {
    const ambito = await abrirCryo(argumentos, contexto);
    const [congeladores, ajustes] = await Promise.all([ambito.cryo.congeladores(), ambito.cryo.ajustes()]);
    const leidas = leerMuestras(argumentos.muestras as Pedida[], ajustes);
    const destino = argumentos.crear_caja === true
      ? await destinoNuevo(ambito, argumentos, congeladores, ajustes)
      : await destinoExistente(ambito, argumentos, congeladores);

    const orden: Orden = argumentos.orden === "por_columnas" ? "por_columnas" : "por_filas";
    const celdas = colocar(destino.dimensiones, destino.ocupadas, leidas, orden);
    const muestras: MuestraNueva[] = leidas.map(({ posicion: _pedida, ...muestra }, indice) => ({
      ...muestra,
      fila: celdas[indice].fila,
      columna: celdas[indice].columna,
      posicion: etiquetaDe(celdas[indice]),
    }));

    const repetidos = await ambito.cryo.codigosExistentes(muestras.map((muestra) => muestra.codigo));
    const capacidad = destino.dimensiones.filas * destino.dimensiones.columnas;
    const resumen = {
      laboratorio: ambito.lab.nombre,
      congelador: destino.congelador.nombre,
      caja: destino.dimensiones.nombre,
      caja_nueva: destino.existente === null,
      tamano_caja: `${destino.dimensiones.filas} filas × ${destino.dimensiones.columnas} columnas`,
      celdas_libres_despues: capacidad - destino.ocupadas.length - muestras.length,
      avisos: repetidos.length > 0
        ? [`Ya hay muestras en el laboratorio con estos códigos: ${repetidos.join(", ")}. Si son las mismas, no las guardes otra vez.`]
        : [],
    };

    if (argumentos.confirmar !== true) {
      return {
        guardado: false,
        ...resumen,
        se_guardarian: describir(muestras),
        siguiente_paso: "Nada se ha guardado. Enseña este reparto a la persona; si lo aprueba, repite la llamada con «confirmar»: verdadero.",
      };
    }

    const cajaId = destino.existente?.id ?? (await ambito.cryo.crearCaja({
      congelador_id: destino.congelador.id,
      nombre: destino.dimensiones.nombre,
      descripcion: destino.descripcion,
      filas: destino.dimensiones.filas,
      columnas: destino.dimensiones.columnas,
      tipo: ajustes.tipo_caja,
      estado: ajustes.estado_caja,
    })).id;
    try {
      await ambito.cryo.crearMuestras(cajaId, muestras);
    } catch (error) {
      if (destino.existente !== null) throw error;
      const motivo = error instanceof ErrorDeHerramienta ? ` (${error.message})` : "";
      if (!(error instanceof ErrorDeHerramienta)) console.error("[mcp] Caja creada sin muestras:", cajaId, error instanceof Error ? error.message : error);
      throw new ErrorDeHerramienta(
        `La caja «${destino.dimensiones.nombre}» se ha creado, pero las muestras no se han guardado${motivo}. La caja está vacía: para reintentarlo, repite la llamada sin «crear_caja», «filas», «columnas» ni «descripcion».`
      );
    }
    return { guardado: true, ...resumen, guardadas: describir(muestras), enlace: enlaceCaja(ambito.urlWeb, cajaId) };
  },
};

export const ACCIONES_CRYO: readonly Herramienta<Contexto>[] = [guardarMuestras];
