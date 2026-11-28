"""Genera la migración con las firmas espectrales de Cytek.

Fuente: los dos CSV públicos del Cytek Full Spectrum Viewer
(https://spectrum.cytekbio.com), guardados en docs/referencia/cytek/.

Uso (desde la raíz del repo):
    python -I scripts/generar-firmas-cytek.py

Escribe supabase/migrations/20261128130000_cytek_firmas.sql. No edites esa
migración a mano: vuelve a generarla.
"""
import csv
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "docs" / "referencia" / "cytek"
OUT = ROOT / "supabase" / "migrations" / "20261128130000_cytek_firmas.sql"

# Detectores del citómetro 'nl3l' (3L 16V-14B-8R) y láseres que lo excitan
NL3L = re.compile(r"[VBR]\d+")
NL3L_LASERS = {405, 488, 640}


def q(v):
    return "NULL" if v is None else "'" + str(v).replace("'", "''") + "'"


lasers = {}
for r in list(csv.reader(open(SRC / "cytek-fluorochrome-lasers.csv", encoding="utf-8-sig")))[1:]:
    if r and r[0].strip():
        lasers[r[0].strip()] = [int(x) for x in re.findall(r"\d+", r[1] if len(r) > 1 else "")]

rows = list(csv.reader(open(SRC / "cytek-spectrum-5L.csv", encoding="utf-8-sig")))
hdr = [h.strip() for h in rows[0]]
fluors = []
for r in rows[1:]:
    if not r or not r[0].strip():
        continue
    name = re.sub(r"\s+", " ", r[0].strip())
    sig = {}
    for h, v in zip(hdr[1:], r[1:]):
        x = float(v.replace("%", "") or 0)
        if x > 0:  # los negativos del CSV son ruido de redondeo
            sig[h] = int(x) if x == int(x) else x
    lz = lasers.get(r[0].strip(), [])
    in3l = {k: v for k, v in sig.items() if NL3L.fullmatch(k)}
    # Detector primario en el 3L: el pico entre V/B/R, solo si alguno de sus láseres lo excita.
    peak = max(in3l, key=in3l.get) if in3l and (not lz or NL3L_LASERS & set(lz)) else None
    fluors.append((name, lz, sig, peak))

sql = [
    "-- Firmas espectrales de referencia (Cytek Full Spectrum Viewer).",
    "-- Generada por scripts/generar-firmas-cytek.py desde docs/referencia/cytek/*.csv",
    "-- (descargados de https://spectrum.cytekbio.com el 2026-11-28). No edites a mano.",
    "--",
    "-- * fluorochrome_spectra: firma normalizada (% del pico) por detector, en los 64",
    "--   canales del Aurora 5L (UV, V, B, YG, R). Solo se guardan los valores > 0.",
    "-- * detector_fluorochromes del citómetro 'nl3l' pasa a ser el canal de pico de",
    "--   Cytek entre V/B/R y queda verified = true. Esto CORRIGE la tabla copiada de",
    "--   la hoja (BV480 V4->V5, Zombie NIR R5->R6, BB515 B2->B1...).",
    "-- * Los fluorocromos sin firma (RB545, RB744, Red 718...) no se tocan: siguen",
    "--   sin verificar.",
    "",
    "CREATE TABLE IF NOT EXISTS public.fluorochrome_spectra (",
    "  fluorochrome_id   uuid PRIMARY KEY REFERENCES public.fluorochromes(id) ON DELETE CASCADE,",
    "  signature         jsonb NOT NULL,              -- {\"V1\": 63, \"V2\": 100, ...}",
    "  excitation_lasers integer[] NOT NULL DEFAULT '{}',",
    "  source            text NOT NULL,",
    "  updated_at        timestamptz NOT NULL DEFAULT now()",
    ");",
    "ALTER TABLE public.fluorochrome_spectra ENABLE ROW LEVEL SECURITY;",
    "DROP POLICY IF EXISTS fluorochrome_spectra_select ON public.fluorochrome_spectra;",
    "CREATE POLICY fluorochrome_spectra_select ON public.fluorochrome_spectra",
    "  FOR SELECT TO authenticated USING (public.has_permission('antibodies.view'));",
    "DROP POLICY IF EXISTS fluorochrome_spectra_write ON public.fluorochrome_spectra;",
    "CREATE POLICY fluorochrome_spectra_write ON public.fluorochrome_spectra",
    "  FOR ALL TO authenticated",
    "  USING (public.has_permission('panels.manage'))",
    "  WITH CHECK (public.has_permission('panels.manage'));",
    "",
    "-- Nombres de Cytek que en LabFlow ya existen con otro nombre",
    "INSERT INTO public.fluorochrome_aliases (alias_norm, alias, fluorochrome_id)",
    "SELECT public.ab_norm(a.alias), a.alias, f.id",
    "  FROM (VALUES ('V450', 'BD Horizon V450'), ('V500', 'BD Horizon V500'), ('R718', 'Red 718')) AS a(alias, canon)",
    "  JOIN public.fluorochromes f ON public.ab_norm(f.name) = public.ab_norm(a.canon)",
    "ON CONFLICT DO NOTHING;",
    "",
    "CREATE TEMP TABLE _cytek (name text, lasers integer[], signature jsonb, peak text) ON COMMIT DROP;",
    "INSERT INTO _cytek VALUES",
    ",\n".join(
        f"  ({q(n)}, '{{{','.join(map(str, lz))}}}', {q(json.dumps(sig, separators=(',', ':')))}::jsonb, {q(pk)})"
        for n, lz, sig, pk in fluors
    ) + ";",
    "",
    "INSERT INTO public.fluorochromes (name, verified)",
    "SELECT name, true FROM _cytek WHERE public.ab_fluorochrome_id(name) IS NULL",
    "ON CONFLICT DO NOTHING;",
    "",
    "INSERT INTO public.fluorochrome_spectra (fluorochrome_id, signature, excitation_lasers, source)",
    "SELECT DISTINCT ON (public.ab_fluorochrome_id(name))",
    "       public.ab_fluorochrome_id(name), signature, lasers, 'Cytek Full Spectrum Viewer (2026-11-28)'",
    "  FROM _cytek",
    " WHERE public.ab_fluorochrome_id(name) IS NOT NULL",
    "ON CONFLICT (fluorochrome_id) DO UPDATE",
    "  SET signature = EXCLUDED.signature, excitation_lasers = EXCLUDED.excitation_lasers,",
    "      source = EXCLUDED.source, updated_at = now();",
    "",
    "UPDATE public.fluorochromes f SET verified = true",
    "  FROM public.fluorochrome_spectra s WHERE s.fluorochrome_id = f.id AND NOT f.verified;",
    "",
    "-- Detector primario en el 3L = canal de pico de Cytek",
    "INSERT INTO public.detector_fluorochromes (cytometer_id, detector, fluorochrome_id, verified, note)",
    "SELECT DISTINCT ON (public.ab_fluorochrome_id(name))",
    "       'nl3l', peak, public.ab_fluorochrome_id(name), true, NULL",
    "  FROM _cytek",
    " WHERE peak IS NOT NULL AND public.ab_fluorochrome_id(name) IS NOT NULL",
    "ON CONFLICT (cytometer_id, fluorochrome_id) DO UPDATE",
    "  SET detector = EXCLUDED.detector, verified = true, note = NULL;",
    "",
]
OUT.write_text("\n".join(sql), encoding="utf-8", newline="\n")
print(f"{len(fluors)} fluorocromos, {sum(1 for f in fluors if f[3])} con detector en el 3L -> {OUT.relative_to(ROOT)}")
