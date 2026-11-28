import {
  ShoppingCart,
  FolderOpen,
  Users,
  User,
  Warehouse,
  FlaskConical,
  LayoutGrid,
  Shield,
  DollarSign,
  History,
  Bot,
  Mail,
  Snowflake,
  type LucideIcon,
} from "lucide-react";
import { Profile } from "@/data/types";
import { PERMISOS_PANEL_ADMIN } from "@/lib/admin-access";

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  /** Permiso que hace falta para verlo. Sin permiso, lo ve todo el mundo. */
  permission?: string;
  /** Basta con uno de estos. Si está, manda sobre `permission`. */
  permissionAny?: readonly string[];
  /** Función del lab que debe estar activa (p. ej. "sofia", "citometria"). */
  feature?: string;
  /** Sección del menú lateral en la que aparece. */
  group: NavGroupId;
}

export type NavGroupId = "pedidos" | "laboratorio" | "administracion";

/** Secciones del menú lateral, en el orden en que se pintan. */
export const NAV_GROUPS: { id: NavGroupId; title: string }[] = [
  { id: "pedidos", title: "Pedidos" },
  { id: "laboratorio", title: "Laboratorio" },
  { id: "administracion", title: "Administración" },
];

/**
 * Secciones de la aplicacion. Vive fuera de SidebarNav porque la cabecera
 * tambien lo necesita: de aqui saca el titulo de la pagina actual, en vez de
 * repetir el nombre de la app en todas las pantallas.
 */
export const navItems: NavItem[] = [
  { title: "Panel de control", href: "/dashboard", icon: ShoppingCart, group: "pedidos" },
  { title: "Proveedores", href: "/vendors", icon: Users, permission: "vendors.view", group: "pedidos" },
  { title: "Documentos", href: "/documents", icon: FolderOpen, permission: "documents.view", group: "pedidos" },
  { title: "Gastos", href: "/expenditures", icon: DollarSign, permission: "expenditures.view", group: "pedidos" },
  { title: "Registro", href: "/historial", icon: History, group: "pedidos" },
  { title: "Inventario", href: "/inventory", icon: Warehouse, permission: "inventory.view", group: "laboratorio" },
  { title: "Anticuerpos", href: "/antibodies", icon: FlaskConical, permission: "antibodies.view", feature: "citometria", group: "laboratorio" },
  { title: "Paneles", href: "/panels", icon: LayoutGrid, permission: "antibodies.view", feature: "citometria", group: "laboratorio" },
  { title: "CryoVault", href: "/cryovault", icon: Snowflake, permission: "cryovault.view", feature: "cryovault", group: "laboratorio" },
  { title: "Correo", href: "/correo", icon: Mail, group: "administracion" },
  { title: "Mis SofIAs", href: "/dispositivos", icon: Bot, permission: "sofia.use", feature: "sofia", group: "administracion" },
  { title: "Admin", href: "/admin", icon: Shield, permissionAny: PERMISOS_PANEL_ADMIN, group: "administracion" },
];

/** Paginas que no salen en el menu pero si necesitan titulo en la cabecera. */
const TITULOS_EXTRA: Record<string, string> = {
  // La accion vive en la cabecera, disponible desde cualquier pantalla, asi que
  // no repite sitio en el menu lateral.
  "/new-request": "Nueva solicitud",
  "/profile": "Perfil",
  "/login": "Acceso",
  "/reset-password": "Restablecer contraseña",
};

export const getPageTitle = (pathname: string): string => {
  if (pathname.startsWith("/requests/")) return "Detalle de solicitud";
  if (pathname.startsWith("/panels/")) return "Panel de citometría";
  if (pathname.startsWith("/cryovault")) return "CryoVault";
  const item = navItems.find((i) => i.href === pathname);
  if (item) return item.title;
  return TITULOS_EXTRA[pathname] ?? "LabFlow";
};

export const ROL_ETIQUETA: Record<Profile["role"], string> = {
  Requester: "Solicitante",
  "Order Manager": "Gestor de pedidos",
  "Account Manager": "Gerente de cuenta",
  Admin: "Administrador",
};
