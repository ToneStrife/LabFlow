import React from "react";
import { AlertTriangle, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useSaveSpectrum } from "@/hooks/use-panels";
import { mobileDialogClass } from "@/lib/layout";
import type { ExcelDetector } from "@/lib/panel-excel";
import {
  detectorSource,
  estimateSignature,
  isEstimatedSource,
  parseDetectorSignature,
  parseWavelengthSpectrum,
  wavelengthSource,
  type ImportResult,
} from "@/lib/spectrum-import";
import { cn } from "@/lib/utils";
import { laserHex } from "./panel-colors";

type Mode = "detector" | "wavelength";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fluorochrome: { id: string; name: string } | null;
  detectors: ExcelDetector[];
  cytometerId: string;
  /** Fuente de la firma que ya tiene, si tiene alguna. */
  currentSource: string | null;
  /** Se llama al guardar, con el detector con el que queda el fluorocromo. */
  onSaved?: (detector: string | null) => void;
}

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const PREVIEW = { width: 420, height: 110, left: 4, right: 4, top: 6, bottom: 16 };

const PLACEHOLDER: Record<Mode, string> = {
  detector: "V1;0\nV2;0\n…\nV15;38\nV16;100\n\no la cabecera de detectores y debajo la fila de valores, como el CSV de Cytek.",
  wavelength: "wavelength,excitation,emission\n350,12,0\n351,13,0\n…\n828,0,100",
};

const HELP: Record<Mode, string> = {
  detector:
    "La firma tal cual, un valor por detector: el CSV del visor de Cytek o la exportación del control de referencia de SpectroFlo. Se normaliza al 100 % del pico.",
  wavelength:
    "Espectros de excitación y emisión en nanómetros (FPbase, visor de BD). Se convierten a los detectores del citómetro: es una estimación para diseñar antes de tener el reactivo.",
};

/** Barras de la firma leída, una por detector del citómetro y del color de su láser. */
const SignaturePreview = ({ signature, detectors }: { signature: Record<string, number>; detectors: ExcelDetector[] }) => {
  const { width, height, left, right, top, bottom } = PREVIEW;
  const barWidth = (width - left - right) / Math.max(detectors.length, 1);
  const y = (v: number) => top + (1 - Math.min(100, Math.max(0, v)) / 100) * (height - top - bottom);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full rounded-md border bg-background" role="img" aria-label="Firma leída, por detector">
      {detectors.map((d, i) => {
        const v = signature[d.detector] ?? 0;
        return (
          <g key={d.detector}>
            <rect x={left + i * barWidth + 0.5} y={y(v)} width={Math.max(barWidth - 1, 1)} height={height - bottom - y(v)} fill={laserHex(d.laser_name)}>
              <title>{`${d.detector}: ${v}`}</title>
            </rect>
            {i % 2 === 0 && (
              <text x={left + i * barWidth + barWidth / 2} y={height - 5} textAnchor="middle" className="fill-muted-foreground" fontSize={7}>
                {d.detector}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
};

/** Importa el perfil espectral de un fluorocromo: por detector (medido) o por longitud de onda (estimado). */
const ImportSpectrumDialog = ({ open, onOpenChange, fluorochrome, detectors, cytometerId, currentSource, onSaved }: Props) => {
  const save = useSaveSpectrum();
  const [mode, setMode] = React.useState<Mode>("detector");
  const [text, setText] = React.useState<Record<Mode, string>>({ detector: "", wavelength: "" });
  const [lasers, setLasers] = React.useState<number[]>([]);
  const [fileError, setFileError] = React.useState<string | null>(null);
  const fileInput = React.useRef<HTMLInputElement>(null);

  // Cada apertura empieza en blanco: el diálogo se reutiliza entre fluorocromos.
  const [seenOpen, setSeenOpen] = React.useState(false);
  if (open !== seenOpen) {
    setSeenOpen(open);
    if (open) {
      setMode("detector");
      setText({ detector: "", wavelength: "" });
      setLasers([]);
      setFileError(null);
    }
  }

  const laserOptions = React.useMemo(() => {
    const seen = new Map<number, string>();
    detectors.forEach((d) => seen.set(d.laser_nm, d.laser_name));
    return [...seen.entries()].sort((a, b) => a[0] - b[0]);
  }, [detectors]);

  const spectrum = React.useMemo(
    () => (mode === "wavelength" && text.wavelength.trim() ? parseWavelengthSpectrum(text.wavelength) : null),
    [mode, text.wavelength],
  );
  const needsLasers = spectrum?.ok === true && !spectrum.value.hasExcitation;

  const result: ImportResult | null = React.useMemo(() => {
    if (!text[mode].trim()) return null;
    if (mode === "detector") return parseDetectorSignature(text.detector, detectors, fluorochrome?.name);
    if (!spectrum) return null;
    return spectrum.ok === false ? { ok: false, error: spectrum.error } : estimateSignature(spectrum.value, detectors, lasers);
  }, [mode, text, spectrum, detectors, lasers, fluorochrome?.name]);

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setFileError("El archivo pesa más de 2 MB: no parece un espectro.");
      return;
    }
    try {
      const content = await file.text();
      setFileError(null);
      setText((t) => ({ ...t, [mode]: content }));
    } catch (e) {
      setFileError(e instanceof Error ? e.message : "No se pudo leer el archivo.");
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  // Una estimación nunca pisa una firma medida (Cytek o importada por detector).
  const downgrade = mode === "wavelength" && !!currentSource && !isEstimatedSource(currentSource);
  const canSave = result?.ok === true && !!fluorochrome && !downgrade;

  const submit = () => {
    if (!fluorochrome || !result?.ok || downgrade) return;
    const { signature, excitationLasers, peakDetector } = result.value;
    save.mutate(
      {
        fluorochromeId: fluorochrome.id,
        signature,
        excitationLasers,
        source: mode === "detector" ? detectorSource() : wavelengthSource(),
        peakDetector,
        cytometerId,
      },
      {
        onSuccess: (detector) => {
          onSaved?.(detector);
          onOpenChange(false);
        },
      },
    );
  };

  const replaces = currentSource
    ? isEstimatedSource(currentSource)
      ? "Sustituirá la firma estimada que tiene ahora."
      : `Sustituirá la firma que tiene ahora (${currentSource}).`
    : null;

  return (
    <Dialog open={open} onOpenChange={(o) => !save.isPending && onOpenChange(o)}>
      <DialogContent className={cn(mobileDialogClass, "sm:max-w-2xl")}>
        <DialogHeader>
          <DialogTitle>Perfil espectral de {fluorochrome?.name ?? "…"}</DialogTitle>
          <DialogDescription>
            Con el perfil, el fluorocromo entra en las matrices de similitud y en el índice de complejidad del panel.
          </DialogDescription>
        </DialogHeader>

        <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="detector">Por detector (medido)</TabsTrigger>
            <TabsTrigger value="wavelength">Por longitud de onda (estimado)</TabsTrigger>
          </TabsList>
          {(["detector", "wavelength"] as const).map((m) => (
            <TabsContent key={m} value={m} className="space-y-2">
              <p className="text-xs text-muted-foreground">{HELP[m]}</p>
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor={`spectrum-text-${m}`} className="text-xs">
                  Pega aquí el contenido
                </Label>
                <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => fileInput.current?.click()}>
                  <Upload className="mr-1 h-3.5 w-3.5" />
                  Elegir archivo CSV
                </Button>
              </div>
              <Textarea
                id={`spectrum-text-${m}`}
                className="h-36 font-mono text-xs"
                spellCheck={false}
                placeholder={PLACEHOLDER[m]}
                value={text[m]}
                onChange={(e) => setText((t) => ({ ...t, [m]: e.target.value }))}
              />
            </TabsContent>
          ))}
        </Tabs>
        <input
          ref={fileInput}
          type="file"
          accept=".csv,.txt,.tsv,text/csv,text/plain"
          className="hidden"
          onChange={(e) => void readFile(e.target.files?.[0])}
        />

        {mode === "wavelength" && needsLasers && (
          <fieldset className="space-y-1.5">
            <legend className="text-xs font-medium">El archivo no trae excitación. ¿Qué láseres lo excitan?</legend>
            <div className="flex flex-wrap gap-4">
              {laserOptions.map(([nm, name]) => (
                <label key={nm} className="flex items-center gap-1.5 text-sm">
                  <Checkbox
                    checked={lasers.includes(nm)}
                    onCheckedChange={(c) => setLasers((l) => (c === true ? [...l, nm] : l.filter((x) => x !== nm)))}
                  />
                  {name} ({nm} nm)
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {fileError && (
          <p role="alert" className="text-sm text-destructive">
            {fileError}
          </p>
        )}
        {downgrade && (
          <p role="alert" className="text-sm text-destructive">
            Este fluorocromo ya tiene una firma medida ({currentSource}). Una estimación no puede sustituirla: usa la pestaña «Por detector».
          </p>
        )}
        {result?.ok === false && (
          <p role="alert" className="text-sm text-destructive">
            {result.error}
          </p>
        )}
        {result?.ok && (
          <div className="space-y-2">
            <SignaturePreview signature={result.value.signature} detectors={detectors} />
            <p className="text-sm">
              Pico en <strong>{result.value.peakDetector}</strong>, señal en {Object.keys(result.value.signature).length} detectores
              {result.value.excitationLasers.length > 0 && `, excitado a ${result.value.excitationLasers.join(", ")} nm`}.
            </p>
            {[...result.value.warnings, ...(replaces ? [replaces] : [])].map((w) => (
              <p key={w} className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {w}
              </p>
            ))}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="ghost" disabled={save.isPending} onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button type="button" disabled={!canSave || save.isPending} onClick={submit}>
            {save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            Guardar perfil
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ImportSpectrumDialog;
