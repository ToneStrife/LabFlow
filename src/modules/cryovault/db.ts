import { supabase } from "@/integrations/supabase/client";

/**
 * Acceso a datos del módulo CryoVault.
 *
 * El código que se trajo de CryoVault habla de `boxes`, `samples`, `place_sample`…
 * En LabFlow esas tablas y funciones llevan el prefijo `cv_` para no chocar con
 * nada. Este envoltorio hace la traducción en un solo sitio, y así las páginas
 * no tocan el cliente global ni conocen los nombres reales.
 *
 * Una tabla o función que no esté aquí falla a propósito y a gritos: es mejor
 * que consultar por error una tabla de LabFlow que se llame igual.
 */
const TABLAS = {
  freezers: "cv_freezers",
  racks: "cv_racks",
  boxes: "cv_boxes",
  samples: "cv_samples",
  sample_movements: "cv_sample_movements",
  freezer_zones: "cv_freezer_zones",
  rack_zones: "cv_rack_zones",
  settings: "cv_settings",
  audit_logs: "cv_audit_logs",
} as const;

const FUNCIONES = {
  place_sample: "cv_place_sample",
  move_sample: "cv_move_sample",
  remove_sample_from_box: "cv_remove_sample_from_box",
  return_sample: "cv_return_sample",
  checkout_samples: "cv_checkout_samples",
  checkout_box: "cv_checkout_box",
  return_box: "cv_return_box",
  log_operation: "cv_log_operation",
  restore_trash: "cv_restore_trash",
} as const;

/** Cubo de archivos del módulo (imágenes de congeladores, racks y cajas). */
export const CV_BUCKET = "cryovault";

export type CvTabla = keyof typeof TABLAS;
export type CvFuncion = keyof typeof FUNCIONES;

export const cvdb = {
  from(tabla: CvTabla) {
    const real = TABLAS[tabla];
    if (!real) throw new Error(`CryoVault: tabla desconocida "${String(tabla)}"`);
    return supabase.from(real);
  },
  rpc(funcion: CvFuncion, args?: Record<string, unknown>) {
    const real = FUNCIONES[funcion];
    if (!real) throw new Error(`CryoVault: función desconocida "${String(funcion)}"`);
    return supabase.rpc(real, args);
  },
  storage: supabase.storage,
};

/**
 * Nombres de las personas, para mostrar quién hizo cada cosa. Vienen de la tabla
 * de perfiles de LabFlow (CryoVault tenía la suya), y la RLS de LabFlow decide
 * a quién se ve: solo a quien comparte lab.
 */
export async function cvProfiles(): Promise<{
  data: { id: string; full_name: string | null; email: string | null }[] | null;
  error: { message: string } | null;
}> {
  const { data, error } = await supabase.from("profiles").select("id, first_name, last_name, email");
  if (error) return { data: null, error };
  return {
    data: (data ?? []).map((p) => ({
      id: p.id as string,
      full_name: [p.first_name, p.last_name].filter(Boolean).join(" ").trim() || null,
      email: (p.email as string | null) ?? null,
    })),
    error: null,
  };
}
