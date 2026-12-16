// Comprueba la lógica del conector MCP (supabase/functions/mcp) sin base de datos:
// el protocolo JSON-RPC, el cálculo de pendientes y las herramientas contra un
// repositorio de mentira.
// Uso (Node 22.6+):  node --experimental-strip-types scripts/probar-mcp.mjs
import { atenderCuerpo, atenderMensaje } from "../supabase/functions/mcp/protocolo.ts";
import { calcularPorRecibir, calcularSinFactura, importeDe } from "../supabase/functions/mcp/pendientes.ts";
import { HERRAMIENTAS, elegirLaboratorio } from "../supabase/functions/mcp/herramientas.ts";
import { ACCIONES } from "../supabase/functions/mcp/acciones.ts";
import { esDestinoDeConfianza, esRedireccionSegura, nombreDeAplicacion } from "../src/lib/oauth-consent.ts";

let fallos = 0;
const comprobar = (titulo, obtenido, esperado) => {
  const ok = JSON.stringify(obtenido) === JSON.stringify(esperado);
  if (!ok) fallos++;
  console.log(`${ok ? "OK   " : "FALLO"} ${titulo}${ok ? "" : `: ${JSON.stringify(obtenido)} (esperado ${JSON.stringify(esperado)})`}`);
};

// ---------------------------------------------------------------- datos de prueba
const articulo = (id, cantidad, precio = 10) => ({
  id, product_name: `Producto ${id}`, catalog_number: `CAT-${id}`, brand: "Marca", quantity: cantidad,
  unit_price: precio, format: null, notes: null,
});
const solicitud = (id, status, items, extra = {}) => ({
  id, request_number: `S-${id}`, created_at: "2026-11-01T10:00:00Z", status, vendor_id: "prov-1",
  requester_id: "user-1", notes: null, project_codes: ["proy-1"], po_number: null, quote_url: null,
  po_url: null, direccion_envio: "CIBM, Granada", sede_id: "sede-1", items, ...extra,
});

const ID_PEDIDA = "11111111-1111-4111-8111-111111111111";
const SOLICITUDES = [
  solicitud("pend", "Pending", [articulo("a0", 1)]),
  solicitud(ID_PEDIDA, "Ordered", [articulo("a1", 5), articulo("a2", 2)], {
    request_number: "S-100", po_number: "PO-77", quote_url: "u1/s/quote/presu.pdf", po_url: "u1/s/po/orden.pdf",
  }),
  solicitud("recib", "Received", [articulo("a3", 4)], { sede_id: null }),
];
const RECIBIDOS = [
  { request_item_id: "a1", cantidad: 2 },
  { request_item_id: "a1", cantidad: 1 },
  { request_item_id: "a2", cantidad: 2 },
  { request_item_id: "a3", cantidad: 4 },
];
const FACTURADOS = [{ request_item_id: "a3", cantidad: 1 }];
const proveedor = () => "Fisher";

// ---------------------------------------------------------------- pendientes
const porRecibir = calcularPorRecibir(SOLICITUDES, RECIBIDOS, proveedor);
comprobar("por recibir: solo artículos de pedidos con unidades pendientes",
  porRecibir.map((p) => [p.articulo_id, p.pedido, p.recibido, p.pendiente]), [["a1", 5, 3, 2]]);

const sinFactura = calcularSinFactura(SOLICITUDES, RECIBIDOS, FACTURADOS, proveedor);
comprobar("sin factura: recibido menos facturado, en pedidas y recibidas",
  sinFactura.map((p) => [p.articulo_id, p.recibido, p.facturado, p.pendiente]),
  [["a1", 3, 0, 3], ["a2", 2, 0, 2], ["a3", 4, 1, 3]]);

comprobar("importe: suma de cantidad por precio", importeDe([articulo("x", 2, 1.5), articulo("y", 1, 0.1)]), 3.1);
comprobar("importe: null si falta algún precio", importeDe([articulo("x", 2, null)]), null);

// ---------------------------------------------------------------- repositorio de mentira
const LAB_A = { id: "lab-a", slug: "farbioq", nombre: "FarBioQ" };
const LAB_B = { id: "lab-b", slug: "cardio", nombre: "Cardio" };
const firmados = [];
const recepciones = [];
const facturasNuevas = [];
let facturasExistentes = [];
const repositorio = () => ({
  solicitudes: async (estados) => SOLICITUDES.filter((s) => !estados || estados.includes(s.status)),
  solicitudPorId: async (id) => SOLICITUDES.find((s) => s.id === id) ?? null,
  solicitudPorNumero: async (numero) => SOLICITUDES.find((s) => s.request_number === numero) ?? null,
  recibidos: async () => RECIBIDOS,
  facturados: async () => FACTURADOS,
  proveedores: async () => [{
    id: "prov-1", nombre: "Fisher", contacto: "Ana", email_presupuesto: "p@fisher.test",
    email_pedido: "o@fisher.test", telefono: null, marcas: ["Gibco"], notas: null, ambito: "global",
  }],
  personas: async () => [{ id: "user-1", nombre: "Niceto" }],
  proyectos: async () => [{ id: "proy-1", nombre: "Proyecto Uno", codigo: "P1" }],
  albaranes: async () => [{ id: "alb1", slip_number: "ALB-9", received_at: "2026-11-05T09:00:00Z", slip_url: "u1/s/slip/albaran.pdf" }],
  facturas: async () => facturasExistentes,
  recibir: async (solicitudId, numero, lineas) => { recepciones.push([solicitudId, numero, lineas]); return { numero: numero ?? "SLIP-1", completa: false }; },
  facturar: async (solicitudId, numero, lineas) => { facturasNuevas.push([solicitudId, numero, lineas]); return { numero }; },
  firmarArchivo: async (ruta, segundos) => { firmados.push([ruta, segundos]); return `https://firmado.test/${ruta}`; },
});
const contextoCon = (labs) => ({
  laboratorios: async () => labs,
  repositorio,
  urlWeb: (lab) => `https://${lab.slug}.test`,
});
const OPCIONES = {
  info: { name: "labflow", title: "LabFlow", version: "0", instructions: "x" },
  herramientas: [...HERRAMIENTAS, ...ACCIONES],
};
let siguienteId = 1;
const llamar = async (nombre, argumentos = {}, labs = [LAB_A]) => {
  const respuesta = await atenderMensaje(
    OPCIONES,
    { jsonrpc: "2.0", id: siguienteId++, method: "tools/call", params: { name: nombre, arguments: argumentos } },
    contextoCon(labs)
  );
  const resultado = respuesta.result;
  const textoResultado = resultado?.content?.[0]?.text ?? "";
  return { error: respuesta.error ?? null, esError: resultado?.isError ?? null, texto: textoResultado,
    datos: resultado && !resultado.isError ? JSON.parse(textoResultado) : null };
};

// ---------------------------------------------------------------- protocolo
const inicio = await atenderMensaje(OPCIONES, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, contextoCon([LAB_A]));
comprobar("initialize: acepta la versión del cliente si la conoce", inicio.result.protocolVersion, "2025-06-18");
const inicioRaro = await atenderMensaje(OPCIONES, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } }, contextoCon([LAB_A]));
comprobar("initialize: propone la más reciente si no la conoce", inicioRaro.result.protocolVersion, "2025-11-25");

const lista = await atenderMensaje(OPCIONES, { jsonrpc: "2.0", id: 2, method: "tools/list" }, contextoCon([LAB_A]));
comprobar("tools/list: ocho consultas y dos acciones", lista.result.tools.map((t) => t.name), [
  "listar_laboratorios", "resumen_panel", "listar_solicitudes", "ver_solicitud",
  "listar_articulos_por_recibir", "listar_recibidos_sin_factura", "listar_proveedores", "obtener_enlace_documento",
  "registrar_recepcion", "registrar_factura",
]);
comprobar("tools/list: ninguna se anuncia como destructiva", lista.result.tools.every((t) => t.annotations.destructiveHint === false), true);
comprobar("tools/list: esquemas cerrados", lista.result.tools.every((t) => t.inputSchema.additionalProperties === false), true);

comprobar("notificación: sin respuesta", await atenderMensaje(OPCIONES, { jsonrpc: "2.0", method: "notifications/initialized" }, contextoCon([LAB_A])), null);
comprobar("solo notificaciones en lista: sin respuesta", await atenderCuerpo(OPCIONES, [{ jsonrpc: "2.0", method: "notifications/initialized" }], contextoCon([LAB_A])), null);
comprobar("método desconocido: -32601", (await atenderMensaje(OPCIONES, { jsonrpc: "2.0", id: 3, method: "resources/list" }, contextoCon([LAB_A]))).error.code, -32601);
comprobar("mensaje sin jsonrpc: -32600", (await atenderMensaje(OPCIONES, { id: 3, method: "ping" }, contextoCon([LAB_A]))).error.code, -32600);
comprobar("herramienta desconocida: -32602", (await llamar("borrar_todo")).error.code, -32602);
comprobar("ping", (await atenderMensaje(OPCIONES, { jsonrpc: "2.0", id: "p", method: "ping" }, contextoCon([LAB_A]))).result, {});

// ---------------------------------------------------------------- validación de argumentos
comprobar("argumento desconocido: error de herramienta", (await llamar("listar_solicitudes", { tabla: "profiles" })).esError, true);
comprobar("fase fuera de la lista: error", (await llamar("listar_solicitudes", { fase: "todas" })).esError, true);
comprobar("límite por encima del máximo: error", (await llamar("listar_solicitudes", { limite: 5000 })).esError, true);
comprobar("falta parámetro obligatorio: error", (await llamar("ver_solicitud", {})).texto, "Falta «solicitud».");

// ---------------------------------------------------------------- laboratorio
comprobar("un solo lab: se elige solo", elegirLaboratorio([LAB_A], null).slug, "farbioq");
comprobar("varios labs sin indicar: pide elegir", (await llamar("resumen_panel", {}, [LAB_A, LAB_B])).esError, true);
comprobar("varios labs indicando uno: funciona", (await llamar("resumen_panel", { laboratorio: "cardio" }, [LAB_A, LAB_B])).datos.laboratorio, "Cardio");
comprobar("lab ajeno: error", (await llamar("resumen_panel", { laboratorio: "otro" }, [LAB_A])).esError, true);
comprobar("sin labs: error", (await llamar("resumen_panel", {}, [])).esError, true);

// ---------------------------------------------------------------- herramientas
const panel = (await llamar("resumen_panel")).datos;
comprobar("resumen del panel", [panel.solicitudes, panel.articulos_por_recibir, panel.articulos_recibidos_sin_factura],
  [{ pendiente: 1, presupuesto: 0, po_pendiente: 0, por_recibir: 1 }, 1, 3]);

const todas = (await llamar("listar_solicitudes")).datos;
comprobar("listar solicitudes: todas", todas.total, 3);
const pedida = (await llamar("listar_solicitudes", { fase: "por_recibir" })).datos.filas[0];
comprobar("listar solicitudes: fila resumida",
  [pedida.numero, pedida.estado, pedida.proveedor, pedida.solicitante, pedida.proyectos, pedida.importe, pedida.enlace],
  ["S-100", "Pedido realizado (por recibir)", "Fisher", "Niceto", ["P1 · Proyecto Uno"], 70, `https://farbioq.test/#/requests/${ID_PEDIDA}`]);
comprobar("listar solicitudes: fase sin_facturar", (await llamar("listar_solicitudes", { fase: "sin_facturar" })).datos.filas.map((f) => f.numero), ["S-100", "S-recib"]);
comprobar("listar solicitudes: buscar por PO", (await llamar("listar_solicitudes", { buscar: "po-77" })).datos.total, 1);
comprobar("listar solicitudes: límite", (await llamar("listar_solicitudes", { limite: 1 })).datos, { total: 3, devueltas: 1, filas: [todas.filas[0]] });

const ficha = (await llamar("ver_solicitud", { solicitud: "S-100" })).datos;
comprobar("ver solicitud por número: artículos con recibido y facturado",
  ficha.articulos.map((a) => [a.catalogo, a.pedido, a.recibido, a.facturado]), [["CAT-a1", 5, 3, 0], ["CAT-a2", 2, 2, 0]]);
comprobar("ver solicitud: documentos sin la ruta interna",
  ficha.documentos.map((d) => [d.id, d.tipo, d.referencia, d.archivo, "ruta" in d]),
  [[`cot-${ID_PEDIDA}`, "presupuesto", null, "presu.pdf", false], [`po-${ID_PEDIDA}`, "orden_de_compra", "PO-77", "orden.pdf", false], ["alb-alb1", "albaran", "ALB-9", "albaran.pdf", false]]);
comprobar("ver solicitud por id", (await llamar("ver_solicitud", { solicitud: ID_PEDIDA })).datos.numero, "S-100");
comprobar("ver solicitud inexistente: error", (await llamar("ver_solicitud", { solicitud: "S-999" })).esError, true);

comprobar("por recibir", (await llamar("listar_articulos_por_recibir")).datos.filas.map((f) => [f.catalogo, f.pendiente]), [["CAT-a1", 2]]);
comprobar("sin factura con búsqueda", (await llamar("listar_recibidos_sin_factura", { buscar: "cat-a3" })).datos.filas.map((f) => f.pendiente), [3]);
comprobar("proveedores: sin id interno", (await llamar("listar_proveedores", { buscar: "gibco" })).datos.filas.map((p) => [p.nombre, "id" in p]), [["Fisher", false]]);

const enlace = (await llamar("obtener_enlace_documento", { solicitud: "S-100", documento: "alb-alb1" })).datos;
comprobar("enlace de documento: firma la ruta del propio documento", [enlace.enlace, firmados.at(-1)],
  ["https://firmado.test/u1/s/slip/albaran.pdf", ["u1/s/slip/albaran.pdf", 300]]);
const firmasAntes = firmados.length;
comprobar("enlace de documento ajeno a la solicitud: error y no firma nada",
  [(await llamar("obtener_enlace_documento", { solicitud: "S-100", documento: "u1/otra/ruta.pdf" })).esError, firmados.length], [true, firmasAntes]);

comprobar("clave heredada de Object no pasa por parámetro", (await llamar("listar_solicitudes", { constructor: "x" })).esError, true);
comprobar("lista de más de 5 mensajes: rechazada", (await atenderCuerpo(OPCIONES, Array(6).fill({ jsonrpc: "2.0", id: 1, method: "ping" }), contextoCon([LAB_A]))).error.code, -32600);
comprobar("herramienta sin obligatorios: sin «required»", "required" in lista.result.tools[0].inputSchema, false);

// ---------------------------------------------------------------- acciones
const anotaciones = Object.fromEntries(lista.result.tools.map((t) => [t.name, t.annotations.readOnlyHint]));
comprobar("las consultas se anuncian de solo lectura y las acciones no",
  [anotaciones.ver_solicitud, anotaciones.registrar_recepcion, anotaciones.registrar_factura], [true, false, false]);
comprobar("ver_solicitud da el id de cada artículo", (await llamar("ver_solicitud", { solicitud: "S-100" })).datos.articulos.map((a) => a.id), ["a1", "a2"]);

const recepcion = await llamar("registrar_recepcion", { solicitud: "S-100", numero_albaran: " ALB-1 ", articulos: [{ articulo: "a1", cantidad: 2 }], confirmar: true });
comprobar("recepción: registra las líneas pedidas", recepciones.at(-1), [ID_PEDIDA, "ALB-1", [{ request_item_id: "a1", cantidad: 2 }]]);
comprobar("recepción: devuelve albarán y producto", [recepcion.datos.albaran, recepcion.datos.recibido[0].producto], ["ALB-1", "Producto a1"]);
await llamar("registrar_recepcion", { solicitud: "S-100", todo_lo_pendiente: true, confirmar: true });
comprobar("recepción de todo lo pendiente: solo lo que falta, sin número de albarán", recepciones.at(-1), [ID_PEDIDA, null, [{ request_item_id: "a1", cantidad: 2 }]]);

const antes = recepciones.length;
const previa = await llamar("registrar_recepcion", { solicitud: "S-100", numero_albaran: "ALB-2", todo_lo_pendiente: true });
comprobar("recepción sin confirmar: solo resumen, con laboratorio y líneas",
  [previa.datos.registrado, previa.datos.laboratorio, previa.datos.se_recibiria], [false, "FarBioQ", [{ producto: "Producto a1", catalogo: "CAT-a1", cantidad: 2 }]]);
const previaFactura = await llamar("registrar_factura", { solicitud: "S-100", numero_factura: "F-9", todo_lo_recibido: true, confirmar: false });
comprobar("factura sin confirmar: solo resumen", [previaFactura.datos.registrado, facturasNuevas.length], [false, 0]);
const rechazos = {
  "más unidades de las que faltan": { solicitud: "S-100", articulos: [{ articulo: "a1", cantidad: 3 }] },
  "artículo ya recibido entero": { solicitud: "S-100", articulos: [{ articulo: "a2", cantidad: 1 }] },
  "artículo de otra solicitud": { solicitud: "S-100", articulos: [{ articulo: "a3", cantidad: 1 }] },
  "artículo repetido": { solicitud: "S-100", articulos: [{ articulo: "a1", cantidad: 1 }, { articulo: "a1", cantidad: 1 }] },
  "ni artículos ni todo": { solicitud: "S-100" },
  "artículos y todo a la vez": { solicitud: "S-100", todo_lo_pendiente: true, articulos: [{ articulo: "a1", cantidad: 1 }] },
  "solicitud sin pedir": { solicitud: "S-pend", todo_lo_pendiente: true },
  "solicitud sin sede": { solicitud: "S-recib", todo_lo_pendiente: true },
  "solicitud inexistente": { solicitud: "S-nada", todo_lo_pendiente: true },
  "cantidad cero": { solicitud: "S-100", articulos: [{ articulo: "a1", cantidad: 0 }] },
  "lista vacía": { solicitud: "S-100", articulos: [] },
  "campo desconocido en una línea": { solicitud: "S-100", articulos: [{ articulo: "a1", cantidad: 1, precio: 3 }] },
  "línea sin cantidad": { solicitud: "S-100", articulos: [{ articulo: "a1" }] },
  "artículos que no es lista": { solicitud: "S-100", articulos: "a1" },
};
for (const [caso, argumentos] of Object.entries(rechazos)) {
  comprobar(`recepción rechazada: ${caso}`, (await llamar("registrar_recepcion", { ...argumentos, confirmar: true })).esError, true);
}
comprobar("ningún rechazo llega a registrar nada", recepciones.length, antes);

await llamar("registrar_factura", { solicitud: "S-100", numero_factura: "F-1", todo_lo_recibido: true, confirmar: true });
comprobar("factura de todo lo recibido: recibido menos facturado", facturasNuevas.at(-1),
  [ID_PEDIDA, "F-1", [{ request_item_id: "a1", cantidad: 3 }, { request_item_id: "a2", cantidad: 2 }]]);
await llamar("registrar_factura", { solicitud: "S-recib", numero_factura: "F-2", articulos: [{ articulo: "a3", cantidad: 3 }], confirmar: true });
comprobar("factura parcial en solicitud recibida", facturasNuevas.at(-1), ["recib", "F-2", [{ request_item_id: "a3", cantidad: 3 }]]);
const facturasAntes = facturasNuevas.length;
comprobar("factura rechazada: más de lo recibido sin facturar", (await llamar("registrar_factura", { solicitud: "S-recib", numero_factura: "F-3", articulos: [{ articulo: "a3", cantidad: 4 }], confirmar: true })).esError, true);
comprobar("factura rechazada: sin número", (await llamar("registrar_factura", { solicitud: "S-100", todo_lo_recibido: true, confirmar: true })).esError, true);
comprobar("factura rechazada: solicitud sin pedir", (await llamar("registrar_factura", { solicitud: "S-pend", numero_factura: "F-4", todo_lo_recibido: true, confirmar: true })).esError, true);
facturasExistentes = [{ id: "f0", invoice_number: "f-1 ", invoiced_at: "2026-11-06T09:00:00Z", invoice_url: null }];
comprobar("factura rechazada: número ya registrado en la solicitud", (await llamar("registrar_factura", { solicitud: "S-100", numero_factura: "F-1", todo_lo_recibido: true, confirmar: true })).esError, true);
facturasExistentes = [];
comprobar("ningún rechazo llega a registrar factura", facturasNuevas.length, facturasAntes);

// ---------------------------------------------------------------- pantalla de consentimiento
comprobar("redirección: https sí; esquemas propios, javascript y http remoto no",
  ["https://claude.ai/api/mcp/auth_callback", "http://localhost:3000/cb", "http://malo.test/cb", "javascript:alert(1)", "ms-msdt:x", "no-es-url"].map(esRedireccionSegura),
  [true, true, false, false, false, false]);
comprobar("destino de confianza: solo Claude y la propia máquina",
  ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/cb", "http://127.0.0.1:5000/cb", "https://claude.ai.malo.test/cb", "https://malo.test/claude.ai"].map(esDestinoDeConfianza),
  [true, true, true, false, false]);
comprobar("nombre de aplicación: sin caracteres de dirección y acotado",
  [nombreDeAplicacion("Clau\u202Ede"), nombreDeAplicacion("  "), nombreDeAplicacion("x".repeat(80)).length], ["Claude", "Una aplicación", 61]);

console.log(fallos === 0 ? "\nTodo correcto." : `\n${fallos} comprobación(es) fallan.`);
process.exit(fallos === 0 ? 0 : 1);
