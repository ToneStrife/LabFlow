import React from "react";
import { Download, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { runAntibodyImport, type ImportOutcome } from "@/hooks/use-antibodies";
import { useQueryClient } from "@tanstack/react-query";
import { AB_APPLICATIONS, type AbApplication, type AbProduct } from "@/lib/antibodies";
import {
  IMPORT_FIELDS,
  importKey,
  parseCsv,
  parseImport,
  TEMPLATE_EXAMPLES,
  TEMPLATE_HEADERS,
  type ImportResult,
  type ImportRow,
} from "@/lib/antibody-import";
import { mobileDialogClass } from "@/lib/layout";
import { cn } from "@/lib/utils";

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  /** Productos que ya existen en la sede (para no duplicar) */
  existing: AbProduct[];
  sedeId: string | null;
  sedeName: string | null;
  /** Técnica que se pone a las filas que no la traen */
  defaultApplication: AbApplication;
}

const MAX_ROWS = 2000;

/** Valor de una celda de ExcelJS como texto, número o fecha. */
const cellValue = (v: unknown): unknown => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date || typeof v !== "object") return v;
  const o = v as { text?: unknown; result?: unknown; richText?: { text: string }[]; hyperlink?: unknown; error?: unknown };
  if (Array.isArray(o.richText)) return o.richText.map((t) => t.text).join("");
  if (o.result !== undefined) return cellValue(o.result);
  if (o.text !== undefined) return cellValue(o.text);
  return null;
};

const readFile = async (file: File): Promise<{ name: string; table: unknown[][] }[]> => {
  if (/\.(csv|tsv|txt)$/i.test(file.name)) return [{ name: file.name, table: parseCsv(await file.text()) }];
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  return wb.worksheets.map((ws) => {
    const table: unknown[][] = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const cells: unknown[] = [];
      row.eachCell({ includeEmpty: true }, (cell, c) => {
        cells[c - 1] = cellValue(cell.value);
      });
      table[n - 1] = cells;
    });
    return { name: ws.name, table: Array.from(table, (r) => r ?? []) };
  });
};

const downloadTemplate = async () => {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Anticuerpos");
  ws.addRow(TEMPLATE_HEADERS).font = { bold: true };
  TEMPLATE_EXAMPLES.forEach((r) => ws.addRow(r));
  ws.columns.forEach((c) => (c.width = 18));
  ws.views = [{ state: "frozen", ySplit: 1 }];
  const blob = new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "Plantilla de anticuerpos.xlsx";
  a.click();
  URL.revokeObjectURL(url);
};

type RowState = "nuevo" | "existe" | "existe_viales" | "error";

const ImportAntibodiesDialog: React.FC<Props> = ({ open, onOpenChange, existing, sedeId, sedeName, defaultApplication }) => {
  const qc = useQueryClient();
  const [sheets, setSheets] = React.useState<{ name: string; table: unknown[][] }[]>([]);
  const [sheet, setSheet] = React.useState(0);
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [app, setApp] = React.useState<AbApplication>(defaultApplication);
  const [reading, setReading] = React.useState(false);
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const [outcome, setOutcome] = React.useState<ImportOutcome | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setSheets([]);
      setSheet(0);
      setFileName(null);
      setApp(defaultApplication);
      setProgress(null);
      setOutcome(null);
      setError(null);
    }
  }, [open, defaultApplication]);

  const parsed: ImportResult | null = React.useMemo(
    () => (sheets[sheet] ? parseImport(sheets[sheet].table, { applications: [app] }) : null),
    [sheets, sheet, app],
  );
  const existingByKey = React.useMemo(() => new Map(existing.map((p) => [importKey({ ...p, conjugate: p.fluorochromes?.name ?? p.conjugate }), p])), [existing]);

  const stateOf = (r: ImportRow): RowState =>
    r.errors.length > 0 ? "error" : existingByKey.has(importKey(r)) ? (r.units > 0 ? "existe_viales" : "existe") : "nuevo";

  const rows = parsed?.rows ?? [];
  const counts = rows.reduce(
    (acc, r) => {
      acc[stateOf(r)]++;
      return acc;
    },
    { nuevo: 0, existe: 0, existe_viales: 0, error: 0 } as Record<RowState, number>,
  );
  const importable = rows.filter((r) => ["nuevo", "existe_viales"].includes(stateOf(r)));
  const tooMany = rows.length > MAX_ROWS;

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setReading(true);
    setError(null);
    setOutcome(null);
    try {
      const all = await readFile(file);
      // La primera hoja en la que se reconoce una cabecera
      const best = all.findIndex((s) => parseImport(s.table, { applications: [app] }).headerRow >= 0);
      setSheets(all);
      setSheet(Math.max(best, 0));
      setFileName(file.name);
    } catch (e) {
      setError(`No se pudo leer el archivo: ${e instanceof Error ? e.message : "formato no reconocido"}`);
    } finally {
      setReading(false);
    }
  };

  const run = async () => {
    setProgress({ done: 0, total: importable.length });
    setError(null);
    try {
      const res = await runAntibodyImport({
        rows: importable,
        existing: existingByKey,
        sedeId,
        onProgress: (done) => setProgress({ done, total: importable.length }),
      });
      setOutcome(res);
      ["ab_products", "ab_vials", "fluorochromes"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      if (res.failed.length === 0) toast.success(`Importados ${res.products} anticuerpos y ${res.vials} viales.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo importar.");
    } finally {
      setProgress(null);
    }
  };

  const fieldLabel = new Map(IMPORT_FIELDS.map((f) => [f.key, f.label]));
  const busy = reading || progress !== null;

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className={cn(mobileDialogClass, "sm:max-w-4xl")}>
        <DialogHeader>
          <DialogTitle>Importar anticuerpos desde Excel</DialogTitle>
          <DialogDescription>
            Sube un Excel o un CSV con una fila por anticuerpo. Se reconocen las columnas por su nombre y puedes revisar todo antes
            de guardar. {sedeName ? `Se añaden a la sede ${sedeName}.` : "Se añaden a todo el laboratorio (no hay una sede elegida)."}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label className="text-xs">Archivo</Label>
            <div>
              <Button asChild variant="outline" disabled={busy}>
                <label className="cursor-pointer">
                  {reading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
                  {fileName ?? "Elegir archivo…"}
                  <input type="file" accept=".xlsx,.csv,.tsv,.txt" className="sr-only" disabled={busy} onChange={(e) => onFile(e.target.files?.[0])} />
                </label>
              </Button>
            </div>
          </div>
          {sheets.length > 1 && (
            <div className="space-y-1">
              <Label className="text-xs">Hoja</Label>
              <Select value={String(sheet)} onValueChange={(v) => setSheet(Number(v))}>
                <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {sheets.map((s, i) => (
                    <SelectItem key={i} value={String(i)}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1">
            <Label className="text-xs">Técnica si la fila no la trae</Label>
            <Select value={app} onValueChange={(v) => setApp(v as AbApplication)}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                {AB_APPLICATIONS.map((a) => (
                  <SelectItem key={a.id} value={a.id}>{a.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button variant="ghost" size="sm" className="ml-auto" onClick={downloadTemplate}>
            <Download className="mr-1 h-4 w-4" /> Plantilla
          </Button>
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}

        {!parsed && !error && (
          <p className="flex items-center gap-2 rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            <FileSpreadsheet className="h-5 w-5 shrink-0" />
            Columnas que se reconocen: {IMPORT_FIELDS.filter((f) => f.key !== "host_target").map((f) => f.label).join(", ")}. Solo es
            obligatorio el marcador. Si la fila trae lote, caducidad o ubicación, se crea también el vial.
          </p>
        )}

        {parsed && parsed.headerRow < 0 && (
          <p className="text-sm text-destructive">
            No encuentro la fila de cabeceras en esta hoja. Hace falta una columna «Marcador» (o Marker, Antígeno, Target…) y al menos
            otra reconocible. Descarga la plantilla para ver el formato.
          </p>
        )}

        {parsed && parsed.headerRow >= 0 && (
          <>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {(Object.keys(parsed.mapping) as (keyof typeof parsed.mapping)[]).map((k) => (
                <Badge key={k} variant="secondary">
                  {String(sheets[sheet].table[parsed.headerRow][parsed.mapping[k]!] ?? "")} → {fieldLabel.get(k)}
                </Badge>
              ))}
              {parsed.ignored.length > 0 && (
                <span className="self-center text-muted-foreground">Se ignoran: {parsed.ignored.join(", ")}</span>
              )}
            </div>
            <div className="flex flex-wrap gap-2 text-sm">
              <Badge className="bg-emerald-600 hover:bg-emerald-600">{counts.nuevo} nuevos</Badge>
              {counts.existe_viales > 0 && <Badge variant="secondary">{counts.existe_viales} ya existen: solo se añaden sus viales</Badge>}
              {counts.existe > 0 && <Badge variant="outline">{counts.existe} ya existen: se saltan</Badge>}
              {counts.error > 0 && <Badge variant="destructive">{counts.error} con errores: se saltan</Badge>}
            </div>
            {tooMany && <p className="text-sm text-destructive">El archivo tiene más de {MAX_ROWS} filas: divídelo en varios.</p>}

            <div className="max-h-[40vh] overflow-auto rounded-md border">
              <table className="w-full min-w-[820px] text-xs">
                <thead className="sticky top-0 bg-card text-left text-muted-foreground">
                  <tr className="border-b">
                    <th className="p-1.5">Fila</th><th className="p-1.5">Marcador</th><th className="p-1.5">Conjugado</th>
                    <th className="p-1.5">Clon</th><th className="p-1.5">Especie</th><th className="p-1.5">Técnicas</th>
                    <th className="p-1.5">Caja</th><th className="p-1.5">Casa / ref.</th><th className="p-1.5">Vial</th><th className="p-1.5">Resultado</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, 200).map((r) => {
                    const st = stateOf(r);
                    return (
                      <tr key={r.line} className={cn("border-b align-top", st === "error" && "bg-red-50 dark:bg-red-950/40", st === "existe" && "text-muted-foreground")}>
                        <td className="p-1.5 tabular-nums">{r.line}</td>
                        <td className="p-1.5 font-medium">{r.marker || "—"}</td>
                        <td className="p-1.5">{r.conjugate ?? "—"}</td>
                        <td className="p-1.5">{r.clone ?? "—"}</td>
                        <td className="p-1.5">{r.reactivity.join(", ") || "—"}</td>
                        <td className="p-1.5">{r.applications.map((a) => AB_APPLICATIONS.find((x) => x.id === a)?.short).join(", ")}</td>
                        <td className="p-1.5">{r.box ?? "—"}</td>
                        <td className="p-1.5">{[r.vendor_name, r.catalog_number].filter(Boolean).join(" ") || "—"}</td>
                        <td className="p-1.5">
                          {r.units > 0 ? `${r.units} · ${[r.lot, r.expires_at].filter(Boolean).join(" · ") || "sin lote"}` : "—"}
                        </td>
                        <td className="p-1.5">
                          {st === "nuevo" && "Nuevo"}
                          {st === "existe" && "Ya existe"}
                          {st === "existe_viales" && "Ya existe: + viales"}
                          {r.errors.map((e) => <div key={e} className="text-destructive">{e}</div>)}
                          {r.warnings.map((w) => <div key={w} className="text-amber-700 dark:text-amber-300">{w}</div>)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {rows.length > 200 && <p className="text-xs text-muted-foreground">Se muestran las 200 primeras filas de {rows.length}.</p>}
          </>
        )}

        {outcome && (
          <div className="rounded-md border p-3 text-sm">
            <p>
              Importados {outcome.products} anticuerpos y {outcome.vials} viales.
              {outcome.failed.length > 0 && ` ${outcome.failed.length} filas han fallado:`}
            </p>
            {outcome.failed.slice(0, 20).map((f) => (
              <p key={f.line} className="text-destructive">Fila {f.line}: {f.message}</p>
            ))}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {outcome ? "Cerrar" : "Cancelar"}
          </Button>
          {!outcome && (
            <Button onClick={run} disabled={busy || importable.length === 0 || tooMany}>
              {progress ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
              {progress ? `Importando ${progress.done} de ${progress.total}…` : `Importar ${importable.length}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ImportAntibodiesDialog;
