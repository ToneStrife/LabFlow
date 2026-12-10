import { useEffect } from "react";
import { toast } from "sonner";
import { hasNewVersion } from "@/lib/app-version";

const CADA_CUANTO_MS = 5 * 60 * 1000;
/** Al volver a la pestaña no se pregunta más de una vez por minuto. */
const MINIMO_ENTRE_COMPROBACIONES_MS = 60 * 1000;
const ID_AVISO = "nueva-version";

/**
 * Avisa cuando hay una versión publicada más nueva que la de esta pestaña.
 * Una pestaña abierta desde antes de un despliegue sigue con el código
 * antiguo, y los errores ya corregidos parecen seguir ahí hasta recargar.
 */
const NewVersionNotice = () => {
  useEffect(() => {
    // En desarrollo el script de entrada no lleva hash: no hay nada que comparar.
    if (!import.meta.env.PROD) return;

    const cancelador = new AbortController();
    let ultimaComprobacion = 0;
    let avisado = false;
    let comprobando = false;

    const comprobar = async () => {
      if (avisado || comprobando || document.visibilityState !== "visible") return;
      const ahora = Date.now();
      if (ahora - ultimaComprobacion < MINIMO_ENTRE_COMPROBACIONES_MS) return;
      ultimaComprobacion = ahora;
      comprobando = true;
      try {
        if (!(await hasNewVersion(cancelador.signal))) return;
        avisado = true;
        window.clearInterval(intervalo);
        toast("Hay una versión nueva de LabFlow", {
          id: ID_AVISO,
          description: "Recarga la página para usarla. Guarda antes lo que tengas a medias.",
          duration: Infinity,
          action: { label: "Recargar", onClick: () => window.location.reload() },
        });
      } catch {
        // Sin conexión o petición cancelada: se vuelve a intentar en la siguiente vuelta.
      } finally {
        comprobando = false;
      }
    };

    const intervalo = window.setInterval(comprobar, CADA_CUANTO_MS);
    document.addEventListener("visibilitychange", comprobar);

    return () => {
      cancelador.abort();
      window.clearInterval(intervalo);
      document.removeEventListener("visibilitychange", comprobar);
    };
  }, []);

  return null;
};

export default NewVersionNotice;
