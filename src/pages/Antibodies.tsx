import React from "react";
import { AlertTriangle, Loader2, PackagePlus, Pencil, PlusCircle, Search, ShoppingCart, Trash2 } from "lucide-react";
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
import { formatEuros } from "@/lib/format";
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
import {
  abLabel,
  daysToExpiry,
  formatDilution,
  parseDilution,
  productMatches,
  STOCK_FLAG_LABEL,
  summarizeStock,
  VIAL_STATUS_LABEL,
  vialFlag,
  type AbProduct,
  type AbVial,
  type StockFlag,
  type VialStatus,
} from "@/lib/antibodies";
import { mobileDialogClass, pageContainerClass, pageDescriptionClass, pageHeaderClass, pageTitleClass } from "@/lib/layout";
import { cn } from "@/lib/utils";

const FLAG_CLASS: Record<StockFlag, string> = {
  sin_vial: "border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  agotado: "border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200",
  caducado: "border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200",
  por_acabarse: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200",
  caduca_pronto: "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200",
  ok: "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
};

const FlagBadge = ({ flag }: { flag: StockFlag }) => (
  <Badge variant="outline" className={FLAG_CLASS[flag]}>
    {STOCK_FLAG_LABEL[flag]}
  </Badge>
);

const fecha = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("es-ES") : "—");

// ---------------------------------------------------------------- producto
interface ProductDraft {
  marker: string;
  fluorochrome: string;
  clone: string;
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
  marker: "", fluorochrome: "", clone: "", host_target: "", isotype: "", vendor_name: "",
  catalog_number: "", format: "", working_dilution: "", titrated_on: "", titrated_by: "", notes: "",
};

const draftOf = (p?: AbProduct): ProductDraft =>
  p
    ? {
        marker: p.marker,
        fluorochrome: p.fluorochromes?.name ?? "",
        clone: p.clone ?? "",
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

const ProductDialog: React.FC<{ open: boolean; onOpenChange: (o: boolean) => void; product?: AbProduct }> = ({
  open,
  onOpenChange,
  product,
}) => {
  const save = useSaveAbProduct();
  const { data: fluors } = useFluorochromes();
  const [d, setD] = React.useState<ProductDraft>(emptyDraft);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setD(draftOf(product));
      setErr(null);
    }
  }, [open, product]);

  const set = (k: keyof ProductDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setD((x) => ({ ...x, [k]: e.target.value }));

  const submit = async () => {
    if (!d.marker.trim()) return setErr("El marcador es obligatorio.");
    const dil = parseDilution(d.working_dilution);
    if (dil === undefined) return setErr("Dilución no válida. Usa 1:50 o 50.");
    setErr(null);
    setBusy(true);
    try {
      const fluorochrome_id = d.fluorochrome.trim() ? await resolveOrCreateFluorochrome(d.fluorochrome) : null;
      const nn = (s: string) => s.trim() || null;
      await save.mutateAsync({
        id: product?.id,
        data: {
          lab_id: product?.lab_id ?? null,
          marker: d.marker.trim(),
          fluorochrome_id,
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
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Marcador *"><Input value={d.marker} onChange={set("marker")} placeholder="CD19, CXCR3…" /></Field>
          <Field label="Fluorocromo">
            <Input value={d.fluorochrome} onChange={set("fluorochrome")} list="ab-fluor-list" placeholder="BV421, APC-Fire 810…" />
            <datalist id="ab-fluor-list">{fluors?.map((f) => <option key={f.id} value={f.name} />)}</datalist>
          </Field>
          <Field label="Clon"><Input value={d.clone} onChange={set("clone")} /></Field>
          <Field label="Especie / diana"><Input value={d.host_target} onChange={set("host_target")} placeholder="Mouse anti-Human" /></Field>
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
    if (product) setForm({ lot: "", received_at: today, expires_at: "", location: "", status: "sealed" });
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

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className={cn(mobileDialogClass, "sm:max-w-3xl")}>
        <DialogHeader>
          <DialogTitle>Viales · {abLabel(product)}</DialogTitle>
          <DialogDescription>Lote, caducidad y estado de cada vial físico.</DialogDescription>
        </DialogHeader>

        <div className="overflow-x-auto rounded-md border">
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
                    <TableCell>{v.lot ?? "—"}</TableCell>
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
                        <Button variant="ghost" size="icon" aria-label="Eliminar vial" onClick={() => delVial.mutate(v.id)}>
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
          <div className="grid gap-2 rounded-md border p-3 sm:grid-cols-5">
            <Field label="Lote"><Input value={form.lot} onChange={(e) => setForm({ ...form, lot: e.target.value })} /></Field>
            <Field label="Recibido"><Input type="date" value={form.received_at} onChange={(e) => setForm({ ...form, received_at: e.target.value })} /></Field>
            <Field label="Caducidad"><Input type="date" value={form.expires_at} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} /></Field>
            <Field label="Ubicación"><Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Nevera 2, caja 3" /></Field>
            <div className="flex items-end">
              <Button className="w-full" onClick={add} disabled={saveVial.isPending}>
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
  const [selected, setSelected] = React.useState<string[]>([]);
  const [editing, setEditing] = React.useState<AbProduct | undefined>();
  const [productOpen, setProductOpen] = React.useState(false);
  const [vialsFor, setVialsFor] = React.useState<string | null>(null);
  const [reorderOpen, setReorderOpen] = React.useState(false);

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

  const rows = React.useMemo(() => {
    const ctx = { aliases: aliases.data ?? [], detectorByFluor };
    return (products.data ?? [])
      .map((p) => ({ p, stock: summarizeStock(vialsByProduct.get(p.id) ?? []) }))
      .filter(({ p, stock }) => {
        if (!productMatches(p, q, ctx)) return false;
        if (flagFilter === "all") return true;
        if (flagFilter === "avisos") return stock.flags.some((f) => f !== "ok" && f !== "sin_vial");
        return stock.flags.includes(flagFilter);
      });
  }, [products.data, aliases.data, detectorByFluor, vialsByProduct, q, flagFilter]);

  const pagination = useClientPagination(rows, { initialPageSize: 25, resetKey: `${q}|${flagFilter}|${sedeActiva ?? "all"}` });

  const avisosCount = React.useMemo(
    () =>
      (products.data ?? []).filter((p) =>
        summarizeStock(vialsByProduct.get(p.id) ?? []).flags.some((f) => f !== "ok" && f !== "sin_vial"),
      ).length,
    [products.data, vialsByProduct],
  );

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

  return (
    <div className={pageContainerClass}>
      <div className={cn(pageHeaderClass, "items-center")}>
        <div>
          <h1 className={pageTitleClass}>Anticuerpos de citometría</h1>
          <p className={pageDescriptionClass}>
            Productos y viales (lote, caducidad, estado). Separado del inventario general y de CryoVault.
          </p>
        </div>
        {canManage && (
          <Button onClick={() => { setEditing(undefined); setProductOpen(true); }}>
            <PlusCircle className="mr-2 h-4 w-4" /> Nuevo anticuerpo
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative w-full sm:max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="h-9 pl-9" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Marcador, fluorocromo, clon, casa, referencia o detector (B14)…" />
        </div>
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
          className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
          <AlertTriangle className="h-4 w-4" />
          {avisosCount} anticuerpo{avisosCount === 1 ? "" : "s"} con avisos (caducados, a punto de caducar, por acabarse o agotados).
        </button>
      )}

      <div className="overflow-x-auto rounded-md border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8" />
              <TableHead>Marcador</TableHead>
              <TableHead>Fluorocromo</TableHead>
              <TableHead>Detector</TableHead>
              <TableHead>Clon</TableHead>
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
              <TableRow><TableCell colSpan={11} className="py-8 text-center text-muted-foreground">
                {products.data?.length ? "Ningún anticuerpo coincide." : "Aún no hay anticuerpos. Añade el primero o importa la semilla."}
              </TableCell></TableRow>
            )}
            {pagination.pageItems.map(({ p, stock }) => (
              <TableRow key={p.id}>
                <TableCell>
                  <Checkbox checked={selected.includes(p.id)}
                    onCheckedChange={(c) => setSelected((s) => (c ? [...s, p.id] : s.filter((x) => x !== p.id)))}
                    aria-label={`Seleccionar ${abLabel(p)}`} />
                </TableCell>
                <TableCell className="font-medium">{p.marker}</TableCell>
                <TableCell>{p.fluorochromes?.name ?? "—"}</TableCell>
                <TableCell>{(p.fluorochrome_id && detectorByFluor.get(p.fluorochrome_id)) || "—"}</TableCell>
                <TableCell>{p.clone ?? "—"}</TableCell>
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
                      <Button variant="ghost" size="icon" aria-label="Editar" onClick={() => { setEditing(p); setProductOpen(true); }}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label="Eliminar"
                        onClick={() => { if (window.confirm(`¿Eliminar ${abLabel(p)} y todos sus viales?`)) delProduct.mutate(p.id); }}>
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

      <ProductDialog open={productOpen} onOpenChange={setProductOpen} product={editing} />
      <VialsDialog product={vialsProduct} vials={vials.data ?? []} onOpenChange={(o) => !o && setVialsFor(null)} canManage={canManage} />
      <ReorderDialog isOpen={reorderOpen} onOpenChange={setReorderOpen} items={reorderItems} />
    </div>
  );
};

export default Antibodies;
