/**
 * Filtros avanzados que comparten «Documentos» y «Registro». Tanto un documento
 * como un evento cuelgan de una solicitud, así que se filtran por los datos de
 * esa solicitud: proveedor, solicitante, proyecto, dirección de entrega y fechas.
 *
 * Sin dependencias, para poder probarlo con scripts/probar-filtros-solicitud.mjs.
 */

/** Datos de la solicitud por los que se puede filtrar un documento o un evento. */
export interface DatosFiltro {
  vendorId: string;
  vendorName: string;
  requesterId: string;
  requesterName: string;
  /** project_codes de la solicitud: guarda los UUID de los proyectos */
  projectIds: string[];
  shippingAddressId: string | null;
  /** Cuándo se abrió la solicitud. null si la solicitud ya no existe */
  fechaPedido: string | null;
  /** Una fecha por cada albarán recibido de la solicitud */
  fechasLlegada: string[];
}

/** A qué fecha se aplica el rango «desde / hasta». */
export type CampoFecha = "propia" | "pedido" | "llegada";

export interface FiltrosAvanzados {
  proveedorId: string;
  solicitanteId: string;
  proyectoId: string;
  direccionId: string;
  campoFecha: CampoFecha;
  /** yyyy-mm-dd, como lo da un <input type="date">. Vacío = sin límite */
  desde: string;
  hasta: string;
}

export const TODOS = "todos";

export const FILTROS_VACIOS: FiltrosAvanzados = {
  proveedorId: TODOS,
  solicitanteId: TODOS,
  proyectoId: TODOS,
  direccionId: TODOS,
  campoFecha: "propia",
  desde: "",
  hasta: "",
};

interface SolicitudFiltrable {
  vendor_id: string;
  requester_id: string;
  project_codes: string[] | null;
  shipping_address_id: string | null;
  created_at: string;
}

export const DATOS_FILTRO_VACIOS: DatosFiltro = {
  vendorId: "",
  vendorName: "Sin proveedor",
  requesterId: "",
  requesterName: "",
  projectIds: [],
  shippingAddressId: null,
  fechaPedido: null,
  fechasLlegada: [],
};

export function datosFiltroDe(
  solicitud: SolicitudFiltrable | undefined,
  nombres: { proveedor: string; solicitante: string },
  fechasLlegada: string[] | undefined
): DatosFiltro {
  if (!solicitud) return DATOS_FILTRO_VACIOS;
  return {
    vendorId: solicitud.vendor_id,
    vendorName: nombres.proveedor,
    requesterId: solicitud.requester_id,
    requesterName: nombres.solicitante,
    projectIds: solicitud.project_codes ?? [],
    shippingAddressId: solicitud.shipping_address_id,
    fechaPedido: solicitud.created_at,
    fechasLlegada: fechasLlegada ?? [],
  };
}

/** Fechas de llegada (albaranes) agrupadas por solicitud. */
export function agruparLlegadas(
  albaranes: { request_id: string; received_at: string }[] | undefined
): Map<string, string[]> {
  const porSolicitud = new Map<string, string[]>();
  for (const albaran of albaranes ?? []) {
    porSolicitud.set(albaran.request_id, [
      ...(porSolicitud.get(albaran.request_id) ?? []),
      albaran.received_at,
    ]);
  }
  return porSolicitud;
}

/** El rango de fechas cuenta como un solo filtro, tenga uno o los dos extremos. */
export function contarFiltrosActivos(filtros: FiltrosAvanzados): number {
  return (
    (filtros.proveedorId !== TODOS ? 1 : 0) +
    (filtros.solicitanteId !== TODOS ? 1 : 0) +
    (filtros.proyectoId !== TODOS ? 1 : 0) +
    (filtros.direccionId !== TODOS ? 1 : 0) +
    (filtros.desde || filtros.hasta ? 1 : 0)
  );
}

/** Rango en hora local; el «hasta» incluye el día entero. */
function limitesDelRango(desde: string, hasta: string): { desdeMs: number; hastaMs: number } {
  const desdeMs = desde ? new Date(`${desde}T00:00:00`).getTime() : Number.NaN;
  const hastaMs = hasta ? new Date(`${hasta}T23:59:59.999`).getTime() : Number.NaN;
  return {
    desdeMs: Number.isNaN(desdeMs) ? -Infinity : desdeMs,
    hastaMs: Number.isNaN(hastaMs) ? Infinity : hastaMs,
  };
}

function fechasAComparar(
  datos: DatosFiltro,
  fechaPropia: string,
  campo: CampoFecha
): string[] {
  if (campo === "pedido") return datos.fechaPedido ? [datos.fechaPedido] : [];
  if (campo === "llegada") return datos.fechasLlegada;
  return [fechaPropia];
}

/**
 * Devuelve el predicado ya preparado, para no recalcular el rango en cada fila.
 * Con «llegada» basta con que una de las entregas de la solicitud caiga dentro;
 * lo que aún no ha llegado queda fuera en cuanto hay un rango puesto.
 */
export function crearFiltro(
  filtros: FiltrosAvanzados
): (datos: DatosFiltro, fechaPropia: string) => boolean {
  const hayRango = Boolean(filtros.desde || filtros.hasta);
  const { desdeMs, hastaMs } = limitesDelRango(filtros.desde, filtros.hasta);

  return (datos, fechaPropia) => {
    if (filtros.proveedorId !== TODOS && datos.vendorId !== filtros.proveedorId) return false;
    if (filtros.solicitanteId !== TODOS && datos.requesterId !== filtros.solicitanteId) return false;
    if (filtros.proyectoId !== TODOS && !datos.projectIds.includes(filtros.proyectoId)) return false;
    if (filtros.direccionId !== TODOS && datos.shippingAddressId !== filtros.direccionId) return false;
    if (!hayRango) return true;

    return fechasAComparar(datos, fechaPropia, filtros.campoFecha).some((fecha) => {
      const momento = new Date(fecha).getTime();
      return momento >= desdeMs && momento <= hastaMs;
    });
  };
}

export interface OpcionFiltro {
  id: string;
  nombre: string;
}

export interface OpcionesFiltro {
  proveedores: OpcionFiltro[];
  solicitantes: OpcionFiltro[];
  proyectos: OpcionFiltro[];
  direcciones: OpcionFiltro[];
}

/**
 * Solo se ofrece lo que de verdad aparece en la lista. Los proyectos y las
 * direcciones que ya no existen en el catálogo se dejan fuera: no tendrían nombre.
 */
export function opcionesDe(
  datos: DatosFiltro[],
  nombreProyecto: (id: string) => string | undefined,
  nombreDireccion: (id: string) => string | undefined
): OpcionesFiltro {
  const proveedores = new Map<string, string>();
  const solicitantes = new Map<string, string>();
  const proyectos = new Map<string, string>();
  const direcciones = new Map<string, string>();

  for (const d of datos) {
    if (d.vendorId) proveedores.set(d.vendorId, d.vendorName);
    if (d.requesterId) solicitantes.set(d.requesterId, d.requesterName);
    for (const id of d.projectIds) {
      const nombre = proyectos.has(id) ? undefined : nombreProyecto(id);
      if (nombre) proyectos.set(id, nombre);
    }
    if (d.shippingAddressId && !direcciones.has(d.shippingAddressId)) {
      const nombre = nombreDireccion(d.shippingAddressId);
      if (nombre) direcciones.set(d.shippingAddressId, nombre);
    }
  }

  const ordenar = (m: Map<string, string>): OpcionFiltro[] =>
    [...m]
      .map(([id, nombre]) => ({ id, nombre }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

  return {
    proveedores: ordenar(proveedores),
    solicitantes: ordenar(solicitantes),
    proyectos: ordenar(proyectos),
    direcciones: ordenar(direcciones),
  };
}
