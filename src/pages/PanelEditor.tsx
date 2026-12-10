import React from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, ArrowRight, Copy, CopyPlus, FileSpreadsheet, GitBranch, Highlighter, Loader2, Plus, Save, ShoppingCart, Trash2, Upload, X, XCircle } from "lucide-react";
import { toast } from "sonner";
import ErrorState from "@/components/ErrorState";
import ReorderDialog from "@/components/ReorderDialog";
import PanelMatrix from "@/components/panel/PanelMatrix";
import ImportSpectrumDialog from "@/components/panel/ImportSpectrumDialog";
import PanelSignatures from "@/components/panel/PanelSignatures";
import PanelSpectrum, { type SpectrumSeries } from "@/components/panel/PanelSpectrum";
import SimilarityMatrix from "@/components/panel/SimilarityMatrix";
import SpreadMatrix from "@/components/panel/SpreadMatrix";
import { laserHex, seriesColor } from "@/components/panel/panel-colors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useSedeActiva } from "@/components/SedeContextProvider";
import { useSession } from "@/components/SessionContextProvider";
import {
  findFluorochromeId,
  useAbLastPrices,
  useAbMarkerAliases,
  useAbProducts,
  useAbVials,
  useAddFluorochrome,
  useDetectorFluorochromes,
  useFluorochromes,
} from "@/hooks/use-antibodies";
import type { InventoryItem } from "@/hooks/use-inventory";
import { useDetectors, useDilutionHistory, usePanel, useSavePanel, useSpectra, useSpectraSources } from "@/hooks/use-panels";
import { isEstimatedSource } from "@/lib/spectrum-import";
import { useCan } from "@/hooks/use-permissions";
import { abLabel, abNorm, inSede, summarizeStock, type AbProduct, type AbVial } from "@/lib/antibodies";
import {
  bumpVersion,
  calcPanel,
  copyPanel,
  defaultMixes,
  fmtUl,
  isBrilliantDye,
  SB_DEFAULT_UL,
  panelWarnings,
  pickDilutionUse,
  suggestDilution,
  type Panel,
  type PanelReagent,
  type PanelRow,
  type ReagentKind,
  type RowStock,
  type SurplusMode,
} from "@/lib/panel-calc";
import { addPanelSheet, panelFileName, type ExcelProduct } from "@/lib/panel-excel";
import { complexityIndex, similarityMatrix, similarPairs, spreadMatrix, toVector } from "@/lib/spectral";
import { cn } from "@/lib/utils";

const newId = () => crypto.randomUUID();
const NONE = "__none__";

const emptyPanel = (owner: string | null): Panel => {
  const mixes = defaultMixes(newId);
  // SB a 5 µL por muestra en los dos mixes de superficie; en INTRA solo si hace falta.
  const sb = Object.fromEntries(mixes.filter((m) => m.code !== "INTRA").map((m) => [m.id, SB_DEFAULT_UL]));
  return {
    id: null,
    lab_id: null,
    cytometer_id: "nl3l",
    name: "",
    version: "v1",
    owner_name: owner,
    panel_date: new Date().toISOString().slice(0, 10),
    n_samples: 1,
    surplus_mode: "auto",
    surplus_value: 0,
    notes: null,
    tissue: null,
    mixes,
    rows: [],
    // El bloqueo (suero o TruStain FcX) depende de la tinción: va en el mix de
    // quimiocinas o en el paso previo con el colorante de viabilidad. Se añade a mano.
    reagents: [{ id: newId(), name: "SB Staining Buffer", kind: "buffer", ul_per_sample: sb, notes: null, sort_order: 0 }],
  };
};

const LASER_STYLE: Record<string, string> = {
  Violet: "bg-violet-100 dark:bg-violet-950",
  Blue: "bg-sky-100 dark:bg-sky-950",
  Red: "bg-rose-100 dark:bg-rose-950",
};

const numInput = (v: string): number | null => {
  const t = v.trim().replace(/^1\s*[:/]\s*/, "").replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const productOptionLabel = (p: AbProduct) =>
  `${abLabel(p)} · ${[p.vendor_name, p.catalog_number].filter(Boolean).join(" ") || "sin referencia"}`;

// Pasos del editor, al estilo de un asistente: se puede saltar de uno a otro.
const STEPS = [
  ["info", "Información"],
  ["tags", "Marcadores y fluorocromos"],
  ["volumes", "Volúmenes y mixes"],
  ["review", "Revisión y pedido"],
] as const;
type Step = (typeof STEPS)[number][0];

const PanelEditor = () => {
  const { id } = useParams();
  const isNew = !id || id === "new";
  const navigate = useNavigate();
  const { profile } = useSession();
  const { can } = useCan();
  const canManage = can("panels.manage");
  const { sedeActiva } = useSedeActiva();

  // /panels/new?from=<id>: panel nuevo copiado de otro (desde la lista).
  const [searchParams] = useSearchParams();
  const fromId = isNew ? searchParams.get("from") : null;
  const copyAsVersion = searchParams.get("as") === "version";
  const loaded = usePanel(isNew ? fromId ?? undefined : id);
  const save = useSavePanel();
  const products = useAbProducts();
  const vials = useAbVials();
  const fluors = useFluorochromes();
  const detFluors = useDetectorFluorochromes();
  const detectors = useDetectors();
  const spectra = useSpectra();
  const spectraSources = useSpectraSources();
  const aliases = useAbMarkerAliases();
  const prices = useAbLastPrices();
  const dilutions = useDilutionHistory();

  const [panel, setPanel] = React.useState<Panel | null>(null);
  const [dirty, setDirty] = React.useState(false);
  const [addText, setAddText] = React.useState("");
  const [reorderOpen, setReorderOpen] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [step, setStep] = React.useState<Step>("tags");
  const [inner, setInner] = React.useState<"matrix" | "similarity" | "spread" | "signatures">("matrix");
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  // Fluorocromo escrito a mano que no está en el catálogo: se ofrece darlo de alta.
  const [newFluor, setNewFluor] = React.useState<{ rowId: string; name: string; detector: string } | null>(null);
  const addFluor = useAddFluorochrome();
  // Fluorocromo al que se le está importando el perfil espectral.
  const [spectrumFor, setSpectrumFor] = React.useState<{ id: string; name: string } | null>(null);
  // Cambia para volver a pintar el campo de fluorocromo con el valor real de la fila.
  const [fluorInputReset, setFluorInputReset] = React.useState(0);
  // Número de la última consulta al catálogo: las respuestas viejas se descartan.
  const fluorLookupSeq = React.useRef(0);

  React.useEffect(() => {
    if (isNew && fromId) {
      if (loaded.data) {
        setPanel(
          (p) =>
            p ??
            copyPanel(
              loaded.data,
              newId,
              copyAsVersion
                ? { version: bumpVersion(loaded.data.version) }
                : { name: `${loaded.data.name} (copia)` },
            ),
        );
        setDirty(true);
      }
    } else if (isNew) {
      setPanel((p) => p ?? emptyPanel([profile?.first_name, profile?.last_name].filter(Boolean).join(" ") || null));
    } else if (loaded.data) {
      setPanel(loaded.data);
      setDirty(false);
    }
  }, [isNew, fromId, copyAsVersion, loaded.data, profile?.first_name, profile?.last_name]);

  const update = (patch: Partial<Panel>) => {
    setPanel((p) => (p ? { ...p, ...patch } : p));
    setDirty(true);
  };
  // Forma funcional: algunas llamadas llegan tras una consulta a la base de datos y
  // no deben pisar lo que se haya editado mientras tanto.
  const updateRow = (rowId: string, patch: Partial<PanelRow>) => {
    setPanel((p) => (p ? { ...p, rows: p.rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)) } : p));
    setDirty(true);
  };
  const updateReagent = (rid: string, patch: Partial<PanelReagent>) => {
    setPanel((p) => (p ? { ...p, reagents: p.reagents.map((g) => (g.id === rid ? { ...g, ...patch } : g)) } : p));
    setDirty(true);
  };

  // ------------------------------------------------------------ catálogos
  const productById = React.useMemo(() => new Map((products.data ?? []).map((p) => [p.id, p])), [products.data]);
  const fluorName = React.useMemo(() => new Map((fluors.data ?? []).map((f) => [f.id, f.name])), [fluors.data]);
  const fluorByNorm = React.useMemo(() => new Map((fluors.data ?? []).map((f) => [abNorm(f.name), f.id])), [fluors.data]);
  const detectorByFluor = React.useMemo(
    () => new Map((detFluors.data ?? []).map((d) => [d.fluorochrome_id, d])),
    [detFluors.data],
  );
  const detectorList = React.useMemo(() => detectors.data ?? [], [detectors.data]);
  const detectorOrder = React.useMemo(() => new Map(detectorList.map((d) => [d.detector, d.sort_order])), [detectorList]);
  const laserOf = React.useMemo(() => new Map(detectorList.map((d) => [d.detector, d.laser_name])), [detectorList]);
  // Para un panel solo valen los anticuerpos de citometría de la sede elegida
  const flowProducts = React.useMemo(
    () => (products.data ?? []).filter((p) => (p.applications ?? ["flow"]).includes("flow") && inSede(p, sedeActiva)),
    [products.data, sedeActiva],
  );
  const productOptions = React.useMemo(() => new Map(flowProducts.map((p) => [productOptionLabel(p), p])), [flowProducts]);

  const stock = React.useMemo(() => {
    const byProduct = new Map<string, AbVial[]>();
    (vials.data ?? [])
      .filter((v) => !sedeActiva || v.sede_id === sedeActiva || v.sede_id === null)
      .forEach((v) => byProduct.set(v.product_id, [...(byProduct.get(v.product_id) ?? []), v]));
    const out = new Map<string, RowStock>();
    for (const p of products.data ?? []) {
      const flags = summarizeStock(byProduct.get(p.id) ?? []).flags;
      out.set(p.id, flags.includes("sin_vial") ? "sin_vial" : flags[0] === "agotado" ? "agotado" : flags[0] === "caducado" ? "caducado" : "ok");
    }
    return out;
  }, [vials.data, products.data, sedeActiva]);

  const markerCanon = React.useCallback(
    (marker: string) => {
      const n = abNorm(marker);
      const hit = (aliases.data ?? []).find((a) => a.alias_norm === n);
      return hit ? abNorm(hit.marker) : n;
    },
    [aliases.data],
  );

  // -------------------------------------------------------------- cálculos
  const calc = React.useMemo(() => (panel ? calcPanel(panel, detectorList) : null), [panel, detectorList]);
  const warnings = React.useMemo(() => {
    if (!panel || !calc) return [];
    const base = panelWarnings(panel, calc, {
      stock,
      markerCanon,
      isBrilliant: (r) => isBrilliantDye(r.fluorochrome_id ? fluorName.get(r.fluorochrome_id) : null),
    });
    // Similitud espectral entre fluorocromos del panel
    const rowsSig = panel.rows.filter((r) => r.fluorochrome_id && spectra.data?.get(r.fluorochrome_id));
    const dets = detectorList.map((d) => d.detector);
    const vecs = rowsSig.map((r) => toVector(spectra.data!.get(r.fluorochrome_id!)!, dets));
    for (const pair of similarPairs(vecs)) {
      const a = rowsSig[pair.a];
      const b = rowsSig[pair.b];
      if (a.fluorochrome_id === b.fluorochrome_id) continue; // ya avisa «detector duplicado»
      base.push({
        level: "warning",
        code: "similitud",
        message: `${fluorName.get(a.fluorochrome_id!)} (${a.marker}) y ${fluorName.get(b.fluorochrome_id!)} (${b.marker}) se parecen mucho: similitud ${pair.similarity.toFixed(2).replace(".", ",")}.`,
        rowIds: [a.id, b.id],
      });
    }
    return base;
  }, [panel, calc, stock, markerCanon, spectra.data, detectorList, fluorName]);
  const warnedRows = React.useMemo(() => {
    const m = new Map<string, "error" | "warning">();
    for (const w of warnings) for (const rid of w.rowIds) if (m.get(rid) !== "error") m.set(rid, w.level);
    return m;
  }, [warnings]);

  if ((!isNew || fromId) && loaded.error) return <ErrorState que="el panel" error={loaded.error} />;
  if (!panel || !calc || products.isLoading || detectors.isLoading) {
    return (
      <div className="flex items-center justify-center p-6">
        <Loader2 className="mr-2 h-8 w-8 animate-spin" /> Cargando panel…
      </div>
    );
  }

  // --------------------------------------------------------------- acciones
  const defaultMixId = panel.mixes.find((m) => m.code === "EXTRA")?.id ?? panel.mixes[0]?.id ?? null;

  // El detector lo dicta el fluorocromo: nunca se elige a mano.
  const detectorOf = (fluorId: string | null) => (fluorId && detectorByFluor.get(fluorId)?.detector) || null;
  // Fluorocromo escrito a mano en la ficha: del catálogo (por nombre o alias) o,
  // si no existe, se ofrece darlo de alta en vez de descartarlo sin avisar.
  const resolveTypedFluor = async (r: PanelRow, typed: string) => {
    const text = typed.trim();
    // Ya se está ofreciendo el alta de este mismo nombre (p. ej. al pulsar «Añadir»): nada que resolver.
    if (newFluor?.rowId === r.id && abNorm(newFluor.name) === abNorm(text)) return;
    const closeOwnOffer = () => setNewFluor((n) => (n?.rowId === r.id ? null : n));
    const showRowValue = () => setFluorInputReset((n) => n + 1);
    const seq = ++fluorLookupSeq.current;
    let fid = fluorByNorm.get(abNorm(text)) ?? null;
    if (text && !fid) {
      try {
        fid = await findFluorochromeId(text);
      } catch (e) {
        if (seq !== fluorLookupSeq.current) return;
        toast.error("No se pudo consultar el catálogo de fluorocromos.", { description: e instanceof Error ? e.message : undefined });
        showRowValue();
        return;
      }
      if (seq !== fluorLookupSeq.current) return;
    }
    if (text && !fid) {
      if (canManage) setNewFluor({ rowId: r.id, name: text, detector: "" });
      else {
        toast.error(`«${text}» no está en el catálogo de fluorocromos.`);
        showRowValue();
      }
      return;
    }
    closeOwnOffer();
    if (fid !== r.fluorochrome_id) updateRow(r.id, { fluorochrome_id: fid, detector: detectorOf(fid) });
    // Un alias del que ya tenía: se repinta con el nombre del catálogo.
    else showRowValue();
  };
  const cancelNewFluor = () => {
    setNewFluor(null);
    setFluorInputReset((n) => n + 1);
  };
  const confirmNewFluor = (r: PanelRow) => {
    if (!newFluor) return;
    const { name, detector } = newFluor;
    fluorLookupSeq.current++; // ninguna consulta pendiente debe reabrir el aviso
    addFluor.mutate(
      { name, detector: detector || null, cytometerId: panel.cytometer_id },
      {
        onSuccess: (fid) => {
          // Si ya existía (alias) manda el detector que tuviera; si es nuevo, el elegido.
          updateRow(r.id, { fluorochrome_id: fid, detector: detectorOf(fid) ?? (detector || null) });
          setNewFluor((n) => (n?.rowId === r.id ? null : n));
          // Recién dado de alta no tiene firma: se ofrece importarla en el momento.
          if (!spectra.data?.has(fid)) setSpectrumFor({ id: fid, name });
        },
      },
    );
  };
  // Al importar un perfil, el detector pasa al de pico en todas las filas con ese fluorocromo.
  const applySpectrumDetector = (fluorId: string, detector: string | null) => {
    if (!detector) return;
    panel.rows.filter((x) => x.fluorochrome_id === fluorId && x.detector !== detector).forEach((x) => updateRow(x.id, { detector }));
  };
  // Dilución propuesta: la del mismo tejido en otro panel guardado, o la de trabajo del producto.
  const dilutionFor = (p: AbProduct) =>
    suggestDilution(dilutions.data?.get(p.id) ?? [], panel.tissue ?? null, panel.id, p.working_dilution);
  const candidatesFor = (marker: string) => {
    const canon = markerCanon(marker);
    return canon ? flowProducts.filter((p) => markerCanon(p.marker) === canon) : [];
  };
  const stockLabel = (productId: string) => {
    const st = stock.get(productId);
    return st === "ok" ? "en stock" : st === "sin_vial" ? "sin vial" : st === "agotado" ? "agotado" : "caducado";
  };
  const baseRow = (marker: string, sort: number): PanelRow => ({
    id: newId(),
    mix_ids: defaultMixId ? [defaultMixId] : [],
    detector: null,
    marker,
    fluorochrome_id: null,
    product_id: null,
    dilution: null,
    highlight: false,
    notes: null,
    sort_order: sort,
  });
  const rowFromProduct = (p: AbProduct, sort: number): PanelRow => ({
    ...baseRow(p.marker, sort),
    detector: detectorOf(p.fluorochrome_id),
    fluorochrome_id: p.fluorochrome_id,
    product_id: p.id,
    dilution: dilutionFor(p),
  });

  // Añadir varios marcadores de golpe: «CD19, IgG, IgA, IgM, IgD». A cada uno se
  // le asigna el anticuerpo del inventario que haya en stock y no choque con lo
  // que ya lleva el panel; el resto queda para elegir a mano en su ficha.
  const addMarkers = () => {
    const known = new Set(flowProducts.map((p) => markerCanon(p.marker)));
    const parseFluor = (text: string): { marker: string; fluorId: string | null } => {
      const words = text.split(/\s+/);
      for (let k = 1; k < words.length; k++) {
        const fid = fluorByNorm.get(abNorm(words.slice(k).join(" ")));
        if (fid) return { marker: words.slice(0, k).join(" "), fluorId: fid };
      }
      return { marker: text, fluorId: null };
    };
    const tokens = addText
      .split(/[,;\n]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .flatMap((t) =>
        // «igm igd» sin comas son dos marcadores, salvo que el conjunto sea un marcador conocido o lleve fluorocromo
        productOptions.has(t) || known.has(markerCanon(t)) || parseFluor(t).fluorId ? [t] : t.split(/\s+/),
      );
    if (tokens.length === 0) return;

    const rows = [...panel.rows];
    const usedFluors = new Set(rows.map((r) => r.fluorochrome_id).filter(Boolean));
    const usedDetectors = new Set(rows.map((r) => r.detector).filter(Boolean));
    const take = (r: PanelRow) => {
      rows.push(r);
      if (r.fluorochrome_id) usedFluors.add(r.fluorochrome_id);
      if (r.detector) usedDetectors.add(r.detector);
    };
    let enStock = 0;
    let sinStock = 0;
    let aElegir = 0;
    let sinAnticuerpo = 0;
    for (const t of tokens) {
      const exact = productOptions.get(t);
      if (exact) {
        take(rowFromProduct(exact, rows.length));
        if (stock.get(exact.id) === "ok") enStock++;
        else sinStock++;
        continue;
      }
      const { marker, fluorId } = parseFluor(t);
      const cands = candidatesFor(marker);
      // Nombre tal como está en el inventario («IgD», no «igd»)
      const name = cands[0]?.marker ?? marker;
      if (fluorId) {
        const p = cands.find((c) => c.fluorochrome_id === fluorId);
        if (p) {
          take(rowFromProduct(p, rows.length));
          if (stock.get(p.id) === "ok") enStock++;
          else sinStock++;
        } else {
          take({ ...baseRow(name, rows.length), fluorochrome_id: fluorId, detector: detectorOf(fluorId) });
          sinAnticuerpo++;
        }
        continue;
      }
      if (cands.length === 0) {
        take(baseRow(name, rows.length));
        sinAnticuerpo++;
        continue;
      }
      const libres = cands.filter(
        (c) => !(c.fluorochrome_id && usedFluors.has(c.fluorochrome_id)) && !usedDetectors.has(detectorOf(c.fluorochrome_id) ?? ""),
      );
      const pick = libres.find((c) => stock.get(c.id) === "ok") ?? (libres.length === 1 && cands.length === 1 ? libres[0] : undefined);
      if (pick) {
        take(rowFromProduct(pick, rows.length));
        if (stock.get(pick.id) === "ok") enStock++;
        else sinStock++;
      } else {
        take(baseRow(name, rows.length));
        aElegir++;
      }
    }
    update({ rows });
    setAddText("");
    const partes = [
      enStock && `${enStock} con anticuerpo en stock`,
      sinStock && `${sinStock} en el inventario pero sin vial`,
      aElegir && `${aElegir} con varias opciones: elige el fluorocromo`,
      sinAnticuerpo && `${sinAnticuerpo} sin anticuerpo en el inventario`,
    ].filter(Boolean);
    toast.info(`${tokens.length} ${tokens.length === 1 ? "marcador añadido" : "marcadores añadidos"}`, { description: partes.join(" · ") });
  };

  const onSave = async () => {
    if (!panel.name.trim()) {
      toast.error("Ponle un nombre al panel.");
      return;
    }
    const savedId = await save.mutateAsync(panel);
    setDirty(false);
    if (isNew) {
      setPanel(null); // se recarga ya guardado, con su id y su marca de tiempo
      navigate(`/panels/${savedId}`, { replace: true });
    }
  };

  // Excel con el formato de las hojas «Aurora Panels» y fórmulas vivas. ExcelJS
  // pesa: se descarga solo al exportar.
  const exportExcel = async (onlyUsed: boolean) => {
    setExporting(true);
    try {
      const { default: ExcelJS } = await import("exceljs");
      const wb = new ExcelJS.Workbook();
      wb.creator = "LabFlow";
      wb.calcProperties.fullCalcOnLoad = true; // Excel recalcula al abrir
      const alternatives = new Map<string, string[]>();
      for (const d of detFluors.data ?? []) {
        const name = fluorName.get(d.fluorochrome_id);
        if (d.show_in_sheet && name) alternatives.set(d.detector, [...(alternatives.get(d.detector) ?? []), name]);
      }
      for (const list of alternatives.values()) list.sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
      const excelProducts = new Map<string, ExcelProduct>(
        (products.data ?? []).map((p) => [
          p.id,
          {
            marker: p.marker,
            fluorochrome: p.fluorochromes?.name ?? null,
            clone: p.clone,
            host_target: p.host_target,
            isotype: p.isotype,
            vendor_name: p.vendor_name,
            catalog_number: p.catalog_number,
            format: p.format,
            price: prices.data?.get(p.id)?.unit_price ?? null,
          },
        ]),
      );
      addPanelSheet(wb, { panel, calc, detectors: detectorList, alternatives, fluorName, products: excelProducts, onlyUsed });
      const blob = new Blob([await wb.xlsx.writeBuffer()], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = panelFileName(panel);
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error("No se pudo exportar el Excel.", { description: e instanceof Error ? e.message : undefined });
    } finally {
      setExporting(false);
    }
  };

  // Copia o versión nueva a partir de lo que hay en pantalla (guardado o no).
  // El original no se toca: la copia no existe hasta que se pulsa Guardar.
  const startCopy = (asVersion: boolean) => {
    setPanel(
      copyPanel(panel, newId, asVersion ? { version: bumpVersion(panel.version) } : { name: `${panel.name} (copia)` }),
    );
    setDirty(true);
    navigate("/panels/new");
    toast.info(asVersion ? "Versión nueva sin guardar. El panel original no cambia." : "Copia sin guardar. El panel original no cambia.");
  };

  const sortedRows = [...panel.rows].sort(
    (a, b) =>
      (detectorOrder.get(a.detector ?? "") ?? 9999) - (detectorOrder.get(b.detector ?? "") ?? 9999) ||
      a.sort_order - b.sort_order,
  );
  const lasersShown = [...calc.lasers, "Sin detector"];
  const rowLaser = (r: PanelRow) => (r.detector && laserOf.get(r.detector)) || "Sin detector";

  // Cuántos fluorocromos Brilliant (BV, BUV, BB) lleva cada mix: orienta el SB.
  const brilliantByMix = new Map<string, number>();
  for (const r of panel.rows) {
    if (!isBrilliantDye(r.fluorochrome_id ? fluorName.get(r.fluorochrome_id) : null)) continue;
    for (const m of r.mix_ids) brilliantByMix.set(m, (brilliantByMix.get(m) ?? 0) + 1);
  }

  // Firmas: un color por fluorocromo, el mismo en la lista, el espectro y las matrices
  const dets = detectorList.map((d) => d.detector);
  const fluorRows = sortedRows.filter((r) => r.fluorochrome_id);
  const colorOf = new Map(fluorRows.map((r, i) => [r.id, seriesColor(i, fluorRows.length)]));
  const series: SpectrumSeries[] = fluorRows.map((r) => {
    const sig = spectra.data?.get(r.fluorochrome_id!);
    return {
      id: r.id,
      label: `${r.marker} · ${fluorName.get(r.fluorochrome_id!) ?? "?"}`,
      color: colorOf.get(r.id)!,
      vector: sig ? toVector(sig, dets) : null,
    };
  });
  const withSig = series.filter((x) => x.vector);
  const sinFirma = series.filter((x) => !x.vector);
  const sim = similarityMatrix(withSig.map((x) => x.vector!));
  const ci = complexityIndex(withSig.map((x) => x.vector!));
  const sigItems = withSig.map((x) => {
    const r = panel.rows.find((y) => y.id === x.id)!;
    return { id: x.id, marker: r.marker, fluor: `${r.marker} | ${fluorName.get(r.fluorochrome_id!) ?? "?"}` };
  });

  // Lista de pedido: por pedir, sin vial, agotados o caducados
  const toOrder = sortedRows.filter((r) => !r.product_id || ["sin_vial", "agotado", "caducado"].includes(stock.get(r.product_id) ?? "ok"));
  const reorderItems: InventoryItem[] = toOrder
    .filter((r) => r.product_id && productById.has(r.product_id))
    .map((r) => {
      const p = productById.get(r.product_id!)!;
      return {
        id: p.id,
        product_name: abLabel(p),
        catalog_number: p.catalog_number ?? "",
        brand: p.vendor_name,
        quantity: 0,
        unit_price: prices.data?.get(p.id)?.unit_price ?? null,
        format: p.format,
        location: null,
        sede_id: sedeActiva,
        added_at: p.created_at,
        last_updated: p.updated_at,
      };
    })
    .filter((it, i, arr) => arr.findIndex((x) => x.id === it.id) === i);

  const labels = sortedRows.map((r) => {
    const p = r.product_id ? productById.get(r.product_id) : undefined;
    return p ? abLabel(p) : [r.marker, r.fluorochrome_id && fluorName.get(r.fluorochrome_id)].filter(Boolean).join(" ");
  });

  const errors = warnings.filter((w) => w.level === "error");
  const soft = warnings.filter((w) => w.level === "warning");
  const selected = panel.rows.find((r) => r.id === selectedId) ?? null;
  const stepIndex = STEPS.findIndex(([k]) => k === step);
  const stockText = (r: PanelRow) => {
    if (!r.product_id) {
      const n = candidatesFor(r.marker).length;
      return { text: n > 0 ? `${n} en el inventario: elige uno` : r.fluorochrome_id ? "Por pedir" : "Sin anticuerpo en el inventario", ok: false };
    }
    const st = stock.get(r.product_id);
    return st === "ok"
      ? { text: "En stock", ok: true }
      : { text: st === "sin_vial" ? "Sin vial registrado" : st === "agotado" ? "Agotado" : "Caducado", ok: false };
  };
  const ghostOnPrimary = "text-primary-foreground hover:bg-white/15 hover:text-primary-foreground";

  return (
    <div className="flex min-h-[calc(100vh-7rem)] w-full min-w-0 flex-col overflow-hidden rounded-lg border bg-card">
      {/* Barra del panel */}
      <div className="flex flex-wrap items-center gap-2 bg-primary px-3 py-2 text-primary-foreground">
        <Button variant="ghost" size="icon" asChild className={ghostOnPrimary}>
          <Link to="/panels" aria-label="Cerrar y volver a paneles">
            <X className="h-5 w-5" />
          </Link>
        </Button>
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold">
          {panel.id ? "Editar panel" : "Nuevo panel"} · {panel.name || "sin nombre"}
          {panel.version ? ` · ${panel.version}` : ""}
        </h1>
        {dirty && <Badge variant="secondary">Sin guardar</Badge>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="sm" disabled={exporting || panel.rows.length === 0}>
              {exporting ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FileSpreadsheet className="mr-1 h-4 w-4" />}
              Excel
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => exportExcel(true)}>Solo lo que usa el panel</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => exportExcel(false)}>Plantilla completa, con alternativas</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {canManage && panel.id && (
          <>
            <Button variant="ghost" size="sm" className={ghostOnPrimary} onClick={() => startCopy(true)} title="Crea un panel nuevo con la versión siguiente">
              <GitBranch className="mr-1 h-4 w-4" /> Nueva versión
            </Button>
            <Button variant="ghost" size="sm" className={ghostOnPrimary} onClick={() => startCopy(false)} title="Crea un panel independiente con el mismo contenido">
              <CopyPlus className="mr-1 h-4 w-4" /> Duplicar
            </Button>
          </>
        )}
      </div>

      {/* Pasos */}
      <div role="tablist" aria-label="Pasos del panel" className="flex overflow-x-auto bg-primary/90 px-2 text-sm text-primary-foreground">
        {STEPS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={step === k}
            onClick={() => setStep(k)}
            className={cn(
              "whitespace-nowrap border-b-[3px] px-3 py-2 font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-white",
              step === k ? "border-white" : "border-transparent opacity-70 hover:opacity-100",
            )}
          >
            {label}
            {k === "review" && warnings.length > 0 && (
              <span className={cn("ml-1.5 rounded-full px-1.5 text-xs", errors.length > 0 ? "bg-red-500 text-white" : "bg-amber-400 text-black")}>
                {warnings.length}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 p-3">
        {/* ------------------------------------------------ 1 · Información */}
        {step === "info" && (
          <section className="grid max-w-3xl gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">Nombre</Label>
              <Input value={panel.name} onChange={(e) => update({ name: e.target.value })} placeholder="Panel 1. MBC2 phenotyping" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Versión</Label>
              <Input value={panel.version ?? ""} onChange={(e) => update({ version: e.target.value || null })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Propietario</Label>
              <Input value={panel.owner_name ?? ""} onChange={(e) => update({ owner_name: e.target.value || null })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Fecha</Label>
              <Input type="date" value={panel.panel_date} onChange={(e) => update({ panel_date: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Citómetro</Label>
              <Input value="Cytek Aurora 3L (V/B/R)" disabled />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">Tejido o tipo de muestra</Label>
              <Input
                list="panel-tissue-list"
                value={panel.tissue ?? ""}
                onChange={(e) => update({ tissue: e.target.value || null })}
                placeholder="PBMC, sangre total, bazo…"
              />
              <datalist id="panel-tissue-list">
                {[...new Set([...(dilutions.data?.values() ?? [])].flat().map((u) => u.tissue).filter(Boolean))].map((t) => (
                  <option key={t} value={t!} />
                ))}
              </datalist>
              <p className="text-[11px] text-muted-foreground">
                Al añadir un anticuerpo se propone la dilución que ya usaste con él en otro panel guardado del mismo tejido.
              </p>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">Notas</Label>
              <Input value={panel.notes ?? ""} onChange={(e) => update({ notes: e.target.value || null })} placeholder="Tejido, especie, protocolo…" />
            </div>
          </section>
        )}

        {/* ------------------------------- 2 · Marcadores y fluorocromos */}
        {step === "tags" && (
          <div className="grid gap-3 lg:grid-cols-[minmax(300px,360px)_minmax(0,1fr)]">
            <aside className="flex min-w-0 flex-col rounded-md border">
              <div className="border-b p-2">
                <h2 className="mb-2 text-sm font-semibold">Asignación de fluorocromos</h2>
                {canManage && (
                  <div className="flex gap-2">
                    <Input
                      value={addText}
                      onChange={(e) => setAddText(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && addMarkers()}
                      placeholder="CD19, IgG, IgA, IgM, IgD…"
                      aria-label="Añadir marcadores al panel"
                    />
                    <Button variant="secondary" size="icon" onClick={addMarkers} disabled={!addText.trim()} aria-label="Añadir">
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>
                )}
                {canManage && (
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    Varios a la vez, separados por comas. A cada uno se le pone el anticuerpo que tengas en stock; también vale
                    «CD27 BV510».
                  </p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 border-b px-3 py-1.5 text-xs font-medium text-muted-foreground">
                <span>Marcador</span>
                <span>Fluorocromo</span>
              </div>
              {sortedRows.length === 0 ? (
                <p className="p-4 text-sm text-muted-foreground">
                  Panel vacío. Elige arriba un anticuerpo del inventario, o escribe marcador y fluorocromo para uno por pedir.
                </p>
              ) : (
                <ul className="max-h-[55vh] divide-y overflow-y-auto">
                  {sortedRows.map((r) => {
                    const fluor = (r.fluorochrome_id && fluorName.get(r.fluorochrome_id)) || "";
                    const st = stockText(r);
                    const level = warnedRows.get(r.id);
                    return (
                      <li key={r.id}>
                        <button
                          type="button"
                          aria-pressed={selectedId === r.id}
                          onClick={() => setSelectedId(selectedId === r.id ? null : r.id)}
                          className={cn(
                            "grid w-full grid-cols-2 items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary",
                            r.highlight && "bg-yellow-100 dark:bg-yellow-900/40",
                            selectedId === r.id && "bg-primary/10",
                            level === "error" && "shadow-[inset_3px_0_0_0_theme(colors.red.500)]",
                            level === "warning" && "shadow-[inset_3px_0_0_0_theme(colors.amber.400)]",
                          )}
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{r.marker || "—"}</span>
                            <span className={cn("block truncate text-[11px]", st.ok ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
                              {st.text}
                            </span>
                          </span>
                          <span className="min-w-0">
                            <span className="flex items-center gap-1.5">
                              <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: colorOf.get(r.id) ?? "#cbd5e1" }} />
                              <span className="truncate">{fluor || "sin fluorocromo"}</span>
                            </span>
                            <span className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span className="h-[3px] flex-1 rounded" style={{ background: laserHex(r.detector ? laserOf.get(r.detector) : null) }} />
                              {r.detector ?? "—"}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* Ficha del marcador elegido */}
              {selected && (
                <div className="space-y-2 border-t bg-muted/40 p-3 text-sm">
                  {(() => {
                    const r = selected;
                    const p = r.product_id ? productById.get(r.product_id) : undefined;
                    const df = r.fluorochrome_id ? detectorByFluor.get(r.fluorochrome_id) : undefined;
                    const options = candidatesFor(r.marker);
                    if (p && !options.includes(p)) options.unshift(p);
                    return (
                      <>
                        <div className="space-y-1">
                          <Label className="text-xs">Marcador</Label>
                          <Input className="h-8" value={r.marker} onChange={(e) => updateRow(r.id, { marker: e.target.value })} />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Anticuerpo</Label>
                          <Select
                            value={r.product_id ?? NONE}
                            onValueChange={(v) => {
                              const np = v === NONE ? undefined : productById.get(v);
                              if (!np) updateRow(r.id, { product_id: null });
                              else
                                updateRow(r.id, {
                                  product_id: np.id,
                                  fluorochrome_id: np.fluorochrome_id,
                                  detector: detectorOf(np.fluorochrome_id),
                                  dilution: dilutionFor(np),
                                });
                            }}
                          >
                            <SelectTrigger className="h-8">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {options.map((o) => (
                                <SelectItem key={o.id} value={o.id}>
                                  {(o.fluorochrome_id && fluorName.get(o.fluorochrome_id)) || "sin fluorocromo"} · {o.clone ?? "sin clon"} ·{" "}
                                  {stockLabel(o.id)}
                                </SelectItem>
                              ))}
                              <SelectItem value={NONE}>{options.length > 0 ? "Sin elegir, u otro fluorocromo por pedir" : "Otro fluorocromo (por pedir)"}</SelectItem>
                            </SelectContent>
                          </Select>
                          {options.length === 0 && (
                            <p className="text-[11px] text-muted-foreground">No hay anticuerpos de este marcador en el inventario.</p>
                          )}
                        </div>
                        {!p && (
                          <div className="space-y-1">
                            <Label className="text-xs">Fluorocromo</Label>
                            <Input
                              className="h-8"
                              list="panel-fluor-list"
                              key={`${r.id}-${r.fluorochrome_id}-${fluorInputReset}`}
                              defaultValue={(r.fluorochrome_id && fluorName.get(r.fluorochrome_id)) || ""}
                              placeholder="BV510, PE-Cy7…"
                              onChange={(e) => {
                                // Si se corrige el nombre, el alta ofrecida ya no vale: se vuelve a comprobar al salir.
                                if (newFluor?.rowId === r.id && abNorm(e.target.value) !== abNorm(newFluor.name)) setNewFluor(null);
                              }}
                              onBlur={(e) => void resolveTypedFluor(r, e.target.value)}
                            />
                            {newFluor?.rowId === r.id && (
                              <div className="space-y-1.5 rounded-md border border-dashed bg-background p-2">
                                <p className="text-xs">
                                  «{newFluor.name}» no está en el catálogo. Elige su detector para añadirlo: quedará sin verificar. Después
                                  podrás importar su perfil espectral para que entre en las matrices de similitud.
                                </p>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <Select value={newFluor.detector || NONE} onValueChange={(v) => setNewFluor({ ...newFluor, detector: v === NONE ? "" : v })}>
                                    <SelectTrigger className="h-8 w-44" aria-label="Detector del fluorocromo nuevo">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value={NONE}>Sin detector</SelectItem>
                                      {detectorList.map((d) => (
                                        <SelectItem key={d.detector} value={d.detector}>
                                          {d.detector} · {d.laser_name}
                                          {d.center_nm ? ` ${d.center_nm} nm` : ""}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  <Button size="sm" className="h-8" disabled={addFluor.isPending} onClick={() => confirmNewFluor(r)}>
                                    {addFluor.isPending ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Plus className="mr-1 h-3.5 w-3.5" />}
                                    Añadir al catálogo
                                  </Button>
                                  <Button size="sm" variant="ghost" className="h-8" disabled={addFluor.isPending} onClick={cancelNewFluor}>
                                    Cancelar
                                  </Button>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                        <p className="text-xs text-muted-foreground">
                          Detector {r.detector ?? "sin asignar"}, el que marca el fluorocromo
                          {df && !df.verified ? " (canal sin verificar con Cytek)" : ""}.
                          {p ? ` ${[p.vendor_name, p.catalog_number].filter(Boolean).join(" ") || "Sin referencia"}.` : ""}
                        </p>
                        {(() => {
                          const fid = r.fluorochrome_id;
                          if (!fid || !spectraSources.data) return null;
                          const source = spectraSources.data.get(fid) ?? null;
                          const estimated = isEstimatedSource(source);
                          if (source && !estimated && !canManage) return null;
                          const status = !source
                            ? "Sin perfil espectral: no entra en las matrices de similitud."
                            : estimated
                              ? "Perfil espectral estimado, no medido."
                              : `Perfil espectral: ${source}.`;
                          return (
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                              <span>{status}</span>
                              {canManage && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-xs"
                                  onClick={() => setSpectrumFor({ id: fid, name: fluorName.get(fid) ?? "fluorocromo" })}
                                >
                                  <Upload className="mr-1 h-3.5 w-3.5" />
                                  {source ? "Sustituir perfil" : "Importar perfil"}
                                </Button>
                              )}
                            </div>
                          );
                        })()}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-muted-foreground">Mix:</span>
                          {panel.mixes.map((m) => {
                            const inMix = r.mix_ids.includes(m.id);
                            return (
                              <Button
                                key={m.id}
                                size="sm"
                                variant={inMix ? "default" : "outline"}
                                className="h-7 px-2 text-xs"
                                aria-pressed={inMix}
                                onClick={() => updateRow(r.id, { mix_ids: inMix ? r.mix_ids.filter((x) => x !== m.id) : [...r.mix_ids, m.id] })}
                              >
                                {m.code}
                              </Button>
                            );
                          })}
                          <span className="flex-1" />
                          <Button variant="ghost" size="icon" aria-label="Resaltar en amarillo" aria-pressed={r.highlight} onClick={() => updateRow(r.id, { highlight: !r.highlight })}>
                            <Highlighter className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Quitar ${r.marker}`}
                            onClick={() => {
                              update({ rows: panel.rows.filter((x) => x.id !== r.id) });
                              setSelectedId(null);
                            }}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}
              <datalist id="panel-fluor-list">{fluors.data?.map((f) => <option key={f.id} value={f.name} />)}</datalist>
            </aside>

            <section className="min-w-0 space-y-2">
              <div className="overflow-x-auto rounded-md border p-2">
                <PanelSpectrum series={series} detectors={detectorList} selectedId={selectedId} onSelect={setSelectedId} />
              </div>
              <div className="flex flex-wrap items-center gap-x-1 gap-y-2 border-b">
                {(
                  [
                    ["matrix", "Matriz del panel"],
                    ["similarity", "Matriz de similitud"],
                    ["spread", "SSM (estimada)"],
                    ["signatures", "Firmas"],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={inner === k}
                    onClick={() => setInner(k)}
                    className={cn(
                      "border-b-2 px-3 py-2 text-xs font-semibold uppercase tracking-wide",
                      inner === k ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
                <span className="flex-1" />
                <span
                  className="mb-1 rounded-md bg-foreground px-2.5 py-1 text-xs font-semibold text-background"
                  title={`Número de condición de la matriz de firmas (${withSig.length} de ${series.length} fluorocromos con firma). Estimación propia con las firmas públicas de Cytek.`}
                >
                  Índice de complejidad: {ci === null ? "—" : Number.isFinite(ci) ? ci.toLocaleString("es-ES", { maximumFractionDigits: 2 }) : "∞"}
                </span>
              </div>
              {sinFirma.length > 0 && (
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  Sin firma espectral (no entran en el espectro, la similitud ni el índice): {sinFirma.map((s) => s.label).join(", ")}.
                </p>
              )}
              {inner === "matrix" ? (
                <PanelMatrix
                  detectors={detectorList}
                  rows={sortedRows.map((r) => ({
                    id: r.id,
                    detector: r.detector,
                    marker: r.marker,
                    fluor: (r.fluorochrome_id && fluorName.get(r.fluorochrome_id)) || "",
                    highlight: r.highlight,
                    level: warnedRows.get(r.id),
                  }))}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                />
              ) : inner === "similarity" ? (
                <SimilarityMatrix items={sigItems} sim={sim} selectedId={selectedId} onSelect={setSelectedId} />
              ) : inner === "spread" ? (
                <SpreadMatrix items={sigItems} spread={spreadMatrix(withSig.map((x) => x.vector!))} selectedId={selectedId} onSelect={setSelectedId} />
              ) : (
                <PanelSignatures series={series} detectors={detectorList} selectedId={selectedId} onSelect={setSelectedId} />
              )}
            </section>
          </div>
        )}

        {/* ------------------------------------------- 3 · Volúmenes y mixes */}
        {step === "volumes" && (
          <div className="space-y-4">
            <section className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1">
                <Label className="text-xs">N.º de muestras</Label>
                <Input
                  type="number"
                  min={1}
                  value={panel.n_samples}
                  onChange={(e) => update({ n_samples: Math.max(1, Math.round(Number(e.target.value) || 1)) })}
                />
              </div>
              <div className="space-y-1 lg:col-span-3">
                <Label className="text-xs">Excedente</Label>
                <div className="flex flex-wrap gap-2">
                  <Select value={panel.surplus_mode} onValueChange={(v) => update({ surplus_mode: v as SurplusMode })}>
                    <SelectTrigger className="w-72">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Sin excedente</SelectItem>
                      <SelectItem value="auto">Automático: buffer de más, sin gastar anticuerpo</SelectItem>
                      <SelectItem value="percent">+ %</SelectItem>
                      <SelectItem value="extra">n + muestras</SelectItem>
                    </SelectContent>
                  </Select>
                  {(panel.surplus_mode === "percent" || panel.surplus_mode === "extra") && (
                    <Input
                      type="number"
                      min={0}
                      className="w-24"
                      value={panel.surplus_value}
                      onChange={(e) => update({ surplus_value: Math.max(0, Number(e.target.value) || 0) })}
                    />
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {panel.surplus_mode === "auto"
                    ? `Sobran ${calc.mixes
                        .map((m) => `${fmtUl(m.excess)} µL en ${m.mix.code} (anticuerpos un ${Math.round((100 * m.excess) / (m.capacity + m.excess || 1))} % más diluidos)`)
                        .join(", ")}.`
                    : `Se calcula para ${fmtUl(calc.n)} muestras.`}
                </p>
              </div>
              <div className="space-y-1 sm:col-span-2 lg:col-span-4">
                <Label className="text-xs">Mixes: Vf = volumen final de tinción por muestra · Vm = volumen de mix por muestra (µL)</Label>
                <div className="flex flex-wrap gap-3">
                  {panel.mixes.map((m) => (
                    <div key={m.id} className="flex items-center gap-1 text-xs">
                      <span className="font-semibold">{m.code}</span>
                      <span>Vf</span>
                      <Input
                        type="number"
                        min={1}
                        className="h-8 w-16"
                        value={m.final_volume_ul}
                        onChange={(e) =>
                          update({ mixes: panel.mixes.map((x) => (x.id === m.id ? { ...x, final_volume_ul: Number(e.target.value) || 1 } : x)) })
                        }
                      />
                      <span>Vm</span>
                      <Input
                        type="number"
                        min={1}
                        className="h-8 w-16"
                        value={m.mix_volume_ul}
                        onChange={(e) =>
                          update({ mixes: panel.mixes.map((x) => (x.id === m.id ? { ...x, mix_volume_ul: Number(e.target.value) || 1 } : x)) })
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            </section>

            <div className="overflow-x-auto rounded-md border">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th className="p-2 text-left">Detector</th>
                    <th className="p-2 text-left">Fluorocromo</th>
                    <th className="p-2 text-left">Marcador</th>
                    <th className="p-2 text-left">Dilución 1:</th>
                    <th className="p-2 text-right">Por muestra (µL)</th>
                    {panel.mixes.map((m) => (
                      <th key={m.id} className="p-2 text-right" title="Pulsa la celda de una fila para meter o sacar el anticuerpo de este mix">
                        {m.code}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {panel.rows.length === 0 && (
                    <tr>
                      <td colSpan={5 + panel.mixes.length} className="p-6 text-center text-muted-foreground">
                        Panel vacío. Añade marcadores en «Marcadores y fluorocromos».
                      </td>
                    </tr>
                  )}
                  {lasersShown.map((laser) => {
                    const rs = sortedRows.filter((r) => rowLaser(r) === laser);
                    if (rs.length === 0) return null;
                    return (
                      <React.Fragment key={laser}>
                        <tr className={cn("border-b text-xs font-semibold", LASER_STYLE[laser] ?? "bg-muted")}>
                          <td colSpan={5 + panel.mixes.length} className="px-2 py-1">
                            {laser}
                            {detectorList.find((d) => d.laser_name === laser) && ` (${detectorList.find((d) => d.laser_name === laser)!.laser_nm})`}
                          </td>
                        </tr>
                        {rs.map((r) => {
                          const v = calc.rows.get(r.id) ?? {};
                          const perSample = [...new Set(Object.values(v).map((x) => fmtUl(x.perSample)))];
                          return (
                            <tr key={r.id} className={cn("border-b", r.highlight && "bg-yellow-100 dark:bg-yellow-900/40")}>
                              <td className="p-1.5 pl-2 tabular-nums">{r.detector ?? "—"}</td>
                              <td className="p-1.5 font-medium">{(r.fluorochrome_id && fluorName.get(r.fluorochrome_id)) || "—"}</td>
                              <td className="p-1.5">{r.marker}</td>
                              <td className="p-1.5">
                                <Input
                                  className="h-8 w-20"
                                  inputMode="decimal"
                                  aria-label={`Dilución de ${r.marker}`}
                                  defaultValue={r.dilution ?? ""}
                                  key={`${r.id}-${r.dilution}`}
                                  onBlur={(e) => {
                                    const d = numInput(e.target.value);
                                    if (d !== r.dilution) updateRow(r.id, { dilution: d });
                                  }}
                                />
                                {(() => {
                                  const use = r.product_id
                                    ? pickDilutionUse(dilutions.data?.get(r.product_id) ?? [], panel.tissue ?? null, panel.id)
                                    : null;
                                  if (!use || use.dilution === r.dilution) return null;
                                  return (
                                    <button
                                      type="button"
                                      className="mt-0.5 block text-left text-[10px] text-muted-foreground underline-offset-2 hover:underline"
                                      title="Usar esta dilución"
                                      onClick={() => updateRow(r.id, { dilution: use.dilution })}
                                    >
                                      1:{use.dilution} en {use.panel}
                                      {use.tissue ? ` (${use.tissue})` : ""}
                                    </button>
                                  );
                                })()}
                              </td>
                              <td className="p-1.5 text-right tabular-nums">{perSample.length ? perSample.join(" / ") : "—"}</td>
                              {panel.mixes.map((m) => {
                                const inMix = r.mix_ids.includes(m.id);
                                return (
                                  <td key={m.id} className={cn("p-0 text-right tabular-nums", !inMix && "bg-muted/60")}>
                                    <button
                                      type="button"
                                      aria-pressed={inMix}
                                      aria-label={`${r.marker} en ${m.code}`}
                                      title={inMix ? `Quitar de ${m.code}` : `Añadir a ${m.code}`}
                                      className="h-9 w-full min-w-16 px-1.5 text-right hover:bg-primary/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                                      onClick={() =>
                                        updateRow(r.id, { mix_ids: inMix ? r.mix_ids.filter((x) => x !== m.id) : [...r.mix_ids, m.id] })
                                      }
                                    >
                                      {inMix ? (v[m.id] ? fmtUl(v[m.id].total) : "✓") : ""}
                                    </button>
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <section className="space-y-2 rounded-md border p-3">
                <h2 className="text-sm font-semibold">Reactivos y viabilidad</h2>
                <p className="text-xs text-muted-foreground">
                  µL por muestra dentro de cada mix. Déjalo vacío si el reactivo no va en ese mix o se añade aparte.
                </p>
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr>
                      <th className="text-left">Reactivo</th>
                      {panel.mixes.map((m) => (
                        <th key={m.id} className="text-left">
                          {m.code}
                          <div className="font-normal">{brilliantByMix.get(m.id) ?? 0} Brilliant</div>
                        </th>
                      ))}
                      <th className="text-right">Total µL</th>
                      <th className="pl-2 text-left">Nota</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {panel.reagents.map((g) => {
                      const v = calc.reagents.get(g.id) ?? {};
                      const total = Object.values(v).reduce((s, x) => s + x.total, 0);
                      return (
                        <tr key={g.id}>
                          <td className="py-1 pr-1">
                            <Input className="h-8" value={g.name} onChange={(e) => updateReagent(g.id, { name: e.target.value })} />
                          </td>
                          {panel.mixes.map((m) => (
                            <td key={m.id} className="py-1 pr-1">
                              <Input
                                className="h-8 w-16"
                                inputMode="decimal"
                                aria-label={`µL por muestra de ${g.name} en ${m.code}`}
                                defaultValue={g.ul_per_sample[m.id] ?? ""}
                                key={`${g.id}-${m.id}-${g.ul_per_sample[m.id] ?? ""}`}
                                onBlur={(e) => {
                                  const ul = numInput(e.target.value);
                                  if ((ul ?? undefined) === g.ul_per_sample[m.id]) return;
                                  const next = { ...g.ul_per_sample };
                                  if (ul === null) delete next[m.id];
                                  else next[m.id] = ul;
                                  updateReagent(g.id, { ul_per_sample: next });
                                }}
                              />
                            </td>
                          ))}
                          <td className="text-right tabular-nums">{total > 0 ? fmtUl(total) : "—"}</td>
                          <td className="py-1 pl-2">
                            <Input
                              className="h-8"
                              value={g.notes ?? ""}
                              placeholder={g.kind === "viability" ? "1:2000" : ""}
                              onChange={(e) => updateReagent(g.id, { notes: e.target.value || null })}
                            />
                          </td>
                          <td className="text-right">
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Quitar ${g.name}`}
                              onClick={() => update({ reagents: panel.reagents.filter((x) => x.id !== g.id) })}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["Mouse Serum", "blocking", null],
                      ["TruStain FcX", "blocking", null],
                      ["SB Staining Buffer", "buffer", null],
                      ["Zombie NIR", "viability", "1:2000"],
                      ["Live/Dead Aqua", "viability", null],
                      ["Otro", "other", null],
                    ] as [string, ReagentKind, string | null][]
                  ).map(([name, kind, notes]) => (
                    <Button
                      key={name}
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        update({
                          reagents: [
                            ...panel.reagents,
                            { id: newId(), name: name === "Otro" ? "" : name, kind, ul_per_sample: {}, notes, sort_order: panel.reagents.length },
                          ],
                        })
                      }
                    >
                      <Plus className="mr-1 h-3 w-3" /> {name}
                    </Button>
                  ))}
                </div>
              </section>

              <section className="space-y-2 rounded-md border p-3">
                <h2 className="text-sm font-semibold">Resumen · {fmtUl(calc.n)} muestras</h2>
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr>
                      <th className="text-left">µL</th>
                      {calc.mixes.map((m) => (
                        <th key={m.mix.id} className="text-right">
                          {m.mix.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {[...calc.lasers, "Sin detector"]
                      .filter((l) => calc.mixes.some((m) => m.byLaser[l]))
                      .map((l) => (
                        <tr key={l}>
                          <td>{l}</td>
                          {calc.mixes.map((m) => (
                            <td key={m.mix.id} className="text-right">
                              {fmtUl(m.byLaser[l] ?? 0)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    <tr>
                      <td>Reactivos</td>
                      {calc.mixes.map((m) => (
                        <td key={m.mix.id} className="text-right">
                          {fmtUl(m.reagents)}
                        </td>
                      ))}
                    </tr>
                    <tr className="border-t font-medium">
                      <td>Total anticuerpos + reactivos</td>
                      {calc.mixes.map((m) => (
                        <td key={m.mix.id} className={cn("text-right", m.overflow && "text-red-600")}>
                          {fmtUl(m.total)}
                        </td>
                      ))}
                    </tr>
                    <tr className="text-muted-foreground">
                      <td>Capacidad (Vm × n)</td>
                      {calc.mixes.map((m) => (
                        <td key={m.mix.id} className="text-right">
                          {fmtUl(m.capacity)}
                        </td>
                      ))}
                    </tr>
                    <tr className="font-semibold text-red-600">
                      <td>Buffer para completar</td>
                      {calc.mixes.map((m) => (
                        <td key={m.mix.id} className="text-right">
                          {m.overflow ? `No cabe (${fmtUl(m.buffer)})` : `${fmtUl(m.buffer)} ${m.mix.buffer_name}`}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </section>
            </div>
          </div>
        )}

        {/* --------------------------------------------- 4 · Revisión y pedido */}
        {step === "review" && (
          <div className="space-y-4">
            <section className="space-y-1 rounded-md border p-3 text-sm">
              <h2 className="text-sm font-semibold">Avisos ({warnings.length})</h2>
              {warnings.length === 0 && <p className="text-muted-foreground">Sin avisos: el panel no tiene conflictos.</p>}
              {errors.map((w, i) => (
                <p key={`e${i}`} className="flex items-start gap-2 text-red-700 dark:text-red-300">
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0" /> {w.message}
                </p>
              ))}
              {soft.map((w, i) => (
                <p key={`w${i}`} className="flex items-start gap-2 text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {w.message}
                </p>
              ))}
            </section>
            <div className="grid gap-4 lg:grid-cols-2">
              <section className="space-y-2 rounded-md border p-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Lista de pedido ({toOrder.length})</h2>
                  <Button size="sm" disabled={reorderItems.length === 0} onClick={() => setReorderOpen(true)}>
                    <ShoppingCart className="mr-1 h-4 w-4" /> Crear pedido
                  </Button>
                </div>
                {toOrder.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Todo el panel está en stock.</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {toOrder.map((r) => {
                      const p = r.product_id ? productById.get(r.product_id) : undefined;
                      const price = p ? prices.data?.get(p.id)?.unit_price : undefined;
                      return (
                        <li key={r.id}>
                          {p ? abLabel(p) : [r.marker, r.fluorochrome_id && fluorName.get(r.fluorochrome_id)].filter(Boolean).join(" ")}
                          <span className="text-xs text-muted-foreground">
                            {" · "}
                            {p
                              ? [p.vendor_name, p.catalog_number, p.format, price != null ? `${price} € (último pedido)` : null].filter(Boolean).join(" · ")
                              : "sin referencia: no está en el inventario"}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
              <section className="space-y-2 rounded-md border p-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Etiquetas</h2>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={labels.length === 0}
                    onClick={async () => {
                      await navigator.clipboard.writeText(labels.join("\n"));
                      toast.success("Etiquetas copiadas.");
                    }}
                  >
                    <Copy className="mr-1 h-4 w-4" /> Copiar
                  </Button>
                </div>
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap text-xs">{labels.join("\n") || "—"}</pre>
              </section>
            </div>
          </div>
        )}
      </div>

      {/* Barra inferior */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2">
        {canManage ? (
          <Button variant="outline" onClick={onSave} disabled={save.isPending}>
            {save.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Guardar
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="outline" disabled={stepIndex === 0} onClick={() => setStep(STEPS[stepIndex - 1][0])}>
            <ArrowLeft className="mr-1 h-4 w-4" /> Atrás
          </Button>
          <Button disabled={stepIndex === STEPS.length - 1} onClick={() => setStep(STEPS[stepIndex + 1][0])}>
            Siguiente <ArrowRight className="ml-1 h-4 w-4" />
          </Button>
        </div>
      </div>

      <ReorderDialog isOpen={reorderOpen} onOpenChange={setReorderOpen} items={reorderItems} />
      <ImportSpectrumDialog
        open={spectrumFor !== null}
        onOpenChange={(o) => !o && setSpectrumFor(null)}
        fluorochrome={spectrumFor}
        detectors={detectorList}
        cytometerId={panel.cytometer_id}
        currentSource={(spectrumFor && spectraSources.data?.get(spectrumFor.id)) ?? null}
        onSaved={(detector) => spectrumFor && applySpectrumDetector(spectrumFor.id, detector)}
      />
    </div>
  );
};

export default PanelEditor;
