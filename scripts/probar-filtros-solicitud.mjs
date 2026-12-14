// Comprueba src/lib/filtros-solicitud.ts (filtros de «Documentos» y «Registro»).
// Uso (Node 22.6+):  node --experimental-strip-types scripts/probar-filtros-solicitud.mjs
import {
  FILTROS_VACIOS,
  agruparLlegadas,
  contarFiltrosActivos,
  crearFiltro,
  datosFiltroDe,
  opcionesDe,
} from "../src/lib/filtros-solicitud.ts";

let fallos = 0;
const comprobar = (titulo, obtenido, esperado) => {
  const ok = JSON.stringify(obtenido) === JSON.stringify(esperado);
  if (!ok) fallos++;
  console.log(`${ok ? "OK   " : "FALLO"} ${titulo}${ok ? "" : `: ${JSON.stringify(obtenido)} (esperado ${JSON.stringify(esperado)})`}`);
};

// Fechas construidas en hora local, igual que las interpreta el filtro.
const local = (y, m, d, h = 12) => new Date(y, m - 1, d, h).toISOString();

const solicitud = {
  vendor_id: "prov-1",
  requester_id: "user-1",
  project_codes: ["proy-A", "proy-B"],
  shipping_address_id: "dir-1",
  created_at: local(2026, 3, 10),
};
const llegadas = agruparLlegadas([
  { request_id: "sol-1", received_at: local(2026, 3, 20) },
  { request_id: "sol-1", received_at: local(2026, 4, 2) },
  { request_id: "sol-2", received_at: local(2026, 5, 1) },
]);
const datos = datosFiltroDe(
  solicitud,
  { proveedor: "Fisher", solicitante: "Ana Pérez" },
  llegadas.get("sol-1")
);
const fechaPropia = local(2026, 3, 15);
const pasa = (cambios) => crearFiltro({ ...FILTROS_VACIOS, ...cambios })(datos, fechaPropia);

comprobar("agrupa las llegadas por solicitud", llegadas.get("sol-1").length, 2);
comprobar("sin filtros pasa todo", pasa({}), true);
comprobar("proveedor que coincide", pasa({ proveedorId: "prov-1" }), true);
comprobar("proveedor distinto", pasa({ proveedorId: "prov-2" }), false);
comprobar("solicitante distinto", pasa({ solicitanteId: "user-2" }), false);
comprobar("segundo proyecto de la solicitud", pasa({ proyectoId: "proy-B" }), true);
comprobar("proyecto ajeno", pasa({ proyectoId: "proy-C" }), false);
comprobar("dirección que coincide", pasa({ direccionId: "dir-1" }), true);
comprobar("dirección distinta", pasa({ direccionId: "dir-2" }), false);

comprobar("fecha propia dentro del rango", pasa({ desde: "2026-03-15", hasta: "2026-03-15" }), true);
comprobar("fecha propia fuera del rango", pasa({ desde: "2026-03-16" }), false);
comprobar("el «hasta» incluye el día entero", crearFiltro({ ...FILTROS_VACIOS, hasta: "2026-03-15" })(datos, local(2026, 3, 15, 23)), true);
comprobar("fecha de pedido dentro", pasa({ campoFecha: "pedido", desde: "2026-03-01", hasta: "2026-03-12" }), true);
comprobar("fecha de pedido fuera", pasa({ campoFecha: "pedido", desde: "2026-03-11" }), false);
comprobar("llegada: vale la segunda entrega", pasa({ campoFecha: "llegada", desde: "2026-04-01", hasta: "2026-04-30" }), true);
comprobar("llegada: ninguna entrega en el rango", pasa({ campoFecha: "llegada", desde: "2026-03-21", hasta: "2026-03-31" }), false);
comprobar("campo de fecha sin rango no filtra", pasa({ campoFecha: "llegada" }), true);

const sinLlegar = datosFiltroDe(solicitud, { proveedor: "Fisher", solicitante: "Ana Pérez" }, undefined);
comprobar("lo que no ha llegado queda fuera del rango de llegada", crearFiltro({ ...FILTROS_VACIOS, campoFecha: "llegada", hasta: "2030-01-01" })(sinLlegar, fechaPropia), false);
comprobar("solicitud borrada: sin proyecto ni dirección", crearFiltro({ ...FILTROS_VACIOS, proyectoId: "proy-A" })(datosFiltroDe(undefined, { proveedor: "", solicitante: "" }, undefined), fechaPropia), false);
comprobar("fecha mal escrita no rompe el filtro", pasa({ desde: "no-es-fecha" }), true);

comprobar("cuenta: nada activo", contarFiltrosActivos(FILTROS_VACIOS), 0);
comprobar("cuenta: el rango es un solo filtro", contarFiltrosActivos({ ...FILTROS_VACIOS, desde: "2026-01-01", hasta: "2026-02-01", proyectoId: "proy-A" }), 2);
comprobar("cuenta: cambiar el campo de fecha no cuenta", contarFiltrosActivos({ ...FILTROS_VACIOS, campoFecha: "pedido" }), 0);

const opciones = opcionesDe(
  [datos, { ...datos, vendorId: "prov-0", vendorName: "Abcam", projectIds: ["proy-borrado"] }],
  (id) => ({ "proy-A": "Zeta", "proy-B": "Alfa" })[id],
  (id) => (id === "dir-1" ? "Laboratorio 3" : undefined)
);
comprobar("opciones: proveedores ordenados", opciones.proveedores.map((o) => o.nombre), ["Abcam", "Fisher"]);
comprobar("opciones: proyectos ordenados y sin los borrados", opciones.proyectos.map((o) => o.nombre), ["Alfa", "Zeta"]);
comprobar("opciones: direcciones sin repetir", opciones.direcciones, [{ id: "dir-1", nombre: "Laboratorio 3" }]);
comprobar("opciones: solicitantes sin repetir", opciones.solicitantes.length, 1);

console.log(fallos ? `\n${fallos} comprobaciones han fallado` : "\nTodo correcto");
process.exit(fallos ? 1 : 0);
