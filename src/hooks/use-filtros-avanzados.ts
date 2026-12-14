import React from "react";
import { useProjects } from "@/hooks/use-projects";
import { useShippingAddresses } from "@/hooks/use-addresses";
import { formatShippingAddressLabel } from "@/lib/sedes";
import {
  FILTROS_VACIOS,
  TODOS,
  contarFiltrosActivos,
  crearFiltro,
  opcionesDe,
  type DatosFiltro,
  type FiltrosAvanzados,
  type OpcionFiltro,
} from "@/lib/filtros-solicitud";

/** Si lo elegido ya no está entre las opciones (p. ej. al cambiar de sede), deja de filtrar. */
const vigente = (id: string, opciones: OpcionFiltro[]): string =>
  opciones.some((opcion) => opcion.id === id) ? id : TODOS;

/**
 * Estado de los filtros avanzados de «Documentos» y «Registro».
 * `datos` son los de toda la lista (sin filtrar): de ahí salen las opciones.
 */
export function useFiltrosAvanzados(datos: DatosFiltro[]) {
  const [elegidos, setFiltros] = React.useState<FiltrosAvanzados>(FILTROS_VACIOS);
  const [panelAbierto, setPanelAbierto] = React.useState(false);
  const { data: proyectos } = useProjects();
  const { data: direcciones } = useShippingAddresses();

  const opciones = React.useMemo(() => {
    const proyectoPorId = new Map((proyectos ?? []).map((p) => [p.id, p]));
    const direccionPorId = new Map((direcciones ?? []).map((d) => [d.id, d]));
    return opcionesDe(
      datos,
      (id) => {
        const proyecto = proyectoPorId.get(id);
        if (!proyecto) return undefined;
        return proyecto.name && proyecto.name !== proyecto.code
          ? `${proyecto.code} · ${proyecto.name}`
          : proyecto.code;
      },
      (id) => {
        const direccion = direccionPorId.get(id);
        return direccion ? formatShippingAddressLabel(direccion) : undefined;
      }
    );
  }, [datos, proyectos, direcciones]);

  const filtros = React.useMemo<FiltrosAvanzados>(
    () => ({
      ...elegidos,
      proveedorId: vigente(elegidos.proveedorId, opciones.proveedores),
      solicitanteId: vigente(elegidos.solicitanteId, opciones.solicitantes),
      proyectoId: vigente(elegidos.proyectoId, opciones.proyectos),
      direccionId: vigente(elegidos.direccionId, opciones.direcciones),
    }),
    [elegidos, opciones]
  );
  const pasa = React.useMemo(() => crearFiltro(filtros), [filtros]);

  return {
    filtros,
    cambiar: (cambios: Partial<FiltrosAvanzados>) =>
      setFiltros((previos) => ({ ...previos, ...cambios })),
    limpiar: () => setFiltros(FILTROS_VACIOS),
    activos: contarFiltrosActivos(filtros),
    opciones,
    pasa,
    /** Para volver a la página 1 cuando cambia cualquier filtro */
    clave: JSON.stringify(filtros),
    panelAbierto,
    alternarPanel: () => setPanelAbierto((abierto) => !abierto),
  };
}

export type EstadoFiltrosAvanzados = ReturnType<typeof useFiltrosAvanzados>;
