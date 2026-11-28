import React from "react";
import { NavLink, useLocation } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { NAV_GROUPS, navItems, type NavGroupId } from "@/lib/navigation";
import { useCan } from "@/hooks/use-permissions";
import { useLabHost } from "@/components/LabHostProvider";

interface SidebarNavProps extends React.HTMLAttributes<HTMLElement> {
  isMobile?: boolean;
  onLinkClick?: () => void;
}

// Qué secciones dejó plegadas cada persona en este navegador.
const CLAVE_PLEGADAS = "labflow.menu.plegadas";
const leerPlegadas = (): NavGroupId[] => {
  try {
    const v = JSON.parse(localStorage.getItem(CLAVE_PLEGADAS) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

export function SidebarNav({ className, onLinkClick, ...props }: SidebarNavProps) {
  const { can, cargandoPermisos } = useCan();
  const { hasFeature } = useLabHost();
  const { pathname } = useLocation();
  const [plegadas, setPlegadas] = React.useState<NavGroupId[]>(leerPlegadas);

  const alternar = (id: NavGroupId) =>
    setPlegadas((actual) => {
      const siguiente = actual.includes(id) ? actual.filter((x) => x !== id) : [...actual, id];
      try {
        localStorage.setItem(CLAVE_PLEGADAS, JSON.stringify(siguiente));
      } catch {
        // sin almacenamiento (modo privado): el menú sigue funcionando, solo no lo recuerda
      }
      return siguiente;
    });

  if (cargandoPermisos) {
    return (
      <div className="flex items-center px-3 py-2 text-sm text-sidebar-foreground/60">
        Cargando menú...
      </div>
    );
  }

  const visibleNavItems = navItems
    .filter((item) => !item.feature || hasFeature(item.feature))
    .filter((item) =>
      item.permissionAny?.length
        ? item.permissionAny.some((permiso) => can(permiso))
        : can(item.permission)
    );

  if (visibleNavItems.length === 0) {
    return (
      <nav className={cn("flex flex-col", className)} {...props}>
        <div className="flex items-center px-3 py-2 text-sm text-sidebar-foreground/60">
          No hay secciones disponibles con tus permisos.
        </div>
      </nav>
    );
  }

  const grupos = NAV_GROUPS.map((g) => ({ ...g, items: visibleNavItems.filter((i) => i.group === g.id) })).filter(
    (g) => g.items.length > 0,
  );

  return (
    <nav className={cn("flex flex-col gap-3", className)} {...props}>
      {grupos.map((grupo) => {
        // La sección de la página actual nunca se oculta, aunque estuviera plegada.
        const activa = grupo.items.some((i) => pathname === i.href || pathname.startsWith(`${i.href}/`));
        const abierta = activa || !plegadas.includes(grupo.id);
        const idLista = `menu-${grupo.id}`;
        return (
          <div key={grupo.id}>
            <button
              type="button"
              onClick={() => alternar(grupo.id)}
              aria-expanded={abierta}
              aria-controls={idLista}
              className="flex w-full items-center justify-between rounded-md px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/50 hover:text-sidebar-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-sidebar-primary"
            >
              {grupo.title}
              <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", !abierta && "-rotate-90")} />
            </button>
            {abierta && (
              <div id={idLista} className="mt-0.5 flex flex-col space-y-0.5">
                {grupo.items.map((item) => {
                  const Icono = item.icon;
                  return (
                    <NavLink
                      key={item.href}
                      to={item.href}
                      className={({ isActive }) =>
                        cn(
                          "group relative flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                          // barra indicadora a la izquierda, solo visible en el activo
                          "before:absolute before:left-0 before:top-1/2 before:h-5 before:w-1 before:-translate-y-1/2",
                          "before:rounded-r-full before:bg-sidebar-primary before:transition-opacity",
                          isActive
                            ? "bg-sidebar-accent text-sidebar-accent-foreground before:opacity-100"
                            : "text-sidebar-foreground/70 before:opacity-0 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
                        )
                      }
                      onClick={onLinkClick}
                    >
                      {({ isActive }) => (
                        <>
                          <Icono
                            className={cn(
                              "h-4 w-4 shrink-0 transition-colors",
                              isActive ? "text-sidebar-primary" : "text-sidebar-foreground/50 group-hover:text-sidebar-foreground"
                            )}
                          />
                          {item.title}
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
