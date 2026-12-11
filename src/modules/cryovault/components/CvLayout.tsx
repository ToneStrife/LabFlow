import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { LayoutDashboard, Snowflake, Package2, Search, BarChart3, Settings, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/modules/cryovault/auth";

/**
 * Marco del módulo CryoVault. Sustituye al AppLayout de CryoVault: el menú
 * lateral, la cabecera y la cuenta ya los pone LabFlow, pero la navegación
 * entre las secciones del módulo (congeladores, cajas, búsqueda…) era parte
 * de aquel layout, así que se repite aquí como una barra de pestañas.
 */
const SECCIONES = [
  { to: "/cryovault", etiqueta: "Panel", icono: LayoutDashboard, exacta: true },
  { to: "/cryovault/freezers", etiqueta: "Congeladores", icono: Snowflake },
  { to: "/cryovault/boxes", etiqueta: "Cajas", icono: Package2 },
  { to: "/cryovault/search", etiqueta: "Muestras", icono: Search },
  { to: "/cryovault/reports", etiqueta: "Informes", icono: BarChart3 },
  { to: "/cryovault/trash", etiqueta: "Papelera", icono: Trash2, soloGestion: true },
  { to: "/cryovault/settings", etiqueta: "Ajustes", icono: Settings, soloAdmin: true },
] as const;

export function AppLayout({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const secciones = SECCIONES.filter((s) => {
    if ("soloAdmin" in s && s.soloAdmin) return user?.role === "admin";
    // La papelera es de quien puede restaurar algo: gestión de congeladores o de cajas y muestras.
    if ("soloGestion" in s && s.soloGestion) return user?.role === "admin" || user?.role === "researcher";
    return true;
  });

  return (
    <div className="cryovault-modulo space-y-4">
      <nav aria-label="Secciones de CryoVault" className="-mx-1 overflow-x-auto border-b">
        <ul className="flex min-w-max gap-1 px-1">
          {secciones.map(({ to, etiqueta, icono: Icono, ...resto }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={"exacta" in resto && resto.exacta}
                className={({ isActive }) =>
                  cn(
                    "flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors",
                    isActive
                      ? "border-primary text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground",
                  )
                }
              >
                <Icono className="h-4 w-4" />
                {etiqueta}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      {children}
    </div>
  );
}

export default AppLayout;
