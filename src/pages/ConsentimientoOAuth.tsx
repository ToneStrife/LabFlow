import React from "react";
import type { Session } from "@supabase/supabase-js";
import { FlaskConical, Loader2, ShieldCheck, TriangleAlert } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { anfitrionDe, esDestinoDeConfianza, esRedireccionSegura, nombreDeAplicacion } from "@/lib/oauth-consent";

/**
 * Autorizar a una aplicación externa (el conector de Claude) a entrar en
 * LabFlow con la cuenta de la persona. Vive fuera del resto de la app: no
 * depende del laboratorio de la subweb ni del menú, solo de la sesión.
 */

interface Peticion {
  authorizationId: string;
  aplicacion: string;
  destino: string;
  email: string;
}

type Estado =
  | { fase: "cargando" }
  | { fase: "login" }
  | { fase: "consentimiento"; peticion: Peticion }
  | { fase: "volviendo" }
  | { fase: "error"; mensaje: string };

const authorizationIdDeLaUrl = (): string | null =>
  new URLSearchParams(window.location.search).get("authorization_id");

const Marco: React.FC<{ titulo: string; children: React.ReactNode }> = ({ titulo, children }) => (
  <div className="min-h-screen flex items-center justify-center bg-canvas py-12 px-4">
    <div className="max-w-md w-full space-y-6">
      <div className="flex flex-col items-center text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
          <FlaskConical className="h-6 w-6" />
        </span>
        <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-foreground">LabFlow</h1>
        <h2 className="mt-4 text-lg font-semibold text-foreground">{titulo}</h2>
      </div>
      <div className="bg-card p-6 rounded-lg border shadow-sm space-y-4">{children}</div>
    </div>
  </div>
);

const FormularioDeAcceso: React.FC = () => {
  const [email, setEmail] = React.useState("");
  const [contrasena, setContrasena] = React.useState("");
  const [enviando, setEnviando] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const entrar = async (evento: React.FormEvent) => {
    evento.preventDefault();
    setEnviando(true);
    setError(null);
    const { error: errorDeAcceso } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password: contrasena,
    });
    setEnviando(false);
    // Si entra, onAuthStateChange sigue con la autorización.
    if (errorDeAcceso) setError("El email o la contraseña no son correctos.");
  };

  return (
    <form onSubmit={entrar} className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Inicia sesión con tu cuenta de LabFlow para continuar.
      </p>
      <div className="space-y-2">
        <Label htmlFor="consent-email">Email</Label>
        <Input id="consent-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="consent-password">Contraseña</Label>
        <Input id="consent-password" type="password" autoComplete="current-password" required value={contrasena} onChange={(e) => setContrasena(e.target.value)} />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full" disabled={enviando}>
        {enviando && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Iniciar sesión
      </Button>
      <p className="text-xs text-muted-foreground">
        ¿Has olvidado la contraseña? Restablécela desde la pantalla de acceso de LabFlow y vuelve a
        conectar la aplicación.
      </p>
    </form>
  );
};

const ConsentimientoOAuth: React.FC = () => {
  const [estado, setEstado] = React.useState<Estado>({ fase: "cargando" });
  const [decidiendo, setDecidiendo] = React.useState(false);
  const authorizationId = React.useMemo(authorizationIdDeLaUrl, []);

  const volverA = React.useCallback((destino: string) => {
    if (!esRedireccionSegura(destino)) {
      setEstado({ fase: "error", mensaje: "La aplicación pide volver a una dirección que LabFlow no admite." });
      return;
    }
    setEstado({ fase: "volviendo" });
    window.location.assign(destino);
  }, []);

  // Cada carga lleva su número: si mientras tanto cambia la cuenta (o se
  // desmonta la pantalla), la respuesta antigua se descarta en vez de pintarse.
  const cargaVigente = React.useRef(0);

  const cargarPeticion = React.useCallback(
    async (id: string) => {
      const estaCarga = ++cargaVigente.current;
      const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
      if (estaCarga !== cargaVigente.current) return;
      if (error || !data) {
        setEstado({
          fase: "error",
          mensaje: "La petición de acceso no es válida o ha caducado. Vuelve a conectar LabFlow desde la aplicación.",
        });
        return;
      }
      // Ya se autorizó antes a esta aplicación: Supabase devuelve directamente la vuelta.
      if (!("authorization_id" in data)) {
        volverA(data.redirect_url);
        return;
      }
      setEstado({
        fase: "consentimiento",
        peticion: {
          authorizationId: data.authorization_id,
          aplicacion: nombreDeAplicacion(data.client.name),
          destino: data.redirect_uri,
          email: data.user.email,
        },
      });
    },
    [volverA]
  );

  React.useEffect(() => {
    if (!authorizationId) {
      setEstado({ fase: "error", mensaje: "Falta el identificador de la petición de acceso." });
      return;
    }
    let usuarioActual: string | null | undefined;
    const alCambiarSesion = (sesion: Session | null) => {
      const usuario = sesion?.user?.id ?? null;
      // Las revalidaciones del token no cambian nada: solo importa quién es.
      if (usuario === usuarioActual) return;
      usuarioActual = usuario;
      if (!usuario) {
        cargaVigente.current++;
        setEstado({ fase: "login" });
        return;
      }
      setEstado({ fase: "cargando" });
      void cargarPeticion(authorizationId);
    };

    void supabase.auth.getSession().then(({ data }) => alCambiarSesion(data.session));
    // Fuera del callback: supabase-js no permite llamarse a sí mismo dentro de él.
    const { data: escucha } = supabase.auth.onAuthStateChange((_evento, sesion) => {
      setTimeout(() => alCambiarSesion(sesion), 0);
    });
    return () => {
      // Es un contador, no un nodo: al desmontar hay que invalidar justo el valor de ese momento.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      cargaVigente.current++;
      escucha.subscription.unsubscribe();
    };
  }, [authorizationId, cargarPeticion]);

  const decidir = async (peticion: Peticion, autorizar: boolean) => {
    setDecidiendo(true);
    const { data, error } = autorizar
      ? await supabase.auth.oauth.approveAuthorization(peticion.authorizationId, { skipBrowserRedirect: true })
      : await supabase.auth.oauth.denyAuthorization(peticion.authorizationId, { skipBrowserRedirect: true });
    setDecidiendo(false);
    if (error || !data) {
      setEstado({ fase: "error", mensaje: "No se pudo registrar tu decisión. Vuelve a conectar LabFlow desde la aplicación." });
      return;
    }
    volverA(data.redirect_url);
  };

  if (estado.fase === "cargando" || estado.fase === "volviendo") {
    return (
      <Marco titulo={estado.fase === "volviendo" ? "Volviendo a la aplicación…" : "Comprobando la petición…"}>
        <div className="flex justify-center py-6 text-muted-foreground">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      </Marco>
    );
  }

  if (estado.fase === "error") {
    return (
      <Marco titulo="No se puede continuar">
        <p role="alert" className="text-sm text-muted-foreground">{estado.mensaje}</p>
      </Marco>
    );
  }

  if (estado.fase === "login") {
    return (
      <Marco titulo="Una aplicación quiere conectarse a LabFlow">
        <FormularioDeAcceso />
      </Marco>
    );
  }

  const { peticion } = estado;
  const deConfianza = esDestinoDeConfianza(peticion.destino);
  return (
    <Marco titulo={`${peticion.aplicacion} quiere acceder a LabFlow`}>
      <p className="text-sm text-muted-foreground">
        Vas a conectar <strong className="text-foreground">{peticion.aplicacion}</strong> con tu cuenta{" "}
        <strong className="text-foreground">{peticion.email}</strong>.
      </p>
      <div className="rounded-md border p-3 text-sm">
        <p className="text-xs text-muted-foreground">Al autorizar, el acceso se entrega a</p>
        <p className="font-mono font-semibold text-foreground break-all">{anfitrionDe(peticion.destino)}</p>
      </div>
      {!deConfianza && (
        <div role="alert" className="flex gap-3 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm">
          <TriangleAlert className="h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
          <p>
            <strong>Aplicación no verificada.</strong> Esa dirección no es la de Claude. El nombre
            de la aplicación lo elige quien la registra: autoriza solo si conoces ese sitio y has
            empezado tú esta conexión.
          </p>
        </div>
      )}
      <div className="flex gap-3 rounded-md border bg-muted/40 p-3 text-sm">
        <ShieldCheck className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="space-y-2">
          <p>
            El conector de LabFlow sirve para consultar solicitudes, artículos por recibir, facturas
            pendientes, proveedores y documentos, y para registrar recepciones y facturas cuando tú
            se lo pidas. Si tu laboratorio usa CryoVault, también para consultar sus congeladores,
            cajas y muestras y dar de alta muestras nuevas.
          </p>
          <p className="text-muted-foreground">
            El acceso se concede con tu cuenta y con todos tus permisos en LabFlow, no solo con lo
            que ofrece el conector. Autoriza únicamente aplicaciones en las que confíes.
          </p>
        </div>
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="outline" disabled={decidiendo} onClick={() => decidir(peticion, false)}>
          Denegar
        </Button>
        <Button disabled={decidiendo} onClick={() => decidir(peticion, true)}>
          {decidiendo && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Autorizar
        </Button>
      </div>
      <button
        type="button"
        className="text-xs text-muted-foreground underline underline-offset-2"
        disabled={decidiendo}
        onClick={() => void supabase.auth.signOut({ scope: "local" })}
      >
        No soy {peticion.email}: usar otra cuenta
      </button>
    </Marco>
  );
};

export default ConsentimientoOAuth;
