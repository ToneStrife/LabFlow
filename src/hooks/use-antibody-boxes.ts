import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { AbBox } from "@/lib/antibody-boxes";

const KEY = ["ab_boxes"];

/** La tabla aún no existe (migración sin aplicar): la app sigue con el texto libre. */
const isMissingTable = (e: { code?: string; message: string }) =>
  e.code === "42P01" || e.code === "PGRST205" || (/ab_boxes/.test(e.message) && /not find|does not exist/i.test(e.message));

export interface AbBoxes {
  boxes: AbBox[];
  /** false si la base de datos todavía no tiene cajas */
  available: boolean;
}

export const useAbBoxes = () =>
  useQuery<AbBoxes, Error>({
    queryKey: KEY,
    queryFn: async () => {
      const { data, error } = await supabase.from("ab_boxes").select("*").order("name");
      if (error) {
        if (isMissingTable(error)) return { boxes: [], available: false };
        throw new Error(error.message);
      }
      return { boxes: (data ?? []) as AbBox[], available: true };
    },
  });

const friendly = (message: string) =>
  /ab_boxes_nombre_unico|duplicate key/i.test(message) ? "Ya hay una caja con ese nombre en esta sede." : message;

export interface AbBoxInput {
  name: string;
  color: string | null;
  sede_id: string | null;
}

/** Crea o cambia una caja; devuelve la caja guardada. */
export const useSaveAbBox = () => {
  const qc = useQueryClient();
  return useMutation<AbBox, Error, { id?: string; data: AbBoxInput }>({
    mutationFn: async ({ id, data }) => {
      const row = { name: data.name.trim(), color: data.color, sede_id: data.sede_id };
      const q = id
        ? supabase.from("ab_boxes").update(row).eq("id", id).select().single()
        : supabase.from("ab_boxes").insert(row).select().single();
      const { data: saved, error } = await q;
      if (error) throw new Error(friendly(error.message));
      return saved as AbBox;
    },
    onSuccess: (saved, { id }) => {
      // La caja recién guardada está en la lista sin esperar a la recarga.
      qc.setQueryData<AbBoxes>(KEY, (old) =>
        old ? { ...old, boxes: [...old.boxes.filter((b) => b.id !== saved.id), saved] } : old,
      );
      toast.success(id ? "Caja guardada." : "Caja creada.");
    },
    onError: (e) => toast.error("No se pudo guardar la caja.", { description: e.message }),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
};

export const useDeleteAbBox = () => {
  const qc = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: async (id) => {
      const { error } = await supabase.from("ab_boxes").delete().eq("id", id);
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      toast.success("Caja eliminada. Sus viales quedan sin caja.");
    },
    onError: (e) => toast.error("No se pudo eliminar la caja.", { description: e.message }),
    onSettled: () =>
      Promise.all([qc.invalidateQueries({ queryKey: KEY }), qc.invalidateQueries({ queryKey: ["ab_vials"] })]),
  });
};
