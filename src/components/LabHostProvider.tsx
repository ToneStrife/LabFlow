import React from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, SearchX } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ACTIVE_LAB_SLUG } from "@/lib/lab-host";
import { GRUPO } from "@/lib/sedes";

export interface ActiveLab {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logo_url: string | null;
  features: string[];
}

interface LabHostContextValue {
  /** Lab de esta subweb; null solo si la base de datos aún no tiene `lab_by_slug`. */
  lab: ActiveLab | null;
  slug: string;
  /** La función (sofia, citometria…) está activa en este lab. */
  hasFeature: (feature: string) => boolean;
  nombre: string;
  descripcion: string | null;
  logoUrl: string | null;
}

const LabHostContext = React.createContext<LabHostContextValue | undefined>(undefined);

type Resultado = { legacy: boolean; lab: ActiveLab | null };

/**
 * Resuelve el lab por el subdominio ANTES de iniciar sesión (la ficha pública
 * del lab no es secreta) para pintar el login y rechazar subdominios que no existen.
 */
export const LabHostProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { data, isLoading } = useQuery<Resultado>({
    queryKey: ["lab_host", ACTIVE_LAB_SLUG],
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const { data: filas, error } = await supabase.rpc("lab_by_slug", { p_slug: ACTIVE_LAB_SLUG });
      // Base de datos anterior a las subwebs: se funciona como antes.
      if (error) return { legacy: true, lab: null };
      const fila = (filas as ActiveLab[] | null)?.[0] ?? null;
      return { legacy: false, lab: fila ? { ...fila, features: fila.features ?? [] } : null };
    },
  });

  if (isLoading || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="mr-2 h-8 w-8 animate-spin" /> Cargando LabFlow…
      </div>
    );
  }

  if (!data.legacy && !data.lab) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
        <SearchX className="h-10 w-10 text-muted-foreground" />
        <h1 className="text-xl font-semibold">Laboratorio no encontrado</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          La dirección <span className="font-mono">{ACTIVE_LAB_SLUG}</span> no corresponde a ningún
          laboratorio activo de LabFlow. Revisa el enlace o pide a tu administrador la dirección correcta.
        </p>
      </div>
    );
  }

  const lab = data.lab;
  const esFarbioq = lab?.slug === "farbioq" || !lab;
  const value: LabHostContextValue = {
    lab,
    slug: ACTIVE_LAB_SLUG,
    hasFeature: (feature) => (lab ? lab.features.includes(feature) : true),
    nombre: lab?.name ?? GRUPO.nombre,
    descripcion: lab ? lab.description : GRUPO.descripcion,
    // El logo empaquetado en la app es el de FarBioQ: otro lab sin logo muestra su nombre.
    logoUrl: lab?.logo_url || (esFarbioq ? GRUPO.logoUrl : null),
  };

  return <LabHostContext.Provider value={value}>{children}</LabHostContext.Provider>;
};

export const useLabHost = (): LabHostContextValue => {
  const ctx = React.useContext(LabHostContext);
  if (!ctx) throw new Error("useLabHost debe usarse dentro de LabHostProvider");
  return ctx;
};
