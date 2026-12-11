import React from "react";
import { Camera, Image as ImageIcon, Loader2, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useParseVialLabel } from "@/hooks/use-parse-vial-label";
import { mobileDialogClass } from "@/lib/layout";
import { cn } from "@/lib/utils";
import { compressImageFile } from "@/utils/image-file";

interface Props {
  /** Recibe lote y caducidad leídos (solo los que se pudieron leer). */
  onRead: (data: { lot: string | null; expiresAt: string | null }) => void;
  disabled?: boolean;
  label?: string;
  size?: "sm" | "icon" | "block";
}

// El vial es curvo: la etiqueta no cabe entera en una foto. Se captura una ráfaga
// de fotogramas mientras se gira y se leen todos juntos.
const FRAMES = 8;
const FRAME_INTERVAL_MS = 700;
const FRAME_WIDTH = 1280;

type Phase = "idle" | "recording" | "reading";

/** Escanea la etiqueta de un vial con la cámara en vivo, o desde una foto. */
const ScanVialLabelButton: React.FC<Props> = ({ onRead, disabled, label = "Escanear vial", size = "sm" }) => {
  const [open, setOpen] = React.useState(false);
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [taken, setTaken] = React.useState(0);
  const [cameraError, setCameraError] = React.useState<string | null>(null);
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const cancelRef = React.useRef(false);
  const openRef = React.useRef(false);
  const parse = useParseVialLabel();

  const stopCamera = React.useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const close = React.useCallback(() => {
    cancelRef.current = true;
    stopCamera();
    setPhase("idle");
    setTaken(0);
    setOpen(false);
  }, [stopCamera]);

  // Abre la cámara trasera. Devuelve false si el diálogo se cerró mientras tanto.
  const startCamera = React.useCallback(async () => {
    if (!openRef.current || streamRef.current) return;
    setCameraError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Este navegador no permite usar la cámara aquí.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      if (!openRef.current || streamRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
    } catch (err) {
      setCameraError(
        err instanceof DOMException && err.name === "NotAllowedError"
          ? "No hay permiso para usar la cámara. Actívalo en el navegador o usa una foto."
          : err instanceof Error ? err.message : "No se pudo abrir la cámara.",
      );
    }
  }, []);

  React.useEffect(() => {
    openRef.current = open;
    if (!open) return;
    cancelRef.current = false;
    void startCamera();
    return () => {
      openRef.current = false;
      stopCamera();
    };
  }, [open, startCamera, stopCamera]);

  // Tras un intento fallido la cámara está parada: se vuelve a abrir para reintentar.
  const retry = () => {
    setPhase("idle");
    setTaken(0);
    void startCamera();
  };

  const finish = async (files: File[]) => {
    setPhase("reading");
    try {
      const res = await parse.mutateAsync(files);
      // Si se cerró el diálogo mientras se leía, no se aplica nada.
      if (cancelRef.current) return;
      if (!res.lot && !res.expiresAt) {
        toast.warning("No se leyó el lote ni la caducidad. Prueba otra vez girando más despacio, o escríbelos a mano.");
        retry();
        return;
      }
      onRead({ lot: res.lot, expiresAt: res.expiresAt });
      const faltan = [!res.lot && "lote", !res.expiresAt && "caducidad"].filter(Boolean).join(" y ");
      toast.success(
        faltan ? `Leído de la etiqueta. Falta ${faltan}.` : "Lote y caducidad leídos. Revísalos antes de seguir.",
        res.expiresRaw && !res.expiresAt
          ? { description: `Caducidad impresa: ${res.expiresRaw} (no se pudo convertir).` }
          : undefined
      );
      close();
    } catch (err) {
      if (cancelRef.current) return;
      toast.error("No se pudo leer la etiqueta.", {
        description: err instanceof Error ? err.message : undefined,
      });
      retry();
    }
  };

  const captureFrame = (): Promise<File | null> =>
    new Promise((resolve) => {
      const v = videoRef.current;
      if (!v || !v.videoWidth) return resolve(null);
      const scale = Math.min(1, FRAME_WIDTH / v.videoWidth);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(v.videoWidth * scale);
      canvas.height = Math.round(v.videoHeight * scale);
      canvas.getContext("2d")?.drawImage(v, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (b) => resolve(b ? new File([b], `frame-${Date.now()}.jpg`, { type: "image/jpeg" }) : null),
        "image/jpeg",
        0.82
      );
    });

  const record = async () => {
    cancelRef.current = false;
    setPhase("recording");
    setTaken(0);
    const frames: File[] = [];
    for (let i = 0; i < FRAMES; i++) {
      if (cancelRef.current) return;
      const f = await captureFrame();
      if (f) frames.push(f);
      setTaken(i + 1);
      if (i < FRAMES - 1) await new Promise((r) => setTimeout(r, FRAME_INTERVAL_MS));
    }
    if (cancelRef.current) return;
    stopCamera();
    if (frames.length === 0) {
      toast.error("La cámara no dio imagen. Prueba otra vez.");
      retry();
      return;
    }
    await finish(frames);
  };

  const onPickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    stopCamera();
    let image: File;
    try {
      image = await compressImageFile(f);
    } catch (err) {
      toast.error("No se pudo abrir la foto.", { description: err instanceof Error ? err.message : undefined });
      retry();
      return;
    }
    await finish([image]);
  };

  const busy = phase !== "idle";

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size={size === "icon" ? "icon" : size === "block" ? "default" : "sm"}
        className={size === "icon" ? "h-8 w-8 shrink-0" : size === "block" ? "h-11 w-full" : "h-9 shrink-0"}
        disabled={disabled}
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
      >
        <Camera className={size === "icon" ? "h-4 w-4" : size === "block" ? "mr-2 h-4 w-4" : "mr-1.5 h-3.5 w-3.5"} />
        {size !== "icon" && label}
      </Button>

      <Dialog open={open} onOpenChange={(o) => !o && close()}>
        <DialogContent className={cn(mobileDialogClass, "sm:max-w-lg")}>
          <DialogHeader>
            <DialogTitle>Escanear vial</DialogTitle>
            <DialogDescription>
              Pon la etiqueta dentro del recuadro, pulsa «Empezar» y gira el vial despacio una vuelta entera.
            </DialogDescription>
          </DialogHeader>

          <div className="relative overflow-hidden rounded-md bg-black">
            {cameraError ? (
              <div className="flex aspect-[4/5] max-h-[52dvh] w-full items-center justify-center p-4 text-center text-sm text-white sm:aspect-video sm:max-h-none">
                {cameraError}
              </div>
            ) : (
              <>
                {/* En el móvil, en vertical: el encuadre alto aprovecha la pantalla */}
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className="aspect-[4/5] max-h-[52dvh] w-full object-cover sm:aspect-video sm:max-h-none"
                />
                {phase !== "reading" && (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-x-6 top-1/2 h-2/5 -translate-y-1/2 rounded-lg border-2 border-dashed border-white/70"
                  />
                )}
              </>
            )}
            {phase === "recording" && (
              <div className="absolute inset-x-0 top-0 flex items-center justify-center gap-2 bg-red-600/90 py-1 text-xs font-medium text-white">
                <RotateCw className="h-3.5 w-3.5 animate-spin" />
                Gira el vial… {taken}/{FRAMES}
              </div>
            )}
            {phase === "reading" && (
              <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/70 text-sm text-white">
                <Loader2 className="h-4 w-4 animate-spin" />
                Leyendo la etiqueta…
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button type="button" className="h-12 flex-1 text-base sm:h-10 sm:text-sm" onClick={record} disabled={busy || !!cameraError}>
              <Camera className="mr-2 h-4 w-4" />
              Empezar
            </Button>
            <Button type="button" variant="outline" className="h-11 sm:h-10" onClick={() => fileRef.current?.click()} disabled={busy}>
              <ImageIcon className="mr-2 h-4 w-4" />
              Usar una foto
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={onPickFile}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Lo leído se rellena en los campos; revisa siempre el lote y la caducidad antes de guardar.
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default ScanVialLabelButton;
