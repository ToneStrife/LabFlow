import { ThemeProvider } from "next-themes";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HashRouter, Routes, Route, Navigate } from "react-router-dom";
import Layout from "./components/Layout";
import Dashboard from "./pages/Dashboard";
import NotFound from "./pages/NotFound";

import { SessionContextProvider, useSession } from "./components/SessionContextProvider";
import React from "react";
import { Loader2 } from "lucide-react";
import { useCan } from "@/hooks/use-permissions";
import { PERMISOS_PANEL_ADMIN } from "@/lib/admin-access";

import { ReceiveWizardProvider } from "./components/ReceiveWizardProvider";
import { SedeContextProvider } from "./components/SedeContextProvider";
import { LabsCatalogProvider } from "./components/LabsCatalogProvider";
import { LabHostProvider, useLabHost } from "./components/LabHostProvider";
import LabAccessGate from "./components/LabAccessGate";
import SedeThemeEffect from "./components/SedeThemeEffect";
import NewVersionNotice from "./components/NewVersionNotice";

// Estas paginas arrastran las librerias pesadas (graficas, editor de texto
// enriquecido, tablas de administracion). Cargarlas solo cuando se visitan
// evita meterlas en el paquete inicial.
// Firebase solo sirve para las notificaciones push, que no hacen falta para
// pintar la primera pantalla.
const FirebaseInitializer = React.lazy(() => import("./components/FirebaseInitializer"));

// Login lleva el formulario de Supabase Auth UI: quien ya tiene sesión
// no necesita descargarlo.
const Login = React.lazy(() => import("./pages/Login"));
const ResetPassword = React.lazy(() => import("./pages/ResetPassword"));
const NewRequest = React.lazy(() => import("./pages/NewRequest"));
const Vendors = React.lazy(() => import("./pages/Vendors"));
const RequestDetails = React.lazy(() => import("./pages/RequestDetails"));
const Profile = React.lazy(() => import("./pages/Profile"));
const AdminPage = React.lazy(() => import("./pages/Admin"));
const Inventory = React.lazy(() => import("./pages/Inventory"));
const Antibodies = React.lazy(() => import("./pages/Antibodies"));
const Panels = React.lazy(() => import("./pages/Panels"));
const PanelEditor = React.lazy(() => import("./pages/PanelEditor"));
const Expenditures = React.lazy(() => import("./pages/Expenditures"));
const Documentos = React.lazy(() => import("./pages/Documentos"));
const Historial = React.lazy(() => import("./pages/Historial"));
const Dispositivos = React.lazy(() => import("./pages/Dispositivos"));
const Correo = React.lazy(() => import("./pages/Correo"));

// Módulo CryoVault (congeladores, cajas y muestras). Va aparte del resto: pesa
// (arrastrar y soltar, lector de QR, hojas de cálculo) y solo lo ven los labs
// con la función `cryovault`.
const CvDashboard = React.lazy(() => import("./modules/cryovault/pages/DashboardPage").then((m) => ({ default: m.DashboardPage })));
const CvFreezers = React.lazy(() => import("./modules/cryovault/pages/FreezersPage").then((m) => ({ default: m.FreezersPage })));
const CvFreezerDetail = React.lazy(() => import("./modules/cryovault/pages/FreezerDetailPage").then((m) => ({ default: m.FreezerDetailPage })));
const CvBoxes = React.lazy(() => import("./modules/cryovault/pages/BoxesPage").then((m) => ({ default: m.BoxesPage })));
const CvBoxDetail = React.lazy(() => import("./modules/cryovault/pages/BoxDetailPage").then((m) => ({ default: m.BoxDetailPage })));
const CvSearch = React.lazy(() => import("./modules/cryovault/pages/SearchPage").then((m) => ({ default: m.SearchPage })));
const CvReports = React.lazy(() => import("./modules/cryovault/pages/ReportsPage").then((m) => ({ default: m.ReportsPage })));
const CvTrash = React.lazy(() => import("./modules/cryovault/pages/TrashPage").then((m) => ({ default: m.TrashPage })));
const CvSettings = React.lazy(() => import("./modules/cryovault/pages/SettingsPage").then((m) => ({ default: m.SettingsPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Al volver a la pestaña, react-query recarga por defecto todas las
      // consultas activas. En una pantalla con un formulario abierto eso se
      // nota como un parpadeo y como listas que se reordenan bajo el cursor.
      // Los datos se siguen refrescando al navegar y despues de cada cambio.
      refetchOnWindowFocus: false,
      // Cada pantalla pide solicitudes, proveedores, perfiles… Sin esto, cada
      // cambio de página volvía a descargarlo todo aunque se acabara de pedir.
      // Tras guardar algo, las mutaciones invalidan y se recarga al momento.
      staleTime: 30_000,
    },
  },
});

const PrivateRoute: React.FC<{
  children: React.ReactNode;
  requiredPermission?: string;
  requiredAnyPermission?: readonly string[];
  /** Función del lab (sofia, citometria…) que debe estar activa. */
  feature?: string;
}> = ({ children, requiredPermission, requiredAnyPermission, feature }) => {
  const { session, profile, loading } = useSession();
  const { can, cargandoPermisos } = useCan();
  const { hasFeature } = useLabHost();

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin mr-2" /> Cargando LabFlow…
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/login" replace />;
  }

  if (feature && !hasFeature(feature)) {
    return <Navigate to="/dashboard" replace />;
  }

  if (session && !profile) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin mr-2" /> Cargando LabFlow…
      </div>
    );
  }

  // Sin esperar a los permisos echariamos de la pantalla a quien si puede
  // entrar, solo porque la respuesta todavia no ha llegado.
  const esperaPermisos = Boolean(requiredPermission || requiredAnyPermission?.length);
  if (esperaPermisos && cargandoPermisos) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin mr-2" /> Comprobando permisos…
      </div>
    );
  }

  if (requiredPermission && !can(requiredPermission)) {
    return <Navigate to="/dashboard" replace />;
  }

  if (requiredAnyPermission?.length && !requiredAnyPermission.some((permiso) => can(permiso))) {
    return <Navigate to="/dashboard" replace />;
  }

  return <>{children}</>;
};

const AppRoutes = () => {
  const { loading } = useSession();

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin mr-2" /> Cargando LabFlow…
      </div>
    );
  }

  return (
    <Layout>
      <React.Suspense
        fallback={
          <div className="flex items-center justify-center py-24 text-muted-foreground">
            <Loader2 className="h-6 w-6 animate-spin mr-2" /> Cargando página…
          </div>
        }
      >
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<PrivateRoute><Dashboard /></PrivateRoute>} />
        <Route path="/new-request" element={<PrivateRoute><NewRequest /></PrivateRoute>} />
        <Route path="/vendors" element={<PrivateRoute requiredPermission="vendors.view"><Vendors /></PrivateRoute>} />
        <Route path="/requests/:id" element={<PrivateRoute><RequestDetails /></PrivateRoute>} />
        <Route path="/profile" element={<PrivateRoute><Profile /></PrivateRoute>} />
        <Route path="/correo" element={<PrivateRoute><Correo /></PrivateRoute>} />
        <Route path="/admin" element={<PrivateRoute requiredAnyPermission={PERMISOS_PANEL_ADMIN}><AdminPage /></PrivateRoute>} />
        <Route path="/inventory" element={<PrivateRoute requiredPermission="inventory.view"><Inventory /></PrivateRoute>} />
        <Route path="/antibodies" element={<PrivateRoute requiredPermission="antibodies.view" feature="citometria"><Antibodies /></PrivateRoute>} />
        <Route path="/panels" element={<PrivateRoute requiredPermission="antibodies.view" feature="citometria"><Panels /></PrivateRoute>} />
        <Route path="/panels/:id" element={<PrivateRoute requiredPermission="antibodies.view" feature="citometria"><PanelEditor /></PrivateRoute>} />
        <Route path="/expenditures" element={<PrivateRoute requiredPermission="expenditures.view"><Expenditures /></PrivateRoute>} />
        <Route path="/documents" element={<PrivateRoute requiredPermission="documents.view"><Documentos /></PrivateRoute>} />
        <Route path="/historial" element={<PrivateRoute><Historial /></PrivateRoute>} />
        <Route path="/dispositivos" element={<PrivateRoute requiredPermission="sofia.use" feature="sofia"><Dispositivos /></PrivateRoute>} />
        <Route path="/cryovault" element={<PrivateRoute requiredPermission="cryovault.view" feature="cryovault"><CvDashboard /></PrivateRoute>} />
        <Route path="/cryovault/freezers" element={<PrivateRoute requiredPermission="cryovault.view" feature="cryovault"><CvFreezers /></PrivateRoute>} />
        <Route path="/cryovault/freezers/:id" element={<PrivateRoute requiredPermission="cryovault.view" feature="cryovault"><CvFreezerDetail /></PrivateRoute>} />
        <Route path="/cryovault/freezers/:freezerId/box/:boxId" element={<PrivateRoute requiredPermission="cryovault.view" feature="cryovault"><CvBoxDetail /></PrivateRoute>} />
        <Route path="/cryovault/box/:boxId" element={<PrivateRoute requiredPermission="cryovault.view" feature="cryovault"><CvBoxDetail /></PrivateRoute>} />
        <Route path="/cryovault/boxes" element={<PrivateRoute requiredPermission="cryovault.view" feature="cryovault"><CvBoxes /></PrivateRoute>} />
        <Route path="/cryovault/samples" element={<Navigate to="/cryovault/search" replace />} />
        <Route path="/cryovault/search" element={<PrivateRoute requiredPermission="cryovault.view" feature="cryovault"><CvSearch /></PrivateRoute>} />
        <Route path="/cryovault/reports" element={<PrivateRoute requiredPermission="cryovault.view" feature="cryovault"><CvReports /></PrivateRoute>} />
        <Route path="/cryovault/trash" element={<PrivateRoute requiredPermission="cryovault.manage" feature="cryovault"><CvTrash /></PrivateRoute>} />
        <Route path="/cryovault/settings" element={<PrivateRoute requiredPermission="cryovault.freezers" feature="cryovault"><CvSettings /></PrivateRoute>} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      </React.Suspense>
    </Layout>
  );
};

const App = () => (
  <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <NewVersionNotice />
      <LabHostProvider>
      <HashRouter future={{ v7_relativeSplatPath: true }}>
        <SessionContextProvider>
          <SedeContextProvider>
            <SedeThemeEffect />
            <React.Suspense fallback={null}>
              <FirebaseInitializer />
            </React.Suspense>
            <LabsCatalogProvider>
            <LabAccessGate>
            <ReceiveWizardProvider>
              <AppRoutes />
            </ReceiveWizardProvider>
            </LabAccessGate>
            </LabsCatalogProvider>
          </SedeContextProvider>
        </SessionContextProvider>
      </HashRouter>
      </LabHostProvider>
    </TooltipProvider>
  </QueryClientProvider>
  </ThemeProvider>
);

export default App;
