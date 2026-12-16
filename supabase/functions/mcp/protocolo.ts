/**
 * Protocolo MCP (JSON-RPC 2.0 sobre HTTP, sin estado ni streaming).
 *
 * Solo lo que usa un servidor de herramientas: initialize, ping, tools/list y
 * tools/call. Cada petición es independiente (no hay sesión), que es lo que
 * encaja con una función Edge. Sin dependencias: se prueba con Node
 * (scripts/probar-mcp.mjs).
 */

export const VERSIONES_PROTOCOLO = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
const VERSION_PREFERIDA = VERSIONES_PROTOCOLO[0];

const ERROR_PETICION_INVALIDA = -32600;
const ERROR_METODO_DESCONOCIDO = -32601;
const ERROR_PARAMETROS = -32602;
const ERROR_INTERNO = -32603;

type TipoParametro = "string" | "integer" | "number" | "boolean";

export interface ParametroSimple {
  type: TipoParametro;
  description: string;
  enum?: readonly string[];
  minimum?: number;
  maximum?: number;
  maxLength?: number;
}

/** Lista de objetos planos (las líneas de un albarán o de una factura). */
export interface ParametroLista {
  type: "array";
  description: string;
  minItems: number;
  maxItems: number;
  items: {
    type: "object";
    properties: Readonly<Record<string, ParametroSimple>>;
    required: readonly string[];
    additionalProperties: false;
  };
}

export type Parametro = ParametroSimple | ParametroLista;

export interface Herramienta<Contexto> {
  name: string;
  title: string;
  description: string;
  parametros: Readonly<Record<string, Parametro>>;
  obligatorios?: readonly string[];
  /** La herramienta cambia datos. Si falta, es de solo lectura. */
  escribe?: boolean;
  ejecutar: (argumentos: Record<string, unknown>, contexto: Contexto) => Promise<unknown>;
}

export interface InfoServidor {
  name: string;
  title: string;
  version: string;
  instructions: string;
}

/** Error que se puede enseñar tal cual a quien usa el conector. */
export class ErrorDeHerramienta extends Error {}

interface MensajeRpc {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

export interface RespuestaRpc {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

const MAX_LONGITUD_TEXTO = 200;
/** Cada llamada puede costar varias consultas: una lista larga multiplicaría la carga de una sola petición. */
const MAX_MENSAJES_POR_PETICION = 5;

const esObjeto = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === "object" && valor !== null && !Array.isArray(valor);

const idValido = (id: unknown): id is string | number => typeof id === "string" || typeof id === "number";

const respuestaError = (id: unknown, code: number, message: string): RespuestaRpc => ({
  jsonrpc: "2.0",
  id: idValido(id) ? id : null,
  error: { code, message },
});

const validarLista = (nombre: string, valor: unknown, parametro: ParametroLista): string | null => {
  if (!Array.isArray(valor)) return `«${nombre}» tiene que ser una lista.`;
  if (valor.length < parametro.minItems) return `«${nombre}» no puede estar vacía.`;
  if (valor.length > parametro.maxItems) return `«${nombre}» admite como mucho ${parametro.maxItems} elementos.`;
  const { properties, required } = parametro.items;
  for (const [indice, elemento] of valor.entries()) {
    const donde = `${nombre}[${indice}]`;
    if (!esObjeto(elemento)) return `«${donde}» tiene que ser un objeto.`;
    for (const campo of required) {
      if (elemento[campo] === undefined || elemento[campo] === null) return `Falta «${campo}» en «${donde}».`;
    }
    for (const [campo, contenido] of Object.entries(elemento)) {
      if (!Object.hasOwn(properties, campo)) return `«${campo}» no es un campo de «${donde}».`;
      if (contenido === undefined || contenido === null) continue;
      const problema = validarValor(`${donde}.${campo}`, contenido, properties[campo]);
      if (problema) return problema;
    }
  }
  return null;
};

const validarValor = (nombre: string, valor: unknown, parametro: Parametro): string | null => {
  if (parametro.type === "array") return validarLista(nombre, valor, parametro);
  if (parametro.type === "string") {
    if (typeof valor !== "string") return `«${nombre}» tiene que ser un texto.`;
    if (valor.length > (parametro.maxLength ?? MAX_LONGITUD_TEXTO)) return `«${nombre}» es demasiado largo.`;
    if (parametro.enum && !parametro.enum.includes(valor)) {
      return `«${nombre}» tiene que ser uno de: ${parametro.enum.join(", ")}.`;
    }
    return null;
  }
  if (parametro.type === "integer" || parametro.type === "number") {
    const entero = parametro.type === "integer";
    if (typeof valor !== "number" || !(entero ? Number.isInteger(valor) : Number.isFinite(valor))) {
      return `«${nombre}» tiene que ser un número${entero ? " entero" : ""}.`;
    }
    if (parametro.minimum !== undefined && valor < parametro.minimum) return `«${nombre}» no puede ser menor que ${parametro.minimum}.`;
    if (parametro.maximum !== undefined && valor > parametro.maximum) return `«${nombre}» no puede ser mayor que ${parametro.maximum}.`;
    return null;
  }
  return typeof valor === "boolean" ? null : `«${nombre}» tiene que ser verdadero o falso.`;
};

/** Devuelve el primer problema de los argumentos, o null si están bien. */
export const validarArgumentos = <C>(herramienta: Herramienta<C>, argumentos: Record<string, unknown>): string | null => {
  for (const nombre of herramienta.obligatorios ?? []) {
    if (argumentos[nombre] === undefined || argumentos[nombre] === null) return `Falta «${nombre}».`;
  }
  for (const [nombre, valor] of Object.entries(argumentos)) {
    // hasOwn: «constructor» o «__proto__» no son parámetros aunque existan en todo objeto.
    const parametro = Object.hasOwn(herramienta.parametros, nombre) ? herramienta.parametros[nombre] : undefined;
    if (!parametro) return `«${nombre}» no es un parámetro de ${herramienta.name}.`;
    if (valor === undefined || valor === null) continue;
    const problema = validarValor(nombre, valor, parametro);
    if (problema) return problema;
  }
  return null;
};

const describirHerramienta = <C>(herramienta: Herramienta<C>) => ({
  name: herramienta.name,
  title: herramienta.title,
  description: herramienta.description,
  inputSchema: {
    type: "object",
    properties: herramienta.parametros,
    // Sin obligatorios no se emite `required`: hay validadores que no admiten la lista vacía.
    ...(herramienta.obligatorios?.length ? { required: [...herramienta.obligatorios] } : {}),
    additionalProperties: false,
  },
  // Las que escriben añaden registros (no borran ni pisan), pero repetirlas duplica: no son idempotentes.
  annotations: {
    title: herramienta.title,
    readOnlyHint: !herramienta.escribe,
    destructiveHint: false,
    idempotentHint: !herramienta.escribe,
    openWorldHint: false,
  },
});

const resultadoTexto = (texto: string, esError = false) => ({
  content: [{ type: "text", text: texto }],
  isError: esError,
});

export interface OpcionesServidor<Contexto> {
  info: InfoServidor;
  herramientas: readonly Herramienta<Contexto>[];
  /** Recibe los fallos inesperados (para el registro del servidor). */
  alFallar?: (herramienta: string, error: unknown) => void;
}

const llamarHerramienta = async <C>(
  opciones: OpcionesServidor<C>,
  id: string | number,
  params: unknown,
  contexto: C,
): Promise<RespuestaRpc> => {
  if (!esObjeto(params) || typeof params.name !== "string") {
    return respuestaError(id, ERROR_PARAMETROS, "Falta el nombre de la herramienta.");
  }
  const herramienta = opciones.herramientas.find((candidata) => candidata.name === params.name);
  if (!herramienta) return respuestaError(id, ERROR_PARAMETROS, `Herramienta desconocida: ${params.name}`);

  const argumentos = params.arguments ?? {};
  if (!esObjeto(argumentos)) return respuestaError(id, ERROR_PARAMETROS, "Los argumentos tienen que ser un objeto.");

  const problema = validarArgumentos(herramienta, argumentos);
  if (problema) return { jsonrpc: "2.0", id, result: resultadoTexto(problema, true) };

  try {
    const datos = await herramienta.ejecutar(argumentos, contexto);
    return { jsonrpc: "2.0", id, result: resultadoTexto(JSON.stringify(datos, null, 2)) };
  } catch (error) {
    if (error instanceof ErrorDeHerramienta) {
      return { jsonrpc: "2.0", id, result: resultadoTexto(error.message, true) };
    }
    opciones.alFallar?.(herramienta.name, error);
    return { jsonrpc: "2.0", id, result: resultadoTexto("No se pudo consultar LabFlow. Inténtalo de nuevo en un momento.", true) };
  }
};

const versionAcordada = (params: unknown): string => {
  const pedida = esObjeto(params) ? params.protocolVersion : undefined;
  return typeof pedida === "string" && (VERSIONES_PROTOCOLO as readonly string[]).includes(pedida)
    ? pedida
    : VERSION_PREFERIDA;
};

/**
 * Atiende un mensaje JSON-RPC. Devuelve null cuando no hay nada que responder
 * (notificaciones y respuestas del cliente).
 */
export const atenderMensaje = async <C>(
  opciones: OpcionesServidor<C>,
  mensaje: unknown,
  contexto: C,
): Promise<RespuestaRpc | null> => {
  if (!esObjeto(mensaje) || (mensaje as MensajeRpc).jsonrpc !== "2.0") {
    return respuestaError(null, ERROR_PETICION_INVALIDA, "Mensaje JSON-RPC no válido.");
  }
  const { id, method, params } = mensaje as MensajeRpc;
  if (typeof method !== "string") {
    // Sin método es una respuesta del cliente a algo que no hemos pedido: se ignora.
    return "result" in mensaje || "error" in mensaje
      ? null
      : respuestaError(id, ERROR_PETICION_INVALIDA, "Falta el método.");
  }
  if (!idValido(id)) {
    return id === undefined ? null : respuestaError(null, ERROR_PETICION_INVALIDA, "Identificador no válido.");
  }

  try {
    switch (method) {
      case "initialize":
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: versionAcordada(params),
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: opciones.info.name, title: opciones.info.title, version: opciones.info.version },
            instructions: opciones.info.instructions,
          },
        };
      case "ping":
        return { jsonrpc: "2.0", id, result: {} };
      case "tools/list":
        return { jsonrpc: "2.0", id, result: { tools: opciones.herramientas.map(describirHerramienta) } };
      case "tools/call":
        return await llamarHerramienta(opciones, id, params, contexto);
      default:
        return respuestaError(id, ERROR_METODO_DESCONOCIDO, `Método no disponible: ${method}`);
    }
  } catch (error) {
    opciones.alFallar?.(method, error);
    return respuestaError(id, ERROR_INTERNO, "Error interno.");
  }
};

/**
 * Atiende el cuerpo de un POST: un mensaje o una lista de mensajes. Devuelve
 * null si nada necesita respuesta (el HTTP responde entonces 202).
 */
export const atenderCuerpo = async <C>(
  opciones: OpcionesServidor<C>,
  cuerpo: unknown,
  contexto: C,
): Promise<RespuestaRpc | RespuestaRpc[] | null> => {
  if (!Array.isArray(cuerpo)) return atenderMensaje(opciones, cuerpo, contexto);
  if (cuerpo.length === 0) return respuestaError(null, ERROR_PETICION_INVALIDA, "Lista de mensajes vacía.");
  if (cuerpo.length > MAX_MENSAJES_POR_PETICION) {
    return respuestaError(null, ERROR_PETICION_INVALIDA, `Como mucho ${MAX_MENSAJES_POR_PETICION} mensajes por petición.`);
  }
  const respuestas: RespuestaRpc[] = [];
  for (const mensaje of cuerpo) {
    const respuesta = await atenderMensaje(opciones, mensaje, contexto);
    if (respuesta) respuestas.push(respuesta);
  }
  return respuestas.length > 0 ? respuestas : null;
};
