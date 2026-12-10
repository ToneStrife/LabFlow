import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { DEFAULT_CYTOMETER_ID } from "@/hooks/use-antibodies";
import type { DilutionUse, Panel, PanelMix, PanelReagent, PanelRow } from "@/lib/panel-calc";
import type { ExcelDetector } from "@/lib/panel-excel";
import type { Signature } from "@/lib/spectral";

const fail = (e: { message: string } | null): never => {
  throw new Error(e?.message ?? "Error desconocido");
};

export interface PanelListItem {
  id: string;
  name: string;
  version: string | null;
  owner_name: string | null;
  panel_date: string;
  n_samples: number;
  updated_at: string;
  parent_panel_id: string | null;
}

export const usePanels = () =>
  useQuery<PanelListItem[], Error>({
    queryKey: ["panels"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("panels")
        .select("id, name, version, owner_name, panel_date, n_samples, updated_at, parent_panel_id")
        .order("updated_at", { ascending: false });
      if (error) fail(error);
      return (data ?? []) as PanelListItem[];
    },
  });

const num = (v: unknown): number => Number(v);
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export const usePanel = (id: string | undefined) =>
  useQuery<Panel, Error>({
    queryKey: ["panel", id],
    enabled: Boolean(id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("panels")
        .select("*, panel_mixes(*), panel_rows(*), panel_reagents(*)")
        .eq("id", id!)
        .single();
      if (error) fail(error);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const d = data as any;
      const bySort = <T extends { sort_order: number }>(a: T, b: T) => a.sort_order - b.sort_order;
      return {
        id: d.id,
        lab_id: d.lab_id,
        cytometer_id: d.cytometer_id,
        name: d.name,
        version: d.version,
        owner_name: d.owner_name,
        panel_date: d.panel_date,
        n_samples: d.n_samples,
        surplus_mode: d.surplus_mode,
        surplus_value: num(d.surplus_value),
        notes: d.notes,
        tissue: d.tissue ?? null,
        parent_panel_id: d.parent_panel_id,
        updated_at: d.updated_at,
        // Postgres devuelve los numeric como texto: se convierten aquí una vez.
        mixes: (d.panel_mixes as PanelMix[])
          .map((m) => ({ ...m, final_volume_ul: num(m.final_volume_ul), mix_volume_ul: num(m.mix_volume_ul) }))
          .sort(bySort),
        rows: (d.panel_rows as PanelRow[])
          .map((r) => ({ ...r, mix_ids: r.mix_ids ?? [], dilution: numOrNull(r.dilution) }))
          .sort(bySort),
        reagents: (d.panel_reagents as PanelReagent[])
          .map((g) => ({
            ...g,
            ul_per_sample: Object.fromEntries(Object.entries(g.ul_per_sample ?? {}).map(([m, v]) => [m, num(v)])),
          }))
          .sort(bySort),
      } satisfies Panel;
    },
  });

export const useSavePanel = () => {
  const qc = useQueryClient();
  return useMutation<string, Error, Panel>({
    mutationFn: async (panel) => {
      const payload = {
        ...panel,
        // Si el panel ya existía, el servidor rechaza el guardado cuando otra
        // persona lo ha cambiado desde que lo abrimos.
        expected_updated_at: panel.id ? panel.updated_at ?? null : null,
        rows: panel.rows.map((r, i) => ({ ...r, sort_order: i })),
        reagents: panel.reagents.map((g, i) => ({ ...g, sort_order: i })),
      };
      const { data, error } = await supabase.rpc("save_panel", { p: payload });
      if (error) fail(error);
      return data as string;
    },
    onSuccess: (id) => {
      qc.invalidateQueries({ queryKey: ["panels"] });
      qc.invalidateQueries({ queryKey: ["panel", id] });
      qc.invalidateQueries({ queryKey: ["panel_dilutions"] });
      toast.success("Panel guardado.");
    },
    onError: (e) => toast.error("No se pudo guardar el panel.", { description: e.message }),
  });
};

export const useDeletePanel = () => {
  const qc = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: async (id) => {
      const { error } = await supabase.from("panels").delete().eq("id", id);
      if (error) fail(error);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["panels"] });
      toast.success("Panel eliminado.");
    },
    onError: (e) => toast.error("No se pudo eliminar el panel.", { description: e.message }),
  });
};

export const useDetectors = (cytometerId = DEFAULT_CYTOMETER_ID) =>
  useQuery<ExcelDetector[], Error>({
    queryKey: ["cytometer_detectors", cytometerId],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cytometer_detectors")
        .select("detector, laser_nm, laser_name, sort_order, center_nm, bandwidth_nm")
        .eq("cytometer_id", cytometerId)
        .order("sort_order");
      if (error) fail(error);
      const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
      return ((data ?? []) as ExcelDetector[]).map((d) => ({
        ...d,
        center_nm: num(d.center_nm),
        bandwidth_nm: num(d.bandwidth_nm),
      }));
    },
  });

interface SpectrumRow {
  fluorochrome_id: string;
  signature: Signature;
  source: string;
}

const SPECTRA_KEY = ["fluorochrome_spectra"];
const SPECTRA_STALE_MS = 60 * 60_000;
const fetchSpectra = async (): Promise<SpectrumRow[]> => {
  const { data, error } = await supabase.from("fluorochrome_spectra").select("fluorochrome_id, signature, source");
  if (error) fail(error);
  return (data ?? []) as SpectrumRow[];
};
const signaturesById = (rows: SpectrumRow[]) => new Map(rows.map((s) => [s.fluorochrome_id, s.signature]));
const sourcesById = (rows: SpectrumRow[]) => new Map(rows.map((s) => [s.fluorochrome_id, s.source]));

/** Firmas espectrales: fluorochrome_id -> firma. */
export const useSpectra = () =>
  useQuery<SpectrumRow[], Error, Map<string, Signature>>({
    queryKey: SPECTRA_KEY,
    staleTime: SPECTRA_STALE_MS,
    queryFn: fetchSpectra,
    select: signaturesById,
  });

/** De dónde sale cada firma: fluorochrome_id -> fuente (Cytek, importada, estimada…). */
export const useSpectraSources = () =>
  useQuery<SpectrumRow[], Error, Map<string, string>>({
    queryKey: SPECTRA_KEY,
    staleTime: SPECTRA_STALE_MS,
    queryFn: fetchSpectra,
    select: sourcesById,
  });

export interface SaveSpectrumInput {
  fluorochromeId: string;
  signature: Signature;
  excitationLasers: number[];
  source: string;
  /** Detector de pico: pasa a ser el del fluorocromo salvo que Cytek ya lo tuviera verificado. */
  peakDetector: string | null;
  cytometerId?: string;
}

/**
 * Guarda (o sustituye) el perfil espectral de un fluorocromo y, si su detector
 * no estaba verificado, lo mueve al de pico. Devuelve el detector con el que queda.
 */
export const useSaveSpectrum = () => {
  const qc = useQueryClient();
  return useMutation<string | null, Error, SaveSpectrumInput>({
    mutationFn: async ({ fluorochromeId, signature, excitationLasers, source, peakDetector, cytometerId = DEFAULT_CYTOMETER_ID }) => {
      const { error } = await supabase.from("fluorochrome_spectra").upsert(
        {
          fluorochrome_id: fluorochromeId,
          signature,
          excitation_lasers: excitationLasers,
          source,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "fluorochrome_id" },
      );
      if (error) fail(error);

      const { data: current, error: readErr } = await supabase
        .from("detector_fluorochromes")
        .select("detector, verified")
        .eq("cytometer_id", cytometerId)
        .eq("fluorochrome_id", fluorochromeId)
        .maybeSingle();
      if (readErr) fail(readErr);
      let detector = (current?.detector as string | undefined) ?? null;
      if (peakDetector && !current?.verified && detector !== peakDetector) {
        const table = supabase.from("detector_fluorochromes");
        // Si ya tenía fila solo cambia el detector: no se toca si sale o no en la hoja.
        const { error: detErr } = current
          ? await table.update({ detector: peakDetector }).eq("cytometer_id", cytometerId).eq("fluorochrome_id", fluorochromeId)
          : await table.insert({ cytometer_id: cytometerId, fluorochrome_id: fluorochromeId, detector: peakDetector, verified: false, show_in_sheet: true });
        if (detErr) fail(detErr);
        detector = peakDetector;
      }
      return detector;
    },
    // También si falla a medias: la firma puede haberse guardado aunque el detector no.
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: SPECTRA_KEY }),
        qc.invalidateQueries({ queryKey: ["detector_fluorochromes"] }),
      ]),
    onSuccess: () => toast.success("Perfil espectral guardado."),
    onError: (e) => toast.error("No se pudo guardar el perfil espectral.", { description: e.message }),
  });
};

/** Diluciones ya usadas con cada anticuerpo en los paneles guardados: product_id -> usos. */
export const useDilutionHistory = () =>
  useQuery<Map<string, DilutionUse[]>, Error>({
    queryKey: ["panel_dilutions"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("panel_rows")
        .select("product_id, dilution, panels!inner(id, name, version, tissue, updated_at)")
        .not("product_id", "is", null)
        .not("dilution", "is", null);
      if (error) fail(error);
      const out = new Map<string, DilutionUse[]>();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const r of (data ?? []) as any[]) {
        const p = Array.isArray(r.panels) ? r.panels[0] : r.panels;
        if (!p) continue;
        const use: DilutionUse = {
          dilution: Number(r.dilution),
          tissue: p.tissue ?? null,
          panel: [p.name, p.version].filter(Boolean).join(" "),
          panel_id: p.id,
          updated_at: p.updated_at,
        };
        out.set(r.product_id, [...(out.get(r.product_id) ?? []), use]);
      }
      return out;
    },
  });
