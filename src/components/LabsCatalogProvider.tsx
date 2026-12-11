import React, { useEffect, useMemo } from "react";
import { useLabs, useMyLabMemberships, useSedes } from "@/hooks/use-labs";
import { setSedesCatalog, sedeFromRecord, SEDES_FALLBACK, type Sede } from "@/lib/sedes";
import type { Lab, LabMember } from "@/data/types";
import { useSession } from "@/components/SessionContextProvider";
import { isAdmin } from "@/lib/permissions";
import { useLabHost } from "@/components/LabHostProvider";
import { useSedeActiva } from "@/components/SedeContextProvider";

interface LabsCatalogContextValue {
  labs: Lab[];
  sedes: Sede[];
  memberships: LabMember[];
  isAppAdmin: boolean;
  loading: boolean;
}

const LabsCatalogContext = React.createContext<LabsCatalogContextValue | undefined>(undefined);

export const LabsCatalogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { profile, session } = useSession();
  const { data: labs = [], isLoading: loadingLabs } = useLabs();
  const { data: sedeRows = [], isLoading: loadingSedes } = useSedes();
  const { data: memberships = [], isLoading: loadingMembers } = useMyLabMemberships(session?.user?.id);

  const { lab: labActivo } = useLabHost();

  // Quien pertenece a varios labs recibe las sedes de todos; esta subweb solo
  // enseña las de su lab.
  const sedes = useMemo(() => {
    const propias = labActivo ? sedeRows.filter((s) => s.lab_id === labActivo.id) : sedeRows;
    if (!propias.length) return labActivo ? [] : SEDES_FALLBACK;
    return propias.map(sedeFromRecord);
  }, [sedeRows, labActivo]);

  const { ajustarAlCatalogo } = useSedeActiva();

  useEffect(() => {
    setSedesCatalog(sedes);
    // Con el catálogo real cargado, la sede activa tiene que ser una de este lab:
    // si no, los listados filtran por una sede ajena y aparecen vacíos.
    if (!loadingSedes && sedeRows.length) ajustarAlCatalogo(sedes.map((sede) => sede.id));
  }, [sedes, sedeRows.length, loadingSedes, ajustarAlCatalogo]);

  const value: LabsCatalogContextValue = {
    labs,
    sedes,
    memberships,
    isAppAdmin: isAdmin(profile?.role) || Boolean((profile as { is_owner?: boolean } | null)?.is_owner),
    loading: loadingLabs || loadingSedes || loadingMembers,
  };

  return <LabsCatalogContext.Provider value={value}>{children}</LabsCatalogContext.Provider>;
};

export const useLabsCatalog = (): LabsCatalogContextValue => {
  const ctx = React.useContext(LabsCatalogContext);
  if (!ctx) {
    throw new Error("useLabsCatalog debe usarse dentro de LabsCatalogProvider");
  }
  return ctx;
};
