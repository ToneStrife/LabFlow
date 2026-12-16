// Comprueba la lógica del conector MCP (supabase/functions/mcp) sin base de datos:
// el protocolo JSON-RPC, el cálculo de pendientes y las herramientas contra un
// repositorio de mentira.
// Uso (Node 22.6+):  node --experimental-strip-types scripts/probar-mcp.mjs
import { atenderCuerpo, atenderMensaje } from "../supabase/functions/mcp/protocolo.ts";
import { calcularPorRecibir, calcularSinFactura, importeDe } from "../supabase/functions/mcp/pendientes.ts";
import { HERRAMIENTAS, elegirLaboratorio } from "../supabase/functions/mcp/herramientas.ts";
import { ACCIONES } from "../supabase/functions/mcp/acciones.ts";
import { HERRAMIENTAS_CRYO } from "../supabase/functions/mcp/cryovault.ts";
import { ACCIONES_CRYO } from "../supabase/functions/mcp/cryovault-acciones.ts";
import { colocar, etiquetaDe, leerPosicion } from "../supabase/functions/mcp/cryovault-colocacion.ts";
import { patronDeBusqueda } from "../supabase/functions/mcp/busqueda.ts";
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
// CryoVault de mentira: un congelador con una caja 2×3 que tiene A1 ocupada y una muestra fuera, en uso.
const ID_CONGELADOR = "22222222-2222-4222-8222-222222222222";
const CONGELADORES = [{ id: ID_CONGELADOR, nombre: "Ultra -80 A", temperatura: -80, ubicacion: "CIBM, Sala 2" }];
const caja = (id, nombre, extra = {}) => ({
  id, nombre, congelador_id: ID_CONGELADOR, filas: 2, columnas: 3, ocupacion: 1, tipo: "standard", estado: "active",
  archivada: false, zona: 1, descripcion: null, ...extra,
});
const CAJAS = [caja("caja-1", "Sueros 2026"), caja("caja-arch", "Antigua", { archivada: true, ocupacion: 0 }), caja("caja-gig", "Gigante", { columnas: 100000, ocupacion: 0 }), caja("caja-uso", "Prestada", { estado: "in_use", filas: 1, columnas: 1, ocupacion: 0 })];
const muestra = (codigo, fila, columna, extra = {}) => ({
  id: `m-${codigo}`, codigo, paciente: "PAC-1", sujeto: null, proyecto: "P1", tipo: "serum", subtipo: null, volumen: 0.5,
  unidades: "mL", concentracion: null, fecha_congelacion: "2026-10-01", fecha_recogida: null, descongelaciones: 0,
  estado: fila ? "active" : "in_use", notas: null, caja_id: "caja-1", fila, columna, posicion: fila ? etiquetaDe({ fila, columna }) : null, ...extra,
});
const MUESTRAS = [muestra("S-001", 1, 1), muestra("S-002", null, null)];
const cajasCreadas = [];
const muestrasGuardadas = [];
let falloAlGuardarMuestras = null;
const cryovault = () => ({
  congeladores: async () => CONGELADORES,
  cajas: async (congeladorId) => CAJAS.filter((c) => !congeladorId || c.congelador_id === congeladorId),
  cajaPorId: async (id) => CAJAS.find((c) => c.id === id) ?? null,
  nombreDeCajaUsado: async (_congeladorId, nombre) => CAJAS.some((c) => c.nombre === nombre) || nombre === "En papelera",
  muestrasDeCaja: async (cajaId) => MUESTRAS.filter((m) => m.caja_id === cajaId),
  buscarMuestras: async (buscado) => MUESTRAS.filter((m) => m.codigo.toLowerCase().includes(buscado.toLowerCase())),
  codigosExistentes: async (codigos) => codigos.filter((codigo) => MUESTRAS.some((m) => m.codigo === codigo)),
  ajustes: async () => ({
    tipos_muestra: ["tissue", "serum", "dna"], tipo_muestra: "tissue", estado_muestra: "active", unidades: "mL",
    max_descongelaciones: 3, filas_caja: 9, columnas_caja: 9, tipo_caja: "standard", estado_caja: "active",
  }),
  crearCaja: async (nueva) => { cajasCreadas.push(nueva); return { id: "caja-nueva" }; },
  crearMuestras: async (cajaId, muestras) => {
    if (falloAlGuardarMuestras) throw falloAlGuardarMuestras;
    muestrasGuardadas.push([cajaId, muestras.map((m) => [m.codigo, m.posicion, m.tipo])]);
  },
});
const contextoCon = (labs) => ({
  laboratorios: async () => labs,
  repositorio,
  cryovault,
  urlWeb: (lab) => `https://${lab.slug}.test`,
});
const OPCIONES = {
  info: { name: "labflow", title: "LabFlow", version: "0", instructions: "x" },
  herramientas: [...HERRAMIENTAS, ...ACCIONES, ...HERRAMIENTAS_CRYO, ...ACCIONES_CRYO],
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
comprobar("tools/list: compras y CryoVault", lista.result.tools.map((t) => t.name), [
  "listar_laboratorios", "resumen_panel", "listar_solicitudes", "ver_solicitud",
  "listar_articulos_por_recibir", "listar_recibidos_sin_factura", "listar_proveedores", "obtener_enlace_documento",
  "registrar_recepcion", "registrar_factura",
  "cryovault_listar_congeladores", "cryovault_listar_cajas", "cryovault_ver_caja", "cryovault_buscar_muestras",
  "cryovault_guardar_muestras",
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
comprobar("entero mal dado: lo dice", (await llamar("listar_solicitudes", { limite: "5" })).texto, "«limite» tiene que ser un número entero.");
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

// ---------------------------------------------------------------- CryoVault: colocación
const CAJA_2X3 = { nombre: "C", filas: 2, columnas: 3 };
const etiquetas = (celdas) => celdas.map(etiquetaDe);
const pedir = (...posiciones) => posiciones.map((posicion, i) => ({ codigo: `M${i + 1}`, posicion }));
comprobar("posición: letra de fila y número de columna", [leerPosicion("a3"), leerPosicion(" B 02 "), leerPosicion("3A"), leerPosicion("A0"), leerPosicion("AA1")],
  [{ fila: 1, columna: 3 }, { fila: 2, columna: 2 }, null, null, null]);
comprobar("colocar por filas: salta las ocupadas", etiquetas(colocar(CAJA_2X3, [{ fila: 1, columna: 1 }], pedir(null, null, null), "por_filas")), ["A2", "A3", "B1"]);
comprobar("colocar por columnas", etiquetas(colocar(CAJA_2X3, [], pedir(null, null, null), "por_columnas")), ["A1", "B1", "A2"]);
comprobar("colocar: las fijas se respetan y las demás las esquivan", etiquetas(colocar(CAJA_2X3, [], pedir(null, "A1", null), "por_filas")), ["A2", "A1", "A3"]);
const noColoca = (ocupadas, pedidas) => { try { colocar(CAJA_2X3, ocupadas, pedidas, "por_filas"); return false; } catch { return true; } };
comprobar("colocar rechaza: celda ocupada, fuera de la caja, repetida, mal escrita y sin sitio",
  [noColoca([{ fila: 1, columna: 1 }], pedir("A1")), noColoca([], pedir("C1")), noColoca([], pedir("A4")), noColoca([], pedir("B2", "b2")), noColoca([], pedir("1A")),
   noColoca([{ fila: 1, columna: 1 }], pedir(null, null, null, null, null, null))], [true, true, true, true, true, true]);
comprobar("búsqueda: los comodines del texto se buscan tal cual", patronDeBusqueda("50%_a\\b*"), "%50\\%\\_a\\\\b_%");

// ---------------------------------------------------------------- CryoVault: consultas
const congeladoresCryo = (await llamar("cryovault_listar_congeladores")).datos;
comprobar("congeladores: cajas y celdas", congeladoresCryo.map((c) => [c.nombre, c.temperatura, c.cajas, c.celdas_ocupadas, c.celdas_libres]), [["Ultra -80 A", -80, 4, 1, 200012]]);
comprobar("cajas: filtro por congelador y texto", (await llamar("cryovault_listar_cajas", { congelador: "ultra -80 a", buscar: "suero" })).datos.filas.map((c) => [c.nombre, c.congelador, c.libres]), [["Sueros 2026", "Ultra -80 A", 5]]);
comprobar("cajas: congelador desconocido es error", (await llamar("cryovault_listar_cajas", { congelador: "Nevera" })).esError, true);
const fichaCaja = (await llamar("cryovault_ver_caja", { caja: "sueros 2026" })).datos;
comprobar("ver caja: muestras colocadas, fuera y posiciones libres",
  [fichaCaja.muestras.map((m) => [m.posicion, m.codigo]), fichaCaja.fuera_de_la_caja.map((m) => m.codigo), fichaCaja.posiciones_libres, fichaCaja.enlace],
  [[["A1", "S-001"]], ["S-002"], ["A2", "A3", "B1", "B2", "B3"], "https://farbioq.test/#/cryovault/box/caja-1"]);
comprobar("ver caja fuera de medida: sin lista de posiciones", (await llamar("cryovault_ver_caja", { caja: "Gigante" })).datos.posiciones_libres, null);
comprobar("ver caja inexistente: error", (await llamar("cryovault_ver_caja", { caja: "Nada" })).esError, true);
const halladas = (await llamar("cryovault_buscar_muestras", { buscar: "s-00" })).datos;
comprobar("buscar muestras: dónde está cada una", halladas.filas.map((m) => [m.codigo, m.congelador, m.caja, m.posicion]),
  [["S-001", "Ultra -80 A", "Sueros 2026", "A1"], ["S-002", "Ultra -80 A", "Sueros 2026", null]]);
comprobar("buscar muestras: un solo carácter es error", (await llamar("cryovault_buscar_muestras", { buscar: "s" })).esError, true);

// ---------------------------------------------------------------- CryoVault: alta de muestras
const NUEVAS = [{ codigo: " S-010 ", tipo: "Suero", volumen: 0.25 }, { codigo: "S-011", posicion: "b3" }, { codigo: "S-012", tipo: "DNA", fecha_congelacion: "2026-12-01" }];
const previaCryo = await llamar("cryovault_guardar_muestras", { caja: "Sueros 2026", muestras: NUEVAS });
comprobar("alta sin confirmar: solo el reparto, sin guardar",
  [previaCryo.datos.guardado, previaCryo.datos.caja_nueva, previaCryo.datos.se_guardarian.map((m) => [m.posicion, m.codigo, m.tipo]), previaCryo.datos.celdas_libres_despues, muestrasGuardadas.length],
  [false, false, [["A2", "S-010", "serum"], ["B3", "S-011", "tissue"], ["A3", "S-012", "dna"]], 2, 0]);
const altaCryo = await llamar("cryovault_guardar_muestras", { caja: "Sueros 2026", muestras: NUEVAS, confirmar: true });
comprobar("alta en caja existente: guarda con su celda y no crea caja",
  [altaCryo.datos.guardado, muestrasGuardadas.at(-1), cajasCreadas.length, altaCryo.datos.enlace],
  [true, ["caja-1", [["S-010", "A2", "serum"], ["S-011", "B3", "tissue"], ["S-012", "A3", "dna"]]], 0, "https://farbioq.test/#/cryovault/box/caja-1"]);
comprobar("alta: avisa de códigos que ya existen", (await llamar("cryovault_guardar_muestras", { caja: "Sueros 2026", muestras: [{ codigo: "S-001" }] })).datos.avisos.length, 1);

await llamar("cryovault_guardar_muestras", { caja: "Plasmas", congelador: "Ultra -80 A", crear_caja: true, filas: 2, columnas: 2, muestras: [{ codigo: "P-1" }, { codigo: "P-2" }, { codigo: "P-3" }], orden: "por_columnas", confirmar: true });
comprobar("alta con caja nueva: crea la caja y la rellena en el orden pedido",
  [cajasCreadas.at(-1), muestrasGuardadas.at(-1)],
  [{ congelador_id: ID_CONGELADOR, nombre: "Plasmas", descripcion: null, filas: 2, columnas: 2, tipo: "standard", estado: "active" },
   ["caja-nueva", [["P-1", "A1", "tissue"], ["P-2", "B1", "tissue"], ["P-3", "A2", "tissue"]]]]);
comprobar("caja nueva sin tamaño: el habitual del laboratorio",
  (await llamar("cryovault_guardar_muestras", { caja: "Otra", congelador: ID_CONGELADOR, crear_caja: true, muestras: [{ codigo: "X-1" }] })).datos.tamano_caja, "9 filas × 9 columnas");

const cajasAntes = cajasCreadas.length;
const guardadasAntes = muestrasGuardadas.length;
const rechazosCryo = {
  "caja que no existe": { caja: "Nada", muestras: [{ codigo: "N-1" }] },
  "caja demasiado grande": { caja: "Gigante", muestras: [{ codigo: "N-1" }] },
  "caja sacada del congelador": { caja: "Prestada", muestras: [{ codigo: "N-1" }] },
  "fecha del año cero": { caja: "Sueros 2026", muestras: [{ codigo: "N-1", fecha_recogida: "0000-01-01" }] },
  "caja archivada": { caja: "Antigua", muestras: [{ codigo: "N-1" }] },
  "caja nueva sin congelador": { caja: "Nueva", crear_caja: true, muestras: [{ codigo: "N-1" }] },
  "caja nueva con nombre ya usado": { caja: "Sueros 2026", congelador: "Ultra -80 A", crear_caja: true, muestras: [{ codigo: "N-1" }] },
  "caja nueva con nombre en la papelera": { caja: "En papelera", congelador: "Ultra -80 A", crear_caja: true, muestras: [{ codigo: "N-1" }] },
  "tamaño en una caja existente": { caja: "Sueros 2026", filas: 5, muestras: [{ codigo: "N-1" }] },
  "más filas de las que se pueden nombrar": { caja: "Nueva", congelador: "Ultra -80 A", crear_caja: true, filas: 27, muestras: [{ codigo: "N-1" }] },
  "no caben": { caja: "Sueros 2026", muestras: [1, 2, 3, 4, 5, 6].map((n) => ({ codigo: `N-${n}` })) },
  "celda ocupada": { caja: "Sueros 2026", muestras: [{ codigo: "N-1", posicion: "A1" }] },
  "celda fuera de la caja": { caja: "Sueros 2026", muestras: [{ codigo: "N-1", posicion: "C1" }] },
  "código repetido en la lista": { caja: "Sueros 2026", muestras: [{ codigo: "N-1" }, { codigo: "n-1" }] },
  "código en blanco": { caja: "Sueros 2026", muestras: [{ codigo: "  " }] },
  "muestra sin código": { caja: "Sueros 2026", muestras: [{ paciente: "PAC-1" }] },
  "tipo que el laboratorio no usa": { caja: "Sueros 2026", muestras: [{ codigo: "N-1", tipo: "plasma" }] },
  "fecha imposible": { caja: "Sueros 2026", muestras: [{ codigo: "N-1", fecha_congelacion: "2026-02-30" }] },
  "fecha con otro formato": { caja: "Sueros 2026", muestras: [{ codigo: "N-1", fecha_recogida: "01/12/2026" }] },
  "volumen negativo": { caja: "Sueros 2026", muestras: [{ codigo: "N-1", volumen: -1 }] },
  "volumen que no es número": { caja: "Sueros 2026", muestras: [{ codigo: "N-1", volumen: "0,5" }] },
  "campo desconocido": { caja: "Sueros 2026", muestras: [{ codigo: "N-1", estado: "discarded" }] },
  "lista vacía": { caja: "Sueros 2026", muestras: [] },
  "orden desconocido": { caja: "Sueros 2026", muestras: [{ codigo: "N-1" }], orden: "al_azar" },
};
for (const [caso, argumentos] of Object.entries(rechazosCryo)) {
  comprobar(`alta rechazada: ${caso}`, (await llamar("cryovault_guardar_muestras", { ...argumentos, confirmar: true })).esError, true);
}
comprobar("ningún rechazo llega a crear cajas ni muestras", [cajasCreadas.length, muestrasGuardadas.length], [cajasAntes, guardadasAntes]);

falloAlGuardarMuestras = new Error("fallo interno con detalles");
const aMedias = await llamar("cryovault_guardar_muestras", { caja: "Tejidos", congelador: "Ultra -80 A", crear_caja: true, muestras: [{ codigo: "T-1" }], confirmar: true });
comprobar("caja creada pero muestras fallidas: lo dice, explica cómo seguir y no enseña el detalle interno",
  [aMedias.esError, aMedias.texto.includes("se ha creado"), aMedias.texto.includes("sin «crear_caja»"), aMedias.texto.includes("detalles")], [true, true, true, false]);
falloAlGuardarMuestras = null;
comprobar("el alta se anuncia como escritura y las consultas no",
  [anotaciones.cryovault_guardar_muestras, anotaciones.cryovault_ver_caja, anotaciones.cryovault_buscar_muestras], [false, true, true]);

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
