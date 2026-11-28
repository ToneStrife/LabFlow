import { useSession } from "@/components/SessionContextProvider";
import { useLabHost } from "@/components/LabHostProvider";
import { useCan } from "@/hooks/use-permissions";

/**
 * Puente entre la sesión de LabFlow y lo que esperaba el código de CryoVault.
 *
 * CryoVault tenía su propio `useAuth` con `user.role` (admin / researcher /
 * technician / read_only) y `user.laboratory`. En LabFlow no hay roles de ese
 * tipo: hay permisos (`cryovault.view`, `.manage`, `.freezers`) y un lab activo.
 * Este hook los traduce:
 *
 *   cryovault.freezers  ->  role "admin"       (congeladores, ajustes, todo)
 *   cryovault.manage    ->  role "researcher"  (racks, cajas y muestras)
 *   solo cryovault.view ->  role "read_only"
 *
 * `laboratory` es el id del lab activo (uuid).
 *
 * Es un puente a propósito, para no reescribir miles de líneas a la vez. La
 * seguridad real no está aquí: la deciden las políticas RLS de la base de datos.
 */
export interface CvUser {
  id: string;
  email: string | null;
  full_name: string | null;
  role: "admin" | "researcher" | "read_only";
  laboratory: string;
}

export function useAuth(): { user: CvUser | null; loading: boolean } {
  const { session, profile, loading } = useSession();
  const { lab } = useLabHost();
  const { can, cargandoPermisos } = useCan();

  if (!session?.user || !lab) return { user: null, loading: loading || cargandoPermisos };

  const role: CvUser["role"] = can("cryovault.freezers")
    ? "admin"
    : can("cryovault.manage")
      ? "researcher"
      : "read_only";

  return {
    user: {
      id: session.user.id,
      email: session.user.email ?? null,
      full_name: [profile?.first_name, profile?.last_name].filter(Boolean).join(" ").trim() || null,
      role,
      laboratory: lab.id,
    },
    loading: loading || cargandoPermisos,
  };
}
