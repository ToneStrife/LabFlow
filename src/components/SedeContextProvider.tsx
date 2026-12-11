import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useSession } from "@/components/SessionContextProvider";
import { TODAS_LAS_SEDES, getSedesCatalog, isValidSedeId } from "@/lib/sedes";
import { gestionaPedidos } from "@/lib/permissions";

const STORAGE_KEY = "labflow_sede_activa";

interface SedeContextType {
  /** null = Todas las sedes visibles (admin, gestor de pedidos o propietario) */
  sedeActiva: string | null;
  setSedeActiva: (sedeId: string | null) => void;
  /** false hasta leer localStorage / perfil */
  sedeLista: boolean;
  /** Si el usuario puede elegir «Todas» */
  puedeVerTodas: boolean;
  /**
   * Corrige la sede activa cuando no pertenece al lab de esta subweb (por
   * ejemplo, la sede por defecto del perfil es de otro lab).
   */
  ajustarAlCatalogo: (sedeIds: string[]) => void;
}

/** Sede de quien no puede ver «Todas» y no tiene una por defecto válida: la primera del lab. */
const primeraSedeDelLab = (): string | null => getSedesCatalog()[0]?.id ?? null;

const guardarSede = (sede: string | null) => {
  try {
    localStorage.setItem(STORAGE_KEY, sede ?? TODAS_LAS_SEDES);
  } catch {
    /* localStorage no disponible */
  }
};

const SedeContext = createContext<SedeContextType | undefined>(undefined);

const normalizeStoredSede = (raw: string | null): string | null | undefined => {
  if (raw === null) return undefined;
  if (raw === TODAS_LAS_SEDES) return null;
  if (isValidSedeId(raw)) return raw;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  return undefined;
};

const readStoredSede = (): string | null | undefined => {
  try {
    return normalizeStoredSede(localStorage.getItem(STORAGE_KEY));
  } catch {
    return undefined;
  }
};

export const SedeContextProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { profile } = useSession();
  const puedeVerTodas = Boolean(gestionaPedidos(profile?.role) || profile?.is_owner);
  const [sedeActiva, setSedeActivaState] = useState<string | null>(() => {
    const stored = readStoredSede();
    return stored === undefined ? null : stored;
  });
  const [sedeLista, setSedeLista] = useState(() => readStoredSede() !== undefined);

  useEffect(() => {
    if (sedeLista) return;

    const stored = readStoredSede();
    if (stored !== undefined) {
      if (stored === null && !puedeVerTodas && profile) {
        const fromProfile = isValidSedeId(profile.default_sede_id)
          ? profile.default_sede_id
          : primeraSedeDelLab();
        setSedeActivaState(fromProfile);
      } else {
        setSedeActivaState(stored);
      }
      setSedeLista(true);
      return;
    }

    if (profile) {
      const fromProfile = isValidSedeId(profile.default_sede_id)
        ? profile.default_sede_id
        : puedeVerTodas
          ? null
          : primeraSedeDelLab();
      setSedeActivaState(fromProfile);
      setSedeLista(true);
    }
  }, [profile, sedeLista, puedeVerTodas]);

  // No-admins: no pueden quedarse en «Todas»
  useEffect(() => {
    if (!sedeLista || !profile) return;
    if (!puedeVerTodas && sedeActiva === null) {
      const fallback = isValidSedeId(profile.default_sede_id)
        ? profile.default_sede_id
        : primeraSedeDelLab();
      if (fallback === null) return;
      setSedeActivaState(fallback);
      guardarSede(fallback);
    }
  }, [puedeVerTodas, sedeActiva, sedeLista, profile]);

  const setSedeActiva = (sedeId: string | null) => {
    const next =
      sedeId === null
        ? puedeVerTodas
          ? null
          : isValidSedeId(profile?.default_sede_id)
            ? profile!.default_sede_id
            : primeraSedeDelLab()
        : isValidSedeId(sedeId)
          ? sedeId
          : null;
    setSedeActivaState(next);
    setSedeLista(true);
    guardarSede(next);
  };

  const ajustarAlCatalogo = useCallback(
    (sedeIds: string[]) => {
      if (!sedeLista || !profile || !sedeIds.length) return;
      if (sedeActiva !== null && sedeIds.includes(sedeActiva)) return;
      if (sedeActiva === null && puedeVerTodas) return;

      const porDefecto = profile.default_sede_id;
      const next =
        porDefecto && sedeIds.includes(porDefecto)
          ? porDefecto
          : puedeVerTodas
            ? null
            : sedeIds[0] ?? null;
      if (next === sedeActiva) return;
      setSedeActivaState(next);
      guardarSede(next);
    },
    [sedeActiva, sedeLista, profile, puedeVerTodas]
  );

  return (
    <SedeContext.Provider value={{ sedeActiva, setSedeActiva, sedeLista, puedeVerTodas, ajustarAlCatalogo }}>
      {children}
    </SedeContext.Provider>
  );
};

export const useSedeActiva = (): SedeContextType => {
  const context = useContext(SedeContext);
  if (!context) {
    throw new Error("useSedeActiva debe usarse dentro de SedeContextProvider");
  }
  return context;
};
