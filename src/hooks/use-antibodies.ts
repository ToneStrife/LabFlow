import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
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
