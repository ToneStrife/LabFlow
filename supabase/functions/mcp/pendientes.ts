/**
 * Cálculo de «por recibir» y «recibido sin factura».
 *
 * Es la misma regla que usa el panel de la web
 * (src/hooks/use-pending-items.ts y use-pending-invoices.ts). Si cambia allí,
 * hay que cambiarla aquí. Sin dependencias: se prueba con Node
 * (scripts/probar-mcp.mjs).
 */

export interface ArticuloSolicitud {
  id: string;
  product_name: string;
  catalog_number: string | null;
  brand: string | null;
  quantity: number;
  unit_price: number | null;
}

export interface SolicitudConArticulos {
  id: string;
  request_number: string | null;
  status: string;
  vendor_id: string | null;
  items: ArticuloSolicitud[] | null;
}

export interface CantidadPorArticulo {
  request_item_id: string;
  cantidad: number;
}

export interface ArticuloPendiente {
  solicitud_id: string;
  numero_solicitud: string;
  proveedor: string;
  articulo_id: string;
  producto: string;
  catalogo: string | null;
  marca: string | null;
  pedido: number;
  recibido: number;
  facturado: number;
  pendiente: number;
}

const ESTADOS_CON_RECEPCION = new Set(["Ordered", "Received"]);

/** Suma las cantidades de cada artículo (varios albaranes o facturas por artículo). */
export const sumarPorArticulo = (filas: readonly CantidadPorArticulo[]): Map<string, number> => {
  const totales = new Map<string, number>();
  for (const fila of filas) {
    totales.set(fila.request_item_id, (totales.get(fila.request_item_id) ?? 0) + fila.cantidad);
  }
  return totales;
};

export const numeroDe = (solicitud: Pick<SolicitudConArticulos, "id" | "request_number">): string =>
  solicitud.request_number || solicitud.id.substring(0, 8);

const filaPendiente = (
  solicitud: SolicitudConArticulos,
  articulo: ArticuloSolicitud,
  proveedor: string,
  recibido: number,
  facturado: number,
  pendiente: number,
): ArticuloPendiente => ({
  solicitud_id: solicitud.id,
  numero_solicitud: numeroDe(solicitud),
  proveedor,
  articulo_id: articulo.id,
  producto: articulo.product_name,
  catalogo: articulo.catalog_number,
  marca: articulo.brand,
  pedido: articulo.quantity,
  recibido,
  facturado,
  pendiente,
});

/** Artículos de solicitudes en «Pedido» de los que falta por llegar alguna unidad. */
export const calcularPorRecibir = (
  solicitudes: readonly SolicitudConArticulos[],
  recibidos: readonly CantidadPorArticulo[],
  nombreProveedor: (vendorId: string | null) => string,
): ArticuloPendiente[] => {
  const recibidoPorArticulo = sumarPorArticulo(recibidos);
  return solicitudes
    .filter((solicitud) => solicitud.status === "Ordered")
    .flatMap((solicitud) =>
      (solicitud.items ?? []).flatMap((articulo) => {
        const recibido = recibidoPorArticulo.get(articulo.id) ?? 0;
        const pendiente = articulo.quantity - recibido;
        return pendiente > 0
          ? [filaPendiente(solicitud, articulo, nombreProveedor(solicitud.vendor_id), recibido, 0, pendiente)]
          : [];
      })
    );
};

/** Artículos ya en el laboratorio (pedidos o recibidos) con unidades sin facturar. */
export const calcularSinFactura = (
  solicitudes: readonly SolicitudConArticulos[],
  recibidos: readonly CantidadPorArticulo[],
  facturados: readonly CantidadPorArticulo[],
  nombreProveedor: (vendorId: string | null) => string,
): ArticuloPendiente[] => {
  const recibidoPorArticulo = sumarPorArticulo(recibidos);
  const facturadoPorArticulo = sumarPorArticulo(facturados);
  return solicitudes
    .filter((solicitud) => ESTADOS_CON_RECEPCION.has(solicitud.status))
    .flatMap((solicitud) =>
      (solicitud.items ?? []).flatMap((articulo) => {
        const recibido = recibidoPorArticulo.get(articulo.id) ?? 0;
        const facturado = facturadoPorArticulo.get(articulo.id) ?? 0;
        const pendiente = recibido - facturado;
        return pendiente > 0
          ? [filaPendiente(solicitud, articulo, nombreProveedor(solicitud.vendor_id), recibido, facturado, pendiente)]
          : [];
      })
    );
};

/** Importe de una solicitud; null si a algún artículo le falta el precio. */
export const importeDe = (articulos: readonly ArticuloSolicitud[] | null): number | null => {
  if (!articulos?.length) return null;
  if (articulos.some((articulo) => articulo.unit_price === null || articulo.unit_price === undefined)) return null;
  const total = articulos.reduce((suma, articulo) => suma + articulo.quantity * (articulo.unit_price ?? 0), 0);
  return Math.round(total * 100) / 100;
};
