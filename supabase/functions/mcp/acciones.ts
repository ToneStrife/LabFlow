/**
 * Acciones del conector MCP de LabFlow: lo que cambia datos.
 *
 * Solo añaden registros (un albarán, una factura), nunca borran ni corrigen:
 * deshacer se hace en la web. Van con el token de la persona, así que los
 * permisos los decide la base de datos igual que en la web. El conector no
 * recibe archivos: quien lee el albarán o la factura es el asistente, que
 * pasa aquí el número y las líneas ya extraídos.
 */
import { ErrorDeHerramienta, type Herramienta, type ParametroLista } from "./protocolo.ts";
import { numeroDe, sumarPorArticulo } from "./pendientes.ts";
import {
  abrirAmbito,
  buscarSolicitud,
  PARAMETRO_LAB,
  texto,
  type ArticuloDetalle,
  type Contexto,
  type LineaDeArticulo,
  type Solicitud,
} from "./herramientas.ts";

const MAX_LINEAS = 100;
const MAX_UNIDADES = 100_000;
const ESTADOS_CON_PEDIDO: readonly string[] = ["Ordered", "Received"];

const AVISO_CONFIRMAR =
  " Cambia datos de LabFlow y va en dos pasos: sin «confirmar» no registra nada, solo devuelve lo que se registraría. Enseña ese resumen a la persona y, solo cuando lo apruebe, repite la llamada con los mismos datos y «confirmar»: verdadero. No la repitas si ya ha respondido «registrado»: duplicaría el registro.";

const PARAMETRO_CONFIRMAR = {
  type: "boolean",
  description: "Verdadero para registrar de verdad. Si falta, solo se devuelve el resumen de lo que se registraría.",
} as const;

/** Lo que se va a registrar, montado en el servidor y no por el asistente, para que la persona lo apruebe. */
const vistaPrevia = (laboratorio: string, solicitud: Solicitud, extra: Record<string, unknown>) => ({
  registrado: false,
  laboratorio,
  solicitud: numeroDe(solicitud),
  solicitud_id: solicitud.id,
  ...extra,
  siguiente_paso: "Nada se ha guardado. Enseña este resumen a la persona; si lo aprueba, repite la llamada con «confirmar»: verdadero.",
});

const PARAMETRO_SOLICITUD = {
  type: "string",
  description: "Número de la solicitud (como aparece en la web) o su id.",
  maxLength: 64,
} as const;

const parametroLineas = (verbo: string): ParametroLista => ({
  type: "array",
  description: `Artículos que se van a ${verbo} y cuántas unidades de cada uno. El «articulo» es el id que da ver_solicitud.`,
  minItems: 1,
  maxItems: MAX_LINEAS,
  items: {
    type: "object",
    properties: {
      articulo: { type: "string", description: "Id del artículo dentro de la solicitud (campo «id» de ver_solicitud).", maxLength: 36 },
      cantidad: { type: "integer", description: "Unidades.", minimum: 1, maximum: MAX_UNIDADES },
    },
    required: ["articulo", "cantidad"],
    additionalProperties: false,
  },
});

interface LineaPedida {
  articulo: string;
  cantidad: number;
}

interface Seleccion {
  articulos: unknown;
  todo: unknown;
  /** Nombre del parámetro que significa «todo lo que quede». */
  nombreTodo: string;
  /** Unidades que todavía admite cada artículo. */
  disponible: (item: ArticuloDetalle) => number;
  /** Para los mensajes: «por recibir», «por facturar». */
  queQueda: string;
}

/**
 * Convierte lo que pide la persona en líneas válidas, o explica por qué no se
 * puede. La base de datos vuelve a comprobarlo; aquí se avisa antes y con el
 * nombre del producto.
 */
export const resolverLineas = (solicitud: Solicitud, seleccion: Seleccion): LineaDeArticulo[] => {
  const items = solicitud.items ?? [];
  const pedidas = Array.isArray(seleccion.articulos) ? (seleccion.articulos as LineaPedida[]) : null;
  const todo = seleccion.todo === true;
  if (todo === (pedidas !== null)) {
    throw new ErrorDeHerramienta(`Indica o bien «articulos», o bien «${seleccion.nombreTodo}»: verdadero, pero no las dos cosas.`);
  }

  if (!pedidas) {
    const lineas = items
      .map((item) => ({ request_item_id: item.id, cantidad: seleccion.disponible(item) }))
      .filter((linea) => linea.cantidad > 0);
    if (lineas.length === 0) throw new ErrorDeHerramienta(`En la solicitud ${numeroDe(solicitud)} no queda nada ${seleccion.queQueda}.`);
    return lineas;
  }

  const porId = new Map(items.map((item) => [item.id.toLowerCase(), item]));
  const vistos = new Set<string>();
  return pedidas.map((pedida) => {
    const id = pedida.articulo.trim().toLowerCase();
    const item = porId.get(id);
    if (!item) {
      throw new ErrorDeHerramienta(`«${pedida.articulo}» no es un artículo de la solicitud ${numeroDe(solicitud)}. Usa los id que da ver_solicitud.`);
    }
    if (vistos.has(id)) throw new ErrorDeHerramienta(`«${item.product_name}» aparece dos veces: junta sus unidades en una sola línea.`);
    vistos.add(id);
    const queda = seleccion.disponible(item);
    if (pedida.cantidad > queda) {
      throw new ErrorDeHerramienta(
        `De «${item.product_name}» quedan ${queda} unidades ${seleccion.queQueda} y se han indicado ${pedida.cantidad}.`
      );
    }
    return { request_item_id: item.id, cantidad: pedida.cantidad };
  });
};

const exigirPedida = (solicitud: Solicitud, accion: string): void => {
  if (!ESTADOS_CON_PEDIDO.includes(solicitud.status)) {
    throw new ErrorDeHerramienta(
      `Solo se puede ${accion} en una solicitud ya pedida al proveedor; la ${numeroDe(solicitud)} todavía no lo está.`
    );
  }
};

const describirLineas = (solicitud: Solicitud, lineas: readonly LineaDeArticulo[]) => {
  const porId = new Map((solicitud.items ?? []).map((item) => [item.id, item]));
  return lineas.map((linea) => ({
    producto: porId.get(linea.request_item_id)?.product_name ?? null,
    catalogo: porId.get(linea.request_item_id)?.catalog_number ?? null,
    cantidad: linea.cantidad,
  }));
};

const registrarRecepcion: Herramienta<Contexto> = {
  name: "registrar_recepcion",
  title: "Registrar recepción de artículos",
  description:
    "Marca como recibidos artículos de una solicitud ya pedida: crea el albarán, suma las unidades al inventario y, si con esto ha llegado todo, deja la solicitud como recibida. No adjunta el archivo del albarán ni da de alta viales de anticuerpos (eso se hace en la web)." +
    AVISO_CONFIRMAR,
  escribe: true,
  parametros: {
    laboratorio: PARAMETRO_LAB,
    solicitud: PARAMETRO_SOLICITUD,
    numero_albaran: { type: "string", description: "Número del albarán del proveedor. Conviene darlo: con número, LabFlow rechaza un albarán repetido; sin él genera uno y no puede detectar la repetición.", maxLength: 100 },
    articulos: parametroLineas("recibir"),
    todo_lo_pendiente: { type: "boolean", description: "Verdadero para recibir todas las unidades que faltan de todos los artículos." },
    confirmar: PARAMETRO_CONFIRMAR,
  },
  obligatorios: ["solicitud"],
  ejecutar: async (argumentos, contexto) => {
    const ambito = await abrirAmbito(argumentos, contexto);
    const solicitud = await buscarSolicitud(ambito.datos, String(argumentos.solicitud).trim());
    exigirPedida(solicitud, "recibir material");
    if (!solicitud.sede_id) {
      throw new ErrorDeHerramienta(
        `La solicitud ${numeroDe(solicitud)} no tiene sede asignada, así que no se sabe a qué inventario sumar. Recíbela desde la web, que deja elegirla.`
      );
    }
    const recibido = sumarPorArticulo(await ambito.datos.recibidos([solicitud.id]));
    const lineas = resolverLineas(solicitud, {
      articulos: argumentos.articulos,
      todo: argumentos.todo_lo_pendiente,
      nombreTodo: "todo_lo_pendiente",
      disponible: (item) => item.quantity - (recibido.get(item.id) ?? 0),
      queQueda: "por recibir",
    });
    const numeroAlbaran = texto(argumentos.numero_albaran);
    if (argumentos.confirmar !== true) {
      return vistaPrevia(ambito.lab.nombre, solicitud, {
        albaran: numeroAlbaran ?? "(lo genera LabFlow)",
        se_recibiria: describirLineas(solicitud, lineas),
      });
    }
    const albaran = await ambito.datos.recibir(solicitud.id, numeroAlbaran, lineas);
    return {
      registrado: true,
      laboratorio: ambito.lab.nombre,
      solicitud: numeroDe(solicitud),
      solicitud_id: solicitud.id,
      albaran: albaran.numero,
      recibido: describirLineas(solicitud, lineas),
      solicitud_completa: albaran.completa,
      enlace: `${ambito.urlWeb}/#/requests/${solicitud.id}`,
      pendiente_en_la_web: "Adjuntar el PDF del albarán y, si hay anticuerpos de citometría, dar de alta sus viales (lote y caducidad).",
    };
  },
};

const registrarFactura: Herramienta<Contexto> = {
  name: "registrar_factura",
  title: "Registrar factura",
  description:
    "Registra una factura del proveedor sobre artículos ya recibidos de una solicitud, con su número y las unidades facturadas de cada artículo. Solo se pueden facturar unidades recibidas y aún sin facturar. No adjunta el archivo de la factura (eso se hace en la web)." +
    AVISO_CONFIRMAR,
  escribe: true,
  parametros: {
    laboratorio: PARAMETRO_LAB,
    solicitud: PARAMETRO_SOLICITUD,
    numero_factura: { type: "string", description: "Número de la factura tal como figura en el documento.", maxLength: 100 },
    articulos: parametroLineas("facturar"),
    todo_lo_recibido: { type: "boolean", description: "Verdadero para facturar todas las unidades recibidas que aún no tienen factura." },
    confirmar: PARAMETRO_CONFIRMAR,
  },
  obligatorios: ["solicitud", "numero_factura"],
  ejecutar: async (argumentos, contexto) => {
    const ambito = await abrirAmbito(argumentos, contexto);
    const solicitud = await buscarSolicitud(ambito.datos, String(argumentos.solicitud).trim());
    exigirPedida(solicitud, "registrar una factura");
    const numero = texto(argumentos.numero_factura);
    if (!numero) throw new ErrorDeHerramienta("Falta el número de la factura.");

    const [recibidos, facturados, facturas] = await Promise.all([
      ambito.datos.recibidos([solicitud.id]),
      ambito.datos.facturados([solicitud.id]),
      ambito.datos.facturas(solicitud.id),
    ]);
    const yaRegistrada = facturas.some(
      (factura) => (factura.invoice_number ?? "").trim().toLocaleLowerCase("es") === numero.toLocaleLowerCase("es")
    );
    if (yaRegistrada) {
      throw new ErrorDeHerramienta(`La factura «${numero}» ya está registrada en la solicitud ${numeroDe(solicitud)}.`);
    }
    const recibido = sumarPorArticulo(recibidos);
    const facturado = sumarPorArticulo(facturados);
    const lineas = resolverLineas(solicitud, {
      articulos: argumentos.articulos,
      todo: argumentos.todo_lo_recibido,
      nombreTodo: "todo_lo_recibido",
      disponible: (item) => (recibido.get(item.id) ?? 0) - (facturado.get(item.id) ?? 0),
      queQueda: "recibidas y sin facturar",
    });
    if (argumentos.confirmar !== true) {
      return vistaPrevia(ambito.lab.nombre, solicitud, { factura: numero, se_facturaria: describirLineas(solicitud, lineas) });
    }
    const factura = await ambito.datos.facturar(solicitud.id, numero, lineas);
    return {
      registrado: true,
      laboratorio: ambito.lab.nombre,
      solicitud: numeroDe(solicitud),
      solicitud_id: solicitud.id,
      factura: factura.numero,
      facturado: describirLineas(solicitud, lineas),
      enlace: `${ambito.urlWeb}/#/requests/${solicitud.id}`,
      pendiente_en_la_web: "La factura queda registrada sin archivo: el conector no puede adjuntar el PDF.",
    };
  },
};

export const ACCIONES: readonly Herramienta<Contexto>[] = [registrarRecepcion, registrarFactura];
