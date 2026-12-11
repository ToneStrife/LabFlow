import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";

/** Un borrado (con todo lo que arrastró en cascada) tal y como lo devuelve papelera_lotes(). */
export interface LotePapelera {
  lote: number;
  borrado_en: string;
  borrado_por: string | null;
  borrado_por_nombre: string | null;
  lab_id: string | null;
  tabla: string;
  resumen: string | null;
  filas: number;
  tablas: Record<string, number>;
  restaurado_en: string | null;
  restaurable: boolean;
  motivo: string | null;
}

export interface FiltrosPapelera {
  tabla?: string;
  desde?: string; // yyyy-mm-dd
  hasta?: string; // yyyy-mm-dd, inclusive
  incluirRestaurados?: boolean;
}

const inicioDelDia = (dia: string) => new Date(`${dia}T00:00:00`).toISOString();

const finDelDia = (dia: string) => {
  const d = new Date(`${dia}T00:00:00`);
  d.setDate(d.getDate() + 1);
  return d.toISOString();
};

export const usePapelera = (filtros: FiltrosPapelera) =>
  useQuery<LotePapelera[], Error>({
    queryKey: ["papelera", filtros],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("papelera_lotes", {
        p_tabla: filtros.tabla || null,
        p_desde: filtros.desde ? inicioDelDia(filtros.desde) : null,
        p_hasta: filtros.hasta ? finDelDia(filtros.hasta) : null,
        p_incluir_restaurados: !!filtros.incluirRestaurados,
        p_limite: 300,
      });
      if (error) throw new Error(error.message);
      return (data ?? []) as LotePapelera[];
    },
  });

/** Las tablas donde la papelera ha recogido algo, para el filtro. */
export const useTablasPapelera = () =>
  useQuery<string[], Error>({
    queryKey: ["papelera", "tablas"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("papelera_lotes", {
        p_incluir_restaurados: true,
        p_limite: 1000,
      });
      if (error) throw new Error(error.message);
      const tablas = new Set<string>();
      for (const lote of (data ?? []) as LotePapelera[]) {
        Object.keys(lote.tablas ?? {}).forEach((t) => tablas.add(t));
      }
      return [...tablas].sort();
    },
  });

export const useRestaurarLote = () => {
  const queryClient = useQueryClient();
  return useMutation<{ filas: number }, Error, LotePapelera>({
    mutationFn: async (lote) => {
      const { data, error } = await supabase.rpc("restaurar_de_papelera", { p_lote: lote.lote });
      if (error) throw new Error(error.message);
      return data as { filas: number };
    },
    onSuccess: (res, lote) => {
      // Lo restaurado puede aparecer en cualquier lista de la aplicación.
      queryClient.invalidateQueries();
      toast.success(`Restaurado: ${lote.resumen ?? lote.tabla} (${res.filas} registros).`);
    },
    // El mensaje de conflicto lo muestra el diálogo, no un aviso que desaparece.
  });
};
