import { useQuery } from "@tanstack/react-query";
import React from "react";
import { supabase } from "@/lib/supabase";
import { Invoice, PackingSlip } from "@/data/types";
import { useRequests } from "@/hooks/use-requests";
import { useVendors } from "@/hooks/use-vendors";
import { useAllProfiles, getFullName } from "@/hooks/use-profiles";
import { useShippingAddresses } from "@/hooks/use-addresses";
import { useSedeActiva } from "@/components/SedeContextProvider";
import { filterRequestsBySede } from "@/lib/sedes";
import { getFileNameFromPath } from "@/utils/email-attachments";
import { agruparLlegadas, datosFiltroDe, type DatosFiltro } from "@/lib/filtros-solicitud";

export type TipoDocumento = "cotizacion" | "orden" | "albaran" | "factura";

export interface Documento {
  id: string;
  tipo: TipoDocumento;
  /** Ruta en el almacenamiento, la que necesita generateSignedUrl */
  ruta: string;
  /** Número de albarán, de factura o de PO. Vacío si el documento no lo tiene */
  referencia: string | null;
  requestId: string;
  requestNumber: string;
  vendorName: string;
  /** Quién abrió la solicitud a la que pertenece el documento */
  requesterName: string;
  fecha: string;
  nombreArchivo: string;
  /**
   * Productos / catálogos / marcas de la solicitud, para buscar por objeto
   * (p. ej. "pipeta" o un número de catálogo).
   */
  textoObjetos: string;
  /** Datos de la solicitud para los filtros avanzados (proyecto, dirección, fechas…) */
  filtro: DatosFiltro;
}

export const ETIQUETA_TIPO: Record<TipoDocumento, string> = {
  cotizacion: "Presupuesto",
  orden: "Orden de compra",
  albaran: "Albarán",
  factura: "Factura",
};

/** Todos los albaranes, de todas las solicitudes. Los hooks que había eran por solicitud. */
export const useTodosLosAlbaranes = () =>
  useQuery<PackingSlip[], Error>({
    queryKey: ["packingSlips", "todos"],
    // Al recibir material solo se invalida la lista de esa solicitud; aquí se
    // vuelve a pedir cada vez que se abre «Documentos» o «Registro».
    refetchOnMount: "always",
    queryFn: async () => {
      const { data, error } = await supabase
        .from("packing_slips")
        .select("*")
        .order("received_at", { ascending: false });
      if (error) throw new Error(error.message);
      return data || [];
    },
  });

/** Todas las facturas. Tolera que la tabla no exista, igual que useInvoices. */
const useTodasLasFacturas = () =>
  useQuery<Invoice[], Error>({
    queryKey: ["invoices", "todas"],
    queryFn: async () => {
      const { data, error, status } = await supabase
        .from("invoices")
        .select("*")
        .order("invoiced_at", { ascending: false });
      if (error && status === 404) return [];
      if (error) throw new Error(error.message);
      return data || [];
    },
  });

/**
 * Reúne en una sola lista los documentos que hoy viven repartidos en tres
 * tablas: presupuestos y órdenes de compra cuelgan de la solicitud, los
 * albaranes de packing_slips y las facturas de invoices.
 * Respeta la sede activa del selector global.
 */
export const useDocumentos = () => {
  const { sedeActiva } = useSedeActiva();
  const { data: solicitudes, isLoading: cargandoSolicitudes, error } = useRequests();
  const { data: shippingAddresses, isLoading: cargandoDirecciones } = useShippingAddresses();
  const { data: proveedores, isLoading: cargandoProveedores } = useVendors();
  const { data: perfiles } = useAllProfiles();
  const { data: albaranes, isLoading: cargandoAlbaranes } = useTodosLosAlbaranes();
  const { data: facturas, isLoading: cargandoFacturas } = useTodasLasFacturas();

  const documentos = React.useMemo<Documento[]>(() => {
    if (!solicitudes) return [];

    const solicitudesDeSede = filterRequestsBySede(
      solicitudes,
      shippingAddresses,
      sedeActiva
    );
    const idsSede = new Set(solicitudesDeSede.map((s) => s.id));

    const porId = new Map(solicitudes.map((s) => [s.id, s]));
    const llegadas = agruparLlegadas(albaranes);
    const proveedorPorId = new Map((proveedores ?? []).map((p) => [p.id, p.name]));
    const perfilPorId = new Map((perfiles ?? []).map((p) => [p.id, p]));

    /** Lo que un documento hereda de su solicitud, exista esta todavía o no */
    const comunesDe = (requestId: string) => {
      const s = porId.get(requestId);
      const filtro = datosFiltroDe(
        s,
        {
          proveedor: proveedorPorId.get(s?.vendor_id ?? "") ?? "Sin proveedor",
          solicitante: getFullName(perfilPorId.get(s?.requester_id ?? "")),
        },
        llegadas.get(requestId)
      );
      return {
        requestId,
        requestNumber: s?.request_number || requestId.substring(0, 8),
        vendorName: filtro.vendorName,
        requesterName: filtro.requesterName,
        textoObjetos: (s?.items ?? [])
          .flatMap((item) => [item.product_name, item.catalog_number, item.brand])
          .filter(Boolean)
          .join(" "),
        filtro,
      };
    };

    const lista: Documento[] = [];

    for (const s of solicitudesDeSede) {
      const comunes = { ...comunesDe(s.id), fecha: s.created_at };
      if (s.quote_url) {
        lista.push({
          id: `cot-${s.id}`,
          tipo: "cotizacion",
          ruta: s.quote_url,
          referencia: null,
          nombreArchivo: getFileNameFromPath(s.quote_url),
          ...comunes,
        });
      }
      if (s.po_url) {
        lista.push({
          id: `po-${s.id}`,
          tipo: "orden",
          ruta: s.po_url,
          referencia: s.po_number,
          nombreArchivo: getFileNameFromPath(s.po_url),
          ...comunes,
        });
      }
    }

    for (const a of albaranes || []) {
      if (!a.slip_url) continue;
      if (!idsSede.has(a.request_id)) continue;
      lista.push({
        id: `alb-${a.id}`,
        tipo: "albaran",
        ruta: a.slip_url,
        referencia: a.slip_number,
        fecha: a.received_at,
        nombreArchivo: getFileNameFromPath(a.slip_url),
        ...comunesDe(a.request_id),
      });
    }

    for (const f of facturas || []) {
      if (!f.invoice_url) continue;
      if (!idsSede.has(f.request_id)) continue;
      lista.push({
        id: `fac-${f.id}`,
        tipo: "factura",
        ruta: f.invoice_url,
        referencia: f.invoice_number,
        fecha: f.invoiced_at,
        nombreArchivo: getFileNameFromPath(f.invoice_url),
        ...comunesDe(f.request_id),
      });
    }

    // Un mismo fichero puede estar referenciado dos veces (por ejemplo el
    // albarán antiguo guardado en la solicitud y el de packing_slips)
    const vistos = new Set<string>();
    return lista
      .filter((d) => (vistos.has(d.ruta) ? false : (vistos.add(d.ruta), true)))
      .sort((a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime());
  }, [solicitudes, shippingAddresses, sedeActiva, proveedores, perfiles, albaranes, facturas]);

  return {
    documentos,
    isLoading:
      cargandoSolicitudes ||
      cargandoDirecciones ||
      cargandoProveedores ||
      cargandoAlbaranes ||
      cargandoFacturas,
    error,
  };
};
