import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { importKey, type ImportRow } from "@/lib/antibody-import";
import type {
  AbLastPrice,
  AbMarkerAlias,
  AbProduct,
  AbVial,
  DetectorFluorochrome,
  Fluorochrome,
} from "@/lib/antibodies";

/** Citómetro por defecto hasta que haya selector (fase 4). */
export const DEFAULT_CYTOMETER_ID = "nl3l";

const fail = (e: { message: string } | null): never => {
  throw new Error(e?.message ?? "Error desconocido");
};

export const useAbProducts = () =>
  useQuery<AbProduct[], Error>({
    queryKey: ["ab_products"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("ab_products")
        .select("*, fluorochromes(name)")
        .order("marker");
      if (error) fail(error);
      return (data ?? []) as AbProduct[];
    },
  });

export const useAbVials = () =>
  useQuery<AbVial[], Error>({
    queryKey: ["ab_vials"],
    queryFn: async () => {
      const { data, error } = await supabase.from("ab_vials").select("*").order("expires_at", { nullsFirst: false });
      if (error) fail(error);
      return (data ?? []) as AbVial[];
    },
  });

/** Último precio por producto según los pedidos de LabFlow (coincidencia por catálogo). */
export const useAbLastPrices = () =>
  useQuery<Map<string, AbLastPrice>, Error>({
    queryKey: ["ab_last_prices"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("ab_last_prices");
      if (error) fail(error);
      return new Map(((data ?? []) as AbLastPrice[]).map((p) => [p.product_id, p]));
    },
  });

export const useFluorochromes = () =>
  useQuery<Fluorochrome[], Error>({
    queryKey: ["fluorochromes"],
    queryFn: async () => {
      const { data, error } = await supabase.from("fluorochromes").select("id, name, verified").order("name");
      if (error) fail(error);
      return (data ?? []) as Fluorochrome[];
    },
  });

export const useAbMarkerAliases = () =>
  useQuery<AbMarkerAlias[], Error>({
    queryKey: ["ab_marker_aliases"],
    queryFn: async () => {
      const { data, error } = await supabase.from("ab_marker_aliases").select("alias_norm, alias, marker");
      if (error) fail(error);
      return (data ?? []) as AbMarkerAlias[];
    },
  });

export const useDetectorFluorochromes = (cytometerId = DEFAULT_CYTOMETER_ID) =>
  useQuery<DetectorFluorochrome[], Error>({
    queryKey: ["detector_fluorochromes", cytometerId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("detector_fluorochromes")
        .select("detector, fluorochrome_id, verified, show_in_sheet")
        .eq("cytometer_id", cytometerId);
      if (error) fail(error);
      return (data ?? []) as DetectorFluorochrome[];
    },
  });

export type AbProductInput = Omit<AbProduct, "id" | "created_at" | "updated_at" | "fluorochromes" | "seeded">;
export type AbVialInput = Omit<AbVial, "id" | "created_at" | "opened_at" | "request_id" | "request_item_id"> & {
  opened_at?: string | null;
};

/** Crea el fluorocromo si no existe (resuelve alias) y devuelve su id. */
export const resolveOrCreateFluorochrome = async (name: string): Promise<string> => {
  const { data: found, error } = await supabase.rpc("ab_fluorochrome_id", { p: name });
  if (error) fail(error);
  if (found) return found as string;
  const { data, error: insErr } = await supabase
    .from("fluorochromes")
    .insert({ name: name.trim(), verified: false })
    .select("id")
    .single();
  if (insErr) fail(insErr);
  return (data as { id: string }).id;
};

/** Id del fluorocromo con ese nombre o alias, o null si no está en el catálogo. */
export const findFluorochromeId = async (name: string): Promise<string | null> => {
  const { data, error } = await supabase.rpc("ab_fluorochrome_id", { p: name });
  if (error) fail(error);
  return (data as string | null) ?? null;
};

export interface AddFluorochromeInput {
  name: string;
  /** Detector de pico en el citómetro; null si aún no se sabe. */
  detector: string | null;
  cytometerId?: string;
}

/**
 * Alta de un fluorocromo desde el editor de paneles (uno pedido que aún no está
 * en el inventario). Queda sin verificar y sin firma espectral; si ya existía
 * (por nombre o alias) se reutiliza y no se le cambia el detector.
 */
export const useAddFluorochrome = () => {
  const qc = useQueryClient();
  return useMutation<string, Error, AddFluorochromeInput>({
    mutationFn: async ({ name, detector, cytometerId = DEFAULT_CYTOMETER_ID }) => {
      const id = await resolveOrCreateFluorochrome(name);
      if (detector) {
        const { error } = await supabase
          .from("detector_fluorochromes")
          .upsert(
            { cytometer_id: cytometerId, fluorochrome_id: id, detector, verified: false, show_in_sheet: true },
            { onConflict: "cytometer_id,fluorochrome_id", ignoreDuplicates: true },
          );
        if (error) fail(error);
      }
      // Se espera a la recarga para que el panel ya conozca el nombre y el detector.
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["fluorochromes"] }),
        qc.invalidateQueries({ queryKey: ["detector_fluorochromes"] }),
      ]);
      return id;
    },
    onSuccess: (_id, { name }) => toast.success(`${name.trim()} añadido al catálogo de fluorocromos.`),
    onError: (e) => toast.error("No se pudo añadir el fluorocromo.", { description: e.message }),
  });
};

const useInvalidate = () => {
  const qc = useQueryClient();
  return (...keys: string[]) => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
};

export const useSaveAbProduct = () => {
  const invalidate = useInvalidate();
  return useMutation<void, Error, { id?: string; data: AbProductInput }>({
    mutationFn: async ({ id, data }) => {
      const { error } = id
        ? await supabase.from("ab_products").update(data).eq("id", id)
        : await supabase.from("ab_products").insert(data);
      if (error) fail(error);
    },
    onSuccess: () => {
      invalidate("ab_products", "fluorochromes");
      toast.success("Anticuerpo guardado.");
    },
    onError: (e) => toast.error("No se pudo guardar el anticuerpo.", { description: e.message }),
  });
};

export const useDeleteAbProduct = () => {
  const invalidate = useInvalidate();
  return useMutation<void, Error, string>({
    mutationFn: async (id) => {
      const { error } = await supabase.from("ab_products").delete().eq("id", id);
      if (error) fail(error);
    },
    onSuccess: () => {
      invalidate("ab_products", "ab_vials");
      toast.success("Anticuerpo eliminado.");
    },
    onError: (e) => toast.error("No se pudo eliminar.", { description: e.message }),
  });
};

export const useSaveAbVial = () => {
  const invalidate = useInvalidate();
  return useMutation<void, Error, { id?: string; data: Partial<AbVialInput> & { product_id?: string } }>({
    mutationFn: async ({ id, data }) => {
      const { error } = id
        ? await supabase.from("ab_vials").update(data).eq("id", id)
        : await supabase.from("ab_vials").insert(data);
      if (error) fail(error);
    },
    onSuccess: () => {
      invalidate("ab_vials", "ab_products");
    },
    onError: (e) => toast.error("No se pudo guardar el vial.", { description: e.message }),
  });
};

export const useDeleteAbVial = () => {
  const invalidate = useInvalidate();
  return useMutation<void, Error, string>({
    mutationFn: async (id) => {
      const { error } = await supabase.from("ab_vials").delete().eq("id", id);
      if (error) fail(error);
    },
    onSuccess: () => {
      invalidate("ab_vials");
      toast.success("Vial eliminado.");
    },
    onError: (e) => toast.error("No se pudo eliminar el vial.", { description: e.message }),
  });
};

// ---------------------------------------------------------------- importar
export interface ImportOutcome {
  products: number;
  vials: number;
  failed: { line: number; message: string }[];
}

/**
 * Guarda las filas de una importación, una a una: si una falla, las demás
 * siguen y el fallo se devuelve con su número de fila.
 * `existing` son los productos que ya hay (por clave de importKey): a esos solo
 * se les añaden los viales.
 */
export const runAntibodyImport = async (opts: {
  rows: ImportRow[];
  existing: Map<string, AbProduct>;
  sedeId: string | null;
  onProgress?: (done: number) => void;
}): Promise<ImportOutcome> => {
  const out: ImportOutcome = { products: 0, vials: 0, failed: [] };
  // Productos creados en esta misma importación: dos filas del mismo anticuerpo con lotes distintos
  const created = new Map<string, string>();
  const fluorCache = new Map<string, string | null>();
  const today = new Date().toISOString().slice(0, 10);

  for (let i = 0; i < opts.rows.length; i++) {
    const r = opts.rows[i];
    try {
      const key = importKey(r);
      let productId = opts.existing.get(key)?.id ?? created.get(key);
      if (!productId) {
        // El conjugado es un fluorocromo si ya está en el catálogo; en citometría, si no está, se crea.
        let fluorochrome_id: string | null = null;
        if (r.conjugate) {
          if (!fluorCache.has(r.conjugate)) {
            const { data, error } = await supabase.rpc("ab_fluorochrome_id", { p: r.conjugate });
            if (error) fail(error);
            fluorCache.set(
              r.conjugate,
              (data as string | null) ?? (r.applications.includes("flow") ? await resolveOrCreateFluorochrome(r.conjugate) : null),
            );
          }
          fluorochrome_id = fluorCache.get(r.conjugate) ?? null;
        }
        const { data, error } = await supabase
          .from("ab_products")
          .insert({
            sede_id: opts.sedeId,
            marker: r.marker,
            fluorochrome_id,
            conjugate: fluorochrome_id ? null : r.conjugate,
            clone: r.clone,
            host_species: r.host_species,
            host_target: r.host_target,
            isotype: r.isotype,
            reactivity: r.reactivity,
            applications: r.applications,
            vendor_name: r.vendor_name,
            catalog_number: r.catalog_number,
            format: r.format,
            working_dilution: r.working_dilution,
            notes: r.notes,
            box: r.box,
          })
          .select("id")
          .single();
        if (error) fail(error);
        productId = (data as { id: string }).id;
        created.set(key, productId);
        out.products++;
      }
      if (r.units > 0) {
        const { error } = await supabase.from("ab_vials").insert(
          Array.from({ length: r.units }, () => ({
            product_id: productId,
            sede_id: opts.sedeId,
            lot: r.lot,
            received_at: today,
            expires_at: r.expires_at,
            location: r.location,
            status: "sealed",
          })),
        );
        if (error) fail(error);
        out.vials += r.units;
      }
    } catch (e) {
      out.failed.push({ line: r.line, message: e instanceof Error ? e.message : "Error desconocido" });
    }
    opts.onProgress?.(i + 1);
  }
  return out;
};
