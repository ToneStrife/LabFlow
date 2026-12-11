import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { Arrival, ReceivedLine } from "@/lib/antibody-arrivals";

/** Hasta cuándo se mira hacia atrás: lo recibido hace más ya no se sugiere. */
const LOOKBACK_DAYS = 365;
const MAX_LINES = 1000;
const ID_CHUNK = 100;
const IGNORED_KEY = "labflow.antibodyArrivals.ignored";

interface ReceivedRow {
  id: string;
  quantity_received: number;
  request_item_id: string;
  slip_id: { request_id: string; received_at: string };
  request_item: { product_name: string; catalog_number: string | null; brand: string | null; format: string | null } | null;
}

interface RequestRow {
  id: string;
  lab_id: string | null;
  sede_id: string | null;
}

const fetchRequests = async (ids: string[]): Promise<Map<string, RequestRow>> => {
  const out = new Map<string, RequestRow>();
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error } = await supabase
      .from("requests")
      .select("id, lab_id, sede_id")
      .in("id", ids.slice(i, i + ID_CHUNK));
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as RequestRow[]) out.set(r.id, r);
  }
  return out;
};

/** Líneas recibidas en albaranes durante el último año. */
export const useReceivedLines = (enabled: boolean) =>
  useQuery<ReceivedLine[], Error>({
    queryKey: ["ab_received_lines"],
    enabled,
    queryFn: async () => {
      const since = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000).toISOString();
      const { data, error } = await supabase
        .from("received_items")
        .select(
          "id, quantity_received, request_item_id, slip_id!inner(request_id, received_at), request_item:request_items(product_name, catalog_number, brand, format)",
        )
        .gt("quantity_received", 0)
        .gte("slip_id.received_at", since)
        .limit(MAX_LINES);
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as unknown as ReceivedRow[];
      const requests = await fetchRequests([...new Set(rows.map((r) => r.slip_id.request_id))]);
      return rows
        .filter((r) => r.request_item !== null)
        .map((r) => {
          const req = requests.get(r.slip_id.request_id);
          return {
            id: r.id,
            quantity: r.quantity_received,
            request_item_id: r.request_item_id,
            request_id: r.slip_id.request_id,
            received_at: r.slip_id.received_at,
            product_name: r.request_item!.product_name,
            catalog_number: r.request_item!.catalog_number,
            brand: r.request_item!.brand,
            format: r.request_item!.format,
            lab_id: req?.lab_id ?? null,
            sede_id: req?.sede_id ?? null,
          };
        });
    },
  });

const readIgnored = (): string[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(IGNORED_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/** Sugerencias descartadas. Se guardan en este navegador, no en la base de datos. */
export const useIgnoredArrivals = () => {
  const [ignored, setIgnored] = React.useState<string[]>(readIgnored);
  const persist = (next: string[]) => {
    setIgnored(next);
    try {
      localStorage.setItem(IGNORED_KEY, JSON.stringify(next));
    } catch {
      // Sin almacenamiento (modo privado): el descarte vale solo hasta recargar.
    }
  };
  return {
    ignored: React.useMemo(() => new Set(ignored), [ignored]),
    ignore: (id: string) => persist([...new Set([...ignored, id])]),
    restoreAll: () => persist([]),
  };
};

/**
 * Crea un vial por unidad recibida, enlazado a la línea del albarán. Quedan sin
 * lote ni caducidad: se completan después en la ventana de viales.
 */
export const useRegisterArrivalVials = () => {
  const qc = useQueryClient();
  return useMutation<void, Error, { arrival: Arrival; sedeId: string | null; boxId?: string | null }>({
    mutationFn: async ({ arrival, sedeId, boxId }) => {
      const { line, product } = arrival;
      if (!product) throw new Error("Primero hay que dar de alta el anticuerpo.");
      const vial = {
        product_id: product.id,
        sede_id: line.sede_id ?? sedeId,
        received_at: line.received_at.slice(0, 10),
        // Con cajas, el vial entra en la caja habitual del anticuerpo
        ...(boxId ? { box_id: boxId } : { location: product.box }),
        status: "sealed",
        request_id: line.request_id,
        request_item_id: line.request_item_id,
        received_item_id: line.id,
      };
      const { error } = await supabase.from("ab_vials").insert(Array.from({ length: line.quantity }, () => vial));
      if (error) throw new Error(error.message);
    },
    onSuccess: (_r, { arrival }) => {
      const n = arrival.line.quantity;
      toast.success(n === 1 ? "Vial registrado." : `${n} viales registrados.`, {
        description: "Completa el lote y la caducidad.",
      });
    },
    onError: (e) => toast.error("No se pudieron registrar los viales.", { description: e.message }),
    // Se espera a la recarga: mientras tanto el botón sigue bloqueado y un
    // segundo toque no puede registrar los viales dos veces.
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["ab_vials"] }),
        qc.invalidateQueries({ queryKey: ["ab_products"] }),
      ]),
  });
};
