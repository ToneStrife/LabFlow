import React from "react";
import { AlertTriangle, FileUp, Loader2, PackagePlus, Pencil, PlusCircle, Search, ShoppingCart, Trash2 } from "lucide-react";
import AntibodyCards from "@/components/antibodies/AntibodyCards";
import ArrivalSuggestions from "@/components/antibodies/ArrivalSuggestions";
import FlagBadge from "@/components/antibodies/FlagBadge";
import VialCards from "@/components/antibodies/VialCards";
import ImportAntibodiesDialog from "@/components/antibodies/ImportAntibodiesDialog";
import ErrorState from "@/components/ErrorState";
import ReorderDialog from "@/components/ReorderDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import ListPagination from "@/components/ListPagination";
import { useSedeActiva } from "@/components/SedeContextProvider";
import ScanVialLabelButton from "@/components/antibodies/ScanVialLabelButton";
import { useLabsCatalog } from "@/components/LabsCatalogProvider";
import { formatEuros } from "@/lib/format";
import { supabase } from "@/integrations/supabase/client";
import { useIgnoredArrivals, useReceivedLines, useRegisterArrivalVials } from "@/hooks/use-antibody-arrivals";
import { findArrivals, type Arrival } from "@/lib/antibody-arrivals";
import { useCan } from "@/hooks/use-permissions";
import { useClientPagination } from "@/hooks/use-client-pagination";
import {
  resolveOrCreateFluorochrome,
  useAbLastPrices,
  useAbMarkerAliases,
  useAbProducts,
  useAbVials,
  useDeleteAbProduct,
  useDeleteAbVial,
  useDetectorFluorochromes,
  useFluorochromes,
  useSaveAbProduct,
  useSaveAbVial,
} from "@/hooks/use-antibodies";
import type { InventoryItem } from "@/hooks/use-inventory";
import { KNOWN_SPECIES, parseSpeciesList } from "@/lib/antibody-import";
import {
  AB_APPLICATIONS,
  abConjugate,
  abLabel,
  inSede,
  daysToExpiry,
  fecha,
  formatDilution,
  parseDilution,
  productMatches,
  STOCK_FLAG_LABEL,
  summarizeStock,
  VIAL_STATUS_LABEL,
  vialFlag,
  type AbApplication,
  type AbProduct,
  type AbVial,
  type StockFlag,
  type VialStatus,
} from "@/lib/antibodies";
import { mobileDialogClass, pageContainerClass, pageDescriptionClass, pageHeaderClass, pageTitleClass } from "@/lib/layout";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------- producto
interface ProductDraft {
  marker: string;
  fluorochrome: string;
  clone: string;
  applications: AbApplication[];
  reactivity: string;
  host_species: string;
  box: string;
  sede_id: string | null;
  host_target: string;
  isotype: string;
  vendor_name: string;
  catalog_number: string;
  format: string;
  working_dilution: string;
  titrated_on: string;
  titrated_by: string;
  notes: string;
}

const emptyDraft: ProductDraft = {
  marker: "", fluorochrome: "", clone: "", applications: ["flow"], reactivity: "", host_species: "", box: "", sede_id: null, host_target: "", isotype: "", vendor_name: "",
  catalog_number: "", format: "", working_dilution: "", titrated_on: "", titrated_by: "", notes: "",
};

const draftOf = (p?: AbProduct): ProductDraft =>
  p
    ? {
        marker: p.marker,
        fluorochrome: abConjugate(p) ?? "",
        clone: p.clone ?? "",
        applications: p.applications ?? ["flow"],
        reactivity: (p.reactivity ?? []).join(", "),
        host_species: p.host_species ?? "",
        box: p.box ?? "",
        sede_id: p.sede_id,
        host_target: p.host_target ?? "",
        isotype: p.isotype ?? "",
        vendor_name: p.vendor_name ?? "",
        catalog_number: p.catalog_number ?? "",
        format: p.format ?? "",
        working_dilution: p.working_dilution ? `1:${p.working_dilution}` : "",
        titrated_on: p.titrated_on ?? "",
        titrated_by: p.titrated_by ?? "",
        notes: p.notes ?? "",
      }
    : emptyDraft;

const Field = ({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) => (
  <div className={cn("space-y-1", className)}>
    <Label className="text-xs">{label}</Label>
    {children}
  </div>
);

const ProductDialog: React.FC<{
  open: boolean;
  onOpenChange: (o: boolean) => void;
  product?: AbProduct;
  /** Para un anticuerpo nuevo: técnica de la pestaña abierta y sede activa */
  defaults: { application: AbApplication; sedeId: string | null };
  /** Para un anticuerpo nuevo: datos ya conocidos (p. ej. de un pedido recibido) */
  prefill?: Partial<ProductDraft>;
}> = ({ open, onOpenChange, product, defaults, prefill }) => {
  const { sedes } = useLabsCatalog();
  const save = useSaveAbProduct();
  const { data: fluors } = useFluorochromes();
  const [d, setD] = React.useState<ProductDraft>(emptyDraft);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setD(
        product
          ? draftOf(product)
          : { ...emptyDraft, applications: [defaults.application], sede_id: defaults.sedeId, ...prefill },
      );
      setErr(null);
    }
  }, [open, product, defaults.application, defaults.sedeId, prefill]);

  const set = (k: Exclude<keyof ProductDraft, "applications" | "sede_id">) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setD((x) => ({ ...x, [k]: e.target.value }));

  const submit = async () => {
    if (!d.marker.trim()) return setErr("El marcador es obligatorio.");
    const dil = parseDilution(d.working_dilution);
    if (dil === undefined) return setErr("Dilución no válida. Usa 1:50 o 50.");
    if (d.applications.length === 0) return setErr("Marca al menos una técnica.");
    setErr(null);
    setBusy(true);
    try {
      // El conjugado es un fluorocromo si ya está en el catálogo. En citometría, si no está, se crea;
      // para las demás técnicas (HRP, biotina…) se guarda como texto.
      const conj = d.fluorochrome.trim();
      let fluorochrome_id: string | null = null;
      if (conj) {
        const { data: known, error } = await supabase.rpc("ab_fluorochrome_id", { p: conj });
        if (error) throw new Error(error.message);
        fluorochrome_id = (known as string | null) ?? (d.applications.includes("flow") ? await resolveOrCreateFluorochrome(conj) : null);
      }
      const nn = (s: string) => s.trim() || null;
      await save.mutateAsync({
        id: product?.id,
        data: {
          lab_id: product?.lab_id ?? null,
          sede_id: d.sede_id,
          marker: d.marker.trim(),
          fluorochrome_id,
          conjugate: fluorochrome_id ? null : conj || null,
          applications: d.applications,
          reactivity: parseSpeciesList(d.reactivity),
          host_species: nn(d.host_species),
          box: nn(d.box),
          clone: nn(d.clone),
          host_target: nn(d.host_target),
          isotype: nn(d.isotype),
          vendor_name: nn(d.vendor_name),
          catalog_number: nn(d.catalog_number),
          format: nn(d.format),
          working_dilution: dil,
          titrated_on: nn(d.titrated_on),
          titrated_by: nn(d.titrated_by),
          notes: nn(d.notes),
        },
      });
      onOpenChange(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(mobileDialogClass, "sm:max-w-2xl")}>
        <DialogHeader>
          <DialogTitle>{product ? "Editar anticuerpo" : "Nuevo anticuerpo"}</DialogTitle>
          <DialogDescription>Referencia comercial. El stock físico se registra con los viales.</DialogDescription>
        </DialogHeader>
        <Field label="Técnicas *">
          <div className="flex flex-wrap gap-1.5">
            {AB_APPLICATIONS.map((a) => {
              const on = d.applications.includes(a.id);
              return (
                <Button
                  key={a.id}
                  type="button"
                  size="sm"
                  variant={on ? "default" : "outline"}
                  aria-pressed={on}
                  className="h-7 px-2 text-xs"
                  title={a.label}
                  onClick={() => setD((x) => ({ ...x, applications: on ? x.applications.filter((y) => y !== a.id) : [...x.applications, a.id] }))}
                >
                  {a.short}
                </Button>
              );
            })}
          </div>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Marcador *"><Input value={d.marker} onChange={set("marker")} placeholder="CD19, CXCR3…" /></Field>
          <Field label="Fluorocromo o conjugado">
            <Input value={d.fluorochrome} onChange={set("fluorochrome")} list="ab-fluor-list" placeholder="BV421, HRP, biotina, sin conjugar…" />
            <datalist id="ab-fluor-list">{fluors?.map((f) => <option key={f.id} value={f.name} />)}</datalist>
          </Field>
          <Field label="Clon"><Input value={d.clone} onChange={set("clone")} /></Field>
          <Field label="Especie con la que reacciona">
            <Input value={d.reactivity} onChange={set("reactivity")} list="ab-species-list" placeholder="Humano, Ratón…" />
            <datalist id="ab-species-list">{KNOWN_SPECIES.map((s) => <option key={s} value={s} />)}</datalist>
          </Field>
          <Field label="Hecho en (huésped)"><Input value={d.host_species} onChange={set("host_species")} list="ab-species-list" placeholder="Ratón, Conejo…" /></Field>
          <Field label="Caja"><Input value={d.box} onChange={set("box")} placeholder="Caja 3, Caja WB secundarios…" /></Field>
          <Field label="Sede">
            <Select value={d.sede_id ?? "__lab__"} onValueChange={(v) => setD((x) => ({ ...x, sede_id: v === "__lab__" ? null : v }))}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__lab__">Todo el laboratorio</SelectItem>
                {sedes.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Isotipo"><Input value={d.isotype} onChange={set("isotype")} /></Field>
          <Field label="Casa comercial"><Input value={d.vendor_name} onChange={set("vendor_name")} /></Field>
          <Field label="Referencia"><Input value={d.catalog_number} onChange={set("catalog_number")} /></Field>
          <Field label="Formato"><Input value={d.format} onChange={set("format")} placeholder="100 tests, 50 µg" /></Field>
          <Field label="Dilución de trabajo"><Input value={d.working_dilution} onChange={set("working_dilution")} placeholder="1:50" /></Field>
          <Field label="Titulado el"><Input type="date" value={d.titrated_on} onChange={set("titrated_on")} /></Field>
          <Field label="Titulado por"><Input value={d.titrated_by} onChange={set("titrated_by")} /></Field>
          <Field label="Notas" className="sm:col-span-2"><Textarea value={d.notes} onChange={set("notes")} rows={2} /></Field>
        </div>
        {err && <p className="text-sm text-destructive">{err}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button onClick={submit} disabled={busy}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Guardar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

// ------------------------------------------------------------------- viales
const VialsDialog: React.FC<{
  product: AbProduct | null;
  vials: AbVial[];
  onOpenChange: (o: boolean) => void;
  canManage: boolean;
}> = ({ product, vials, onOpenChange, canManage }) => {
  const { sedeActiva } = useSedeActiva();
  const saveVial = useSaveAbVial();
  const delVial = useDeleteAbVial();
  const [form, setForm] = React.useState({ lot: "", received_at: "", expires_at: "", location: "", status: "sealed" as VialStatus });
  const today = new Date().toISOString().slice(0, 10);

  React.useEffect(() => {
    // La ubicación del vial empieza siendo la caja del anticuerpo
    if (product) setForm({ lot: "", received_at: today, expires_at: "", location: product.box ?? "", status: "sealed" });
  }, [product?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!product) return null;
  const mine = vials.filter((v) => v.product_id === product.id);

  const add = () =>
    saveVial.mutate({
      data: {
        product_id: product.id,
        sede_id: sedeActiva,
        lot: form.lot.trim() || null,
        received_at: form.received_at || null,
        expires_at: form.expires_at || null,
        location: form.location.trim() || null,
        status: form.status,
      },
    });

  const scanIntoVial = (v: AbVial, { lot, expiresAt }: { lot: string | null; expiresAt: string | null }) => {
    const leido = [lot && `lote ${lot}`, expiresAt && `caducidad ${fecha(expiresAt)}`].filter(Boolean).join(" y ");
    if (!leido || !window.confirm(`¿Guardar en este vial ${leido}?`)) return;
    saveVial.mutate({ id: v.id, data: { ...(lot ? { lot } : {}), ...(expiresAt ? { expires_at: expiresAt } : {}) } });
  };
  const removeVial = (v: AbVial) => {
    if (window.confirm(`¿Eliminar el vial${v.lot ? ` ${v.lot}` : ""} de ${abLabel(product)}?`)) delVial.mutate(v.id);
  };
  const fillFromScan = ({ lot, expiresAt }: { lot: string | null; expiresAt: string | null }) =>
    setForm((f) => ({ ...f, lot: lot ?? f.lot, expires_at: expiresAt ?? f.expires_at }));

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className={cn(mobileDialogClass, "sm:max-w-3xl")}>
        <DialogHeader>
          <DialogTitle>Viales · {abLabel(product)}</DialogTitle>
          <DialogDescription>Lote, caducidad y estado de cada vial físico.</DialogDescription>
        </DialogHeader>

        <div className="sm:hidden">
          <VialCards
            vials={mine}
            canManage={canManage}
            onScan={scanIntoVial}
            onStatus={(v, status) => saveVial.mutate({ id: v.id, data: { status } })}
            onDelete={removeVial}
          />
        </div>

        <div className="hidden overflow-x-auto rounded-md border sm:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Lote</TableHead><TableHead>Recibido</TableHead><TableHead>Caduca</TableHead>
                <TableHead>Ubicación</TableHead><TableHead>Estado</TableHead><TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {mine.length === 0 && (
                <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">Sin viales registrados.</TableCell></TableRow>
              )}
              {mine.map((v) => {
                const flag = vialFlag(v);
                const dd = daysToExpiry(v.expires_at);
                return (
                  <TableRow key={v.id}>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        {v.lot ?? "—"}
                        {canManage && (
                          <ScanVialLabelButton
                            size="icon"
                            label="Leer lote y caducidad de este vial"
                            onRead={(data) => scanIntoVial(v, data)}
                          />
                        )}
                      </div>
                    </TableCell>
                    <TableCell>{fecha(v.received_at)}</TableCell>
                    <TableCell>
                      {fecha(v.expires_at)}
                      {dd !== null && dd < 0 && <span className="ml-1 text-xs text-destructive">caducado</span>}
                    </TableCell>
                    <TableCell>{v.location ?? "—"}</TableCell>
                    <TableCell>
                      {canManage ? (
                        <Select value={v.status} onValueChange={(s) => saveVial.mutate({ id: v.id, data: { status: s as VialStatus } })}>
                          <SelectTrigger className="h-8 w-36"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {(Object.keys(VIAL_STATUS_LABEL) as VialStatus[]).map((s) => (
                              <SelectItem key={s} value={s}>{VIAL_STATUS_LABEL[s]}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        VIAL_STATUS_LABEL[v.status]
                      )}
                      {(flag === "caducado" || flag === "caduca_pronto") && <div className="mt-1"><FlagBadge flag={flag} /></div>}
                    </TableCell>
                    <TableCell className="text-right">
                      {canManage && (
                        <Button variant="ghost" size="icon" aria-label="Eliminar vial" onClick={() => removeVial(v)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>

        {canManage && (
          <div className="grid gap-2 rounded-md border p-3 sm:grid-cols-2 md:grid-cols-5 [&>*]:min-w-0">
            <p className="text-sm font-medium sm:hidden">Añadir un vial</p>
            <div className="sm:hidden">
              <ScanVialLabelButton size="block" label="Escanear la etiqueta del vial" onRead={fillFromScan} />
            </div>
            <Field label="Lote">
              <div className="flex gap-1">
                <Input value={form.lot} onChange={(e) => setForm({ ...form, lot: e.target.value })} />
                <div className="hidden sm:block">
                  <ScanVialLabelButton size="icon" label="Leer lote y caducidad del vial" onRead={fillFromScan} />
                </div>
              </div>
            </Field>
            <Field label="Recibido"><Input type="date" value={form.received_at} onChange={(e) => setForm({ ...form, received_at: e.target.value })} /></Field>
            <Field label="Caducidad"><Input type="date" value={form.expires_at} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} /></Field>
            <Field label="Ubicación"><Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Nevera 2, caja 3" /></Field>
            <div className="flex items-end">
              <Button className="h-11 w-full sm:h-10" onClick={add} disabled={saveVial.isPending}>
                <PackagePlus className="mr-2 h-4 w-4" />Añadir vial
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

// ------------------------------------------------------------------- página
type FlagFilter = "all" | "avisos" | StockFlag;
type AppTab = "all" | AbApplication;

const Antibodies = () => {
  const { can } = useCan();
  const canManage = can("antibodies.manage");
  const { sedeActiva } = useSedeActiva();
  const products = useAbProducts();
  const vials = useAbVials();
  const aliases = useAbMarkerAliases();
  const detectors = useDetectorFluorochromes();
  const lastPrices = useAbLastPrices();
  const delProduct = useDeleteAbProduct();

  const [q, setQ] = React.useState("");
  const [flagFilter, setFlagFilter] = React.useState<FlagFilter>("all");
  const [tab, setTab] = React.useState<AppTab>("all");
  const [species, setSpecies] = React.useState<string>("all");
  const [importOpen, setImportOpen] = React.useState(false);
  const { sedes } = useLabsCatalog();
  const [selected, setSelected] = React.useState<string[]>([]);
  const [editing, setEditing] = React.useState<AbProduct | undefined>();
  const [productOpen, setProductOpen] = React.useState(false);
  const [vialsFor, setVialsFor] = React.useState<string | null>(null);
  const [reorderOpen, setReorderOpen] = React.useState(false);
  // Anticuerpos recibidos en pedidos que aún no están aquí
  const [prefill, setPrefill] = React.useState<Partial<ProductDraft> | undefined>();
  const fluors = useFluorochromes();
  const receivedLines = useReceivedLines(canManage);
  const { ignored, ignore, restoreAll } = useIgnoredArrivals();
  const registerVials = useRegisterArrivalVials();

  const detectorByFluor = React.useMemo(
    () => new Map((detectors.data ?? []).map((d) => [d.fluorochrome_id, d.detector])),
    [detectors.data],
  );

  const vialsInScope = React.useMemo(
    () => (vials.data ?? []).filter((v) => !sedeActiva || v.sede_id === sedeActiva || v.sede_id === null),
    [vials.data, sedeActiva],
  );
  const vialsByProduct = React.useMemo(() => {
    const m = new Map<string, AbVial[]>();
    vialsInScope.forEach((v) => m.set(v.product_id, [...(m.get(v.product_id) ?? []), v]));
    return m;
  }, [vialsInScope]);

  // Anticuerpos de la sede elegida (y los que son de todo el laboratorio)
  const inScope = React.useMemo(() => (products.data ?? []).filter((p) => inSede(p, sedeActiva)), [products.data, sedeActiva]);
  const countByApp = React.useMemo(() => {
    const m = new Map<AbApplication, number>();
    for (const p of inScope) for (const a of p.applications ?? []) m.set(a, (m.get(a) ?? 0) + 1);
    return m;
  }, [inScope]);
  const speciesOptions = React.useMemo(
    () => [...new Set(inScope.flatMap((p) => p.reactivity ?? []))].sort((a, b) => a.localeCompare(b, "es")),
    [inScope],
  );

  const rows = React.useMemo(() => {
    const ctx = { aliases: aliases.data ?? [], detectorByFluor };
    return inScope
      .map((p) => ({ p, stock: summarizeStock(vialsByProduct.get(p.id) ?? []) }))
      .filter(({ p, stock }) => {
        if (tab !== "all" && !(p.applications ?? []).includes(tab)) return false;
        if (species !== "all" && !(p.reactivity ?? []).includes(species)) return false;
        if (!productMatches(p, q, ctx)) return false;
        if (flagFilter === "all") return true;
        if (flagFilter === "avisos") return stock.flags.some((f) => f !== "ok" && f !== "sin_vial");
        return stock.flags.includes(flagFilter);
      });
  }, [inScope, aliases.data, detectorByFluor, vialsByProduct, q, flagFilter, tab, species]);

  const pagination = useClientPagination(rows, { initialPageSize: 25, resetKey: `${q}|${flagFilter}|${tab}|${species}|${sedeActiva ?? "all"}` });

  const avisosCount = React.useMemo(
    () =>
      inScope.filter((p) =>
        summarizeStock(vialsByProduct.get(p.id) ?? []).flags.some((f) => f !== "ok" && f !== "sin_vial"),
      ).length,
    [inScope, vialsByProduct],
  );

  const arrivals = React.useMemo(
    () =>
      findArrivals({
        lines: receivedLines.data ?? [],
        products: products.data ?? [],
        vials: vials.data ?? [],
        fluors: fluors.data ?? [],
        ignored,
        sedeActiva,
      }),
    [receivedLines.data, products.data, vials.data, fluors.data, ignored, sedeActiva],
  );
  const addFromArrival = ({ line, guess }: Arrival) => {
    setEditing(undefined);
    setPrefill({
      marker: guess.marker,
      fluorochrome: guess.fluorochrome,
      clone: guess.clone,
      vendor_name: line.brand?.trim() ?? "",
      catalog_number: line.catalog_number ?? "",
      format: line.format ?? "",
      notes: line.product_name,
      ...(guess.application ? { applications: [guess.application] } : {}),
    });
    setProductOpen(true);
  };
  const registerFromArrival = (arrival: Arrival) => {
    const n = arrival.line.quantity;
    const que = arrival.product ? abLabel(arrival.product) : arrival.line.product_name;
    if (!window.confirm(`¿Registrar ${n === 1 ? "1 vial" : `${n} viales`} de ${que}?`)) return;
    registerVials.mutate(
      { arrival, sedeId: sedeActiva },
      { onSuccess: () => arrival.product && setVialsFor(arrival.product.id) },
    );
  };

  const reorderItems: InventoryItem[] = (products.data ?? [])
    .filter((p) => selected.includes(p.id))
    .map((p) => ({
      id: p.id,
      product_name: abLabel(p),
      catalog_number: p.catalog_number ?? "",
      brand: p.vendor_name,
      quantity: 0,
      unit_price: lastPrices.data?.get(p.id)?.unit_price ?? null,
      format: p.format,
      location: null,
      sede_id: sedeActiva,
      added_at: p.created_at,
      last_updated: p.updated_at,
    }));

  if (products.isLoading || vials.isLoading) {
    return (
      <div className="flex items-center justify-center p-6">
        <Loader2 className="mr-2 h-8 w-8 animate-spin" /> Cargando anticuerpos…
      </div>
    );
  }
  const error = products.error ?? vials.error;
  if (error) return <ErrorState que="los anticuerpos" error={error} />;

  const vialsProduct = (products.data ?? []).find((p) => p.id === vialsFor) ?? null;
  // El detector solo tiene sentido en citometría
  const showDetector = tab === "all" || tab === "flow";
  const emptyText = inScope.length
    ? "Ningún anticuerpo coincide."
    : "Aún no hay anticuerpos en esta sede. Añade el primero o importa un Excel.";
  const toggleSelected = (id: string, checked: boolean) =>
    setSelected((s) => (checked ? [...s.filter((x) => x !== id), id] : s.filter((x) => x !== id)));
  const editProduct = (p: AbProduct) => { setEditing(p); setProductOpen(true); };
  const confirmDelete = (p: AbProduct) => {
    if (window.confirm(`¿Eliminar ${abLabel(p)} y todos sus viales?`)) delProduct.mutate(p.id);
  };

  return (
    <div className={pageContainerClass}>
      <div className={cn(pageHeaderClass, "items-center")}>
        <div>
          <h1 className={pageTitleClass}>Anticuerpos</h1>
          <p className={pageDescriptionClass}>
            Por técnica y por sede, con sus viales (lote, caducidad, estado). Separado del inventario general y de CryoVault.
          </p>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <FileUp className="mr-2 h-4 w-4" /> Importar Excel
            </Button>
            <Button onClick={() => { setEditing(undefined); setPrefill(undefined); setProductOpen(true); }}>
              <PlusCircle className="mr-2 h-4 w-4" /> Nuevo anticuerpo
            </Button>
          </div>
        )}
      </div>

      {canManage && (
        <ArrivalSuggestions
          arrivals={arrivals}
          canManage={canManage}
          busyId={registerVials.isPending ? registerVials.variables?.arrival.line.id ?? null : null}
          ignoredCount={ignored.size}
          onAddProduct={addFromArrival}
          onRegisterVials={registerFromArrival}
          onIgnore={(a) => ignore(a.line.id)}
          onRestoreIgnored={restoreAll}
        />
      )}

      <div role="tablist" aria-label="Técnica" className="flex gap-1 overflow-x-auto border-b">
        {([{ id: "all" as AppTab, short: "Todos", label: "Todas las técnicas" }, ...AB_APPLICATIONS] as { id: AppTab; short: string; label: string }[]).map((a) => {
          const n = a.id === "all" ? inScope.length : countByApp.get(a.id) ?? 0;
          return (
            <button
              key={a.id}
              type="button"
              role="tab"
              aria-selected={tab === a.id}
              title={a.label}
              onClick={() => setTab(a.id)}
              className={cn(
                "whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary",
                tab === a.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {a.short} <span className="text-xs opacity-70">{n}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative w-full sm:w-auto sm:min-w-[16rem] sm:max-w-md sm:flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-9 pl-9" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Marcador, conjugado, clon, especie, caja, casa, referencia o detector…" />
        </div>
        <Select value={species} onValueChange={setSpecies}>
          <SelectTrigger className="h-9 w-full sm:w-44" aria-label="Especie"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas las especies</SelectItem>
            {speciesOptions.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={flagFilter} onValueChange={(v) => setFlagFilter(v as FlagFilter)}>
          <SelectTrigger className="h-9 w-full sm:w-52"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos</SelectItem>
            <SelectItem value="avisos">Con avisos ({avisosCount})</SelectItem>
            {(["agotado", "caducado", "caduca_pronto", "por_acabarse", "sin_vial", "ok"] as StockFlag[]).map((f) => (
              <SelectItem key={f} value={f}>{STOCK_FLAG_LABEL[f]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button size="sm" className="sm:ml-auto" disabled={selected.length === 0} onClick={() => setReorderOpen(true)}>
          <ShoppingCart className="mr-2 h-4 w-4" />Pedir de nuevo{selected.length > 0 ? ` (${selected.length})` : ""}
        </Button>
      </div>

      {avisosCount > 0 && flagFilter === "all" && (
        <button type="button" onClick={() => setFlagFilter("avisos")}
          className="flex items-center gap-2 rounded-md border border-amber-300 text-left bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {avisosCount} anticuerpo{avisosCount === 1 ? "" : "s"} con avisos (caducados, a punto de caducar, por acabarse o agotados).
        </button>
      )}

      <div className="overflow-x-auto rounded-md border bg-card">
        <div className="lg:hidden">
          <AntibodyCards
            rows={pagination.pageItems}
            emptyText={emptyText}
            canManage={canManage}
            showApplications={tab === "all"}
            detectorOf={(p) => (showDetector && p.fluorochrome_id ? detectorByFluor.get(p.fluorochrome_id) ?? null : null)}
            selected={selected}
            onToggle={toggleSelected}
            onVials={(p) => setVialsFor(p.id)}
            onEdit={editProduct}
            onDelete={confirmDelete}
          />
        </div>
        <Table className="hidden lg:table">
          <TableHeader>
            <TableRow>
              <TableHead className="w-8" />
              <TableHead>Marcador</TableHead>
              <TableHead>Conjugado</TableHead>
              {showDetector && <TableHead>Detector</TableHead>}
              <TableHead>Clon</TableHead>
              <TableHead>Especie</TableHead>
              <TableHead>Caja</TableHead>
              <TableHead>Casa / ref.</TableHead>
              <TableHead>Dilución</TableHead>
              <TableHead>Último precio</TableHead>
              <TableHead>Viales</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {pagination.pageItems.length === 0 && (
              <TableRow><TableCell colSpan={13} className="py-8 text-center text-muted-foreground">
                {emptyText}
              </TableCell></TableRow>
            )}
            {pagination.pageItems.map(({ p, stock }) => (
              <TableRow key={p.id}>
                <TableCell>
                  <Checkbox checked={selected.includes(p.id)}
                    onCheckedChange={(c) => toggleSelected(p.id, c === true)}
                    aria-label={`Seleccionar ${abLabel(p)}`} />
                </TableCell>
                <TableCell className="font-medium">
                  {p.marker}
                  {tab === "all" && (
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {(p.applications ?? []).map((a) => (
                        <Badge key={a} variant="secondary" className="px-1 py-0 text-[10px] font-normal">
                          {AB_APPLICATIONS.find((x) => x.id === a)?.short ?? a}
                        </Badge>
                      ))}
                    </div>
                  )}
                </TableCell>
                <TableCell>{abConjugate(p) ?? "—"}</TableCell>
                {showDetector && <TableCell>{(p.fluorochrome_id && detectorByFluor.get(p.fluorochrome_id)) || "—"}</TableCell>}
                <TableCell>{p.clone ?? "—"}</TableCell>
                <TableCell className="text-xs">
                  {(p.reactivity ?? []).join(", ") || "—"}
                  {p.host_species && <div className="text-muted-foreground">hecho en {p.host_species.toLowerCase()}</div>}
                </TableCell>
                <TableCell>{p.box ?? "—"}</TableCell>
                <TableCell className="text-xs">
                  {p.vendor_name ?? "—"}<div className="text-muted-foreground">{p.catalog_number}</div>
                </TableCell>
                <TableCell>{formatDilution(p.working_dilution)}</TableCell>
                <TableCell className="text-xs">
                  {lastPrices.data?.get(p.id) ? (
                    <>
                      {formatEuros(lastPrices.data.get(p.id)!.unit_price)}
                      <div className="text-muted-foreground">{fecha(lastPrices.data.get(p.id)!.price_date)}</div>
                    </>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell>{stock.vialsLive.length}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">{stock.flags.map((f) => <FlagBadge key={f} flag={f} />)}</div>
                </TableCell>
                <TableCell className="whitespace-nowrap text-right">
                  <Button variant="outline" size="sm" onClick={() => setVialsFor(p.id)}>Viales</Button>
                  {canManage && (
                    <>
                      <Button variant="ghost" size="icon" aria-label="Editar" onClick={() => editProduct(p)}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label="Eliminar"
                        onClick={() => confirmDelete(p)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <ListPagination
          page={pagination.page}
          pageCount={pagination.pageCount}
          pageSize={pagination.pageSize}
          onPageChange={pagination.setPage}
          onPageSizeChange={pagination.setPageSize}
          from={pagination.from}
          to={pagination.to}
          total={pagination.total}
          noun={pagination.total === 1 ? "anticuerpo" : "anticuerpos"}
        />
      </div>

      <ProductDialog
        open={productOpen}
        onOpenChange={setProductOpen}
        product={editing}
        defaults={{ application: tab === "all" ? "flow" : tab, sedeId: sedeActiva }}
        prefill={prefill}
      />
      <ImportAntibodiesDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        existing={inScope}
        sedeId={sedeActiva}
        sedeName={sedes.find((s) => s.id === sedeActiva)?.name ?? null}
        defaultApplication={tab === "all" ? "flow" : tab}
      />
      <VialsDialog product={vialsProduct} vials={vials.data ?? []} onOpenChange={(o) => !o && setVialsFor(null)} canManage={canManage} />
      <ReorderDialog isOpen={reorderOpen} onOpenChange={setReorderOpen} items={reorderItems} />
    </div>
  );
};

export default Antibodies;
