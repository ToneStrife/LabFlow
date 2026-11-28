import React from "react";
import { Loader2, ShieldX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSession } from "@/components/SessionContextProvider";
import { useLabHost } from "@/components/LabHostProvider";
import { useLabsCatalog } from "@/components/LabsCatalogProvider";
import { labUrl } from "@/lib/lab-host";

/**
 * Con sesión iniciada, solo deja pasar a quien es miembro del lab de esta
 * subweb. Es una cortesía de interfaz (la base de datos ya devolvería todo
 * vacío): evita una pantalla vacía y orienta hacia los labs de la persona.
 * Ni el propietario ni un Admin entran en un lab ajeno.
 */
const LabAccessGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { session, logout } = useSession();
  const { lab, nombre } = useLabHost();
  const { labs, memberships, loading } = useLabsCatalog();

  if (!session || !lab) return <>{children}</>;

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="mr-2 h-8 w-8 animate-spin" /> Comprobando acceso…
      </div>
    );
  }

  if (memberships.some((m) => m.lab_id === lab.id)) return <>{children}</>;

  const misLabs = labs.filter((l) => l.id !== lab.id);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      <ShieldX className="h-10 w-10 text-muted-foreground" />
      <h1 className="text-xl font-semibold">No tienes acceso a {nombre}</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        Tu cuenta no pertenece a este laboratorio. Si crees que es un error, pide a su administrador
        que te añada.
      </p>
      {misLabs.length > 0 && (
        <div className="flex flex-wrap justify-center gap-2">
          {misLabs.map((l) => (
            <Button key={l.id} asChild variant="outline">
              <a href={labUrl(l.slug)}>Ir a {l.name}</a>
            </Button>
          ))}
        </div>
      )}
      <Button variant="ghost" onClick={() => logout()}>
        Cerrar sesión
      </Button>
    </div>
  );
};

export default LabAccessGate;
