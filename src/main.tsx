// Primero de todo: leer el fragmento de la URL antes de que supabase-js lo
// consuma y lo limpie. De ahi salen los enlaces de invitacion y de
// restablecer contrasena.
import "./lib/auth-hash";
import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { esRutaDeConsentimiento } from "./lib/oauth-consent";
import "./globals.css";

// La pantalla de consentimiento OAuth (conector de Claude) llega por el path,
// no por el hash, y no necesita el resto de la app: ni menú ni laboratorio.
const ConsentimientoOAuth = React.lazy(() => import("./pages/ConsentimientoOAuth"));

createRoot(document.getElementById("root")!).render(
  esRutaDeConsentimiento(window.location.pathname) ? (
    <React.Suspense fallback={null}>
      <ConsentimientoOAuth />
    </React.Suspense>
  ) : (
    <App />
  )
);
