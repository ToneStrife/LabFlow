"""Genera la migración de semilla del inventario de anticuerpos a partir de
docs/referencia/Aurora Panels 3L Granada.xlsx (lista de la derecha de cada hoja).

Uso (desde la raíz del repo):
    python -I scripts/generar-semilla-anticuerpos.py

Solo lee el Excel. Escribe supabase/migrations/20261128110000_anticuerpos_semilla.sql
y un resumen por pantalla. Requiere openpyxl.
"""
import re
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
XLSX = ROOT / "docs" / "referencia" / "Aurora Panels 3L Granada.xlsx"
OUT = ROOT / "supabase" / "migrations" / "20261128110000_anticuerpos_semilla.sql"

MOJIBAKE = {"Îº": "κ", "Î¼g": "µg", "Î¼": "µ", "Â": "", "\xa0": " "}
VENDOR_FIX = {"miltenyi": "Miltenyi Biotec"}


def clean(v):
    """Texto limpio: arregla codificación, μ (griega) -> µ (micro), espacios."""
    if v is None:
        return None
    s = str(v)
    for bad, good in MOJIBAKE.items():
        s = s.replace(bad, good)
    s = s.replace("μ", "µ")
    s = re.sub(r"\s+", " ", s).strip()
    return s or None


def vendor_of(company):
    c = clean(company)
    if not c:
        return None
    c = re.sub(r"\s*\[[^\]]*\]\s*$", "", c).strip()
    if c.lower().startswith("custom reagent") or c in ("-", ""):
        return None
    return VENDOR_FIX.get(c.lower(), c)


def price_of(v):
    s = clean(v)
    if not s:
        return None
    m = re.fullmatch(r"\$?\s*([\d.,]+)", s)
    return float(m.group(1).replace(",", "")) if m else None


def catalog_of(v):
    s = clean(v)
    return None if s in (None, "0", "-") else s


def marker_of(s):
    s = clean(s)
    return re.sub(r"\s*-\s*", "-", s) if s and re.search(r"[A-Za-z] -[A-Za-z]", s) else s


def find_header(ws):
    for r in range(1, ws.max_row + 1):
        for c in range(1, ws.max_column + 1):
            if ws.cell(r, c).value == "Laser/Ex Filter":
                return r, c
    return None


rows = []  # dicts


def add(**kw):
    kw["marker"] = marker_of(kw["marker"])
    if kw["marker"] and kw.get("fluor"):
        rows.append(kw)


wb = openpyxl.load_workbook(XLSX, data_only=True)
for ws in wb:
    hdr = find_header(ws)
    if hdr:  # Formato A: exportación limpia del Full Spectrum Viewer
        r0, c0 = hdr
        for r in range(r0 + 1, ws.max_row + 1):
            v = [ws.cell(r, c0 + i).value for i in range(13)]
            if all(x is None for x in v):
                continue
            add(sheet=ws.title, channel=clean(v[1]), marker=v[3], fluor=clean(v[4]),
                host=clean(v[5]), isotype=clean(v[6]), clone=clean(v[7]),
                vendor=vendor_of(v[8]), custom=str(v[8] or "").lower().startswith("custom"),
                catalog=catalog_of(v[9]), size=clean(v[10]),
                price=price_of(v[11]), currency="USD")
        continue
    # Formato B: columnas partidas (Em|Filter, Host|anti-X, Isotype|κ, Size|unidad)
    start = None
    for r in range(1, ws.max_row + 1):
        if ws.cell(r, 23).value == "Channel":
            start = r
    if not start:
        continue
    for r in range(start + 1, ws.max_row + 1):
        t = [ws.cell(r, c).value for c in range(23, 36)]
        if t[0] is None:
            continue
        channel, marker, fluor = clean(t[0]), t[1], clean(t[2])
        rest = t[3:]
        toks = [x for x in rest]
        if "Custom" in toks:  # reactivo personalizado: el resto va desplazado
            i = toks.index("Custom")
            host = clean(" ".join(str(x) for x in toks[:i])) if i else None
            after = toks[toks.index("-") + 1:] if "-" in toks else []
            vendor = vendor_of(after[0]) if after and isinstance(after[0], str) else None
            catalog = catalog_of(after[1]) if len(after) > 1 else (catalog_of(after[0]) if after and not isinstance(after[0], str) else None)
            if marker == "Fixable":  # «Fixable Live/Dead NIR»
                marker, fluor = "Live/Dead NIR", "Live/Dead NIR"
            add(sheet=ws.title, channel=channel, marker=marker, fluor=fluor, host=host,
                isotype=None, clone=None, vendor=vendor, custom=True, catalog=catalog,
                size=None, price=None, currency="USD")
            continue
        host = clean(f"{toks[0] or ''} {toks[1] or ''}")
        iso = clean(f"{toks[2] or ''} {toks[3] or ''}")
        size = clean(f"{toks[7] or ''} {toks[8] or ''}") if toks[7] is not None else None
        add(sheet=ws.title, channel=channel, marker=marker, fluor=fluor, host=host,
            isotype=iso, clone=clean(toks[4]), vendor=vendor_of(toks[5]), custom=False,
            catalog=catalog_of(toks[6]), size=size, price=None, currency="USD")


def norm(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


# Deduplicar: misma referencia (casa + catálogo) o, sin catálogo, mismo marcador+fluorocromo+clon
seen, products = {}, []
for p in rows:
    key = (norm(p["vendor"]), norm(p["catalog"])) if p["vendor"] and p["catalog"] else \
          ("-", norm(p["marker"]), norm(p["fluor"]), norm(p["clone"]), norm(p["vendor"]), norm(p["catalog"]))
    if key in seen:
        old = seen[key]
        for k in ("host", "isotype", "clone", "size", "price"):
            old[k] = old[k] or p[k]
        old["sheets"].add(p["sheet"])
        continue
    p["sheets"] = {p["sheet"]}
    seen[key] = p
    products.append(p)


def q(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


# Fluorocromos y su detector según la lista (solo se usa para los que no estén ya en la configuración)
fluor_channel = {}
for p in products:
    fluor_channel.setdefault(norm(p["fluor"]), (p["fluor"], p["channel"]))

BV = {"421": "BV421", "480": "BV480", "510": "BV510", "570": "BV570", "605": "BV605",
      "650": "BV650", "711": "BV711", "750": "BV750", "785": "BV785"}

sql = [
    "-- Semilla del inventario de anticuerpos (fase 2).",
    "-- Generada por scripts/generar-semilla-anticuerpos.py desde",
    "-- docs/referencia/Aurora Panels 3L Granada.xlsx. No edites a mano: vuelve a generarla.",
    "-- Todos los productos entran como seeded = true (sin vial registrado).",
    "-- El precio NO se importa: sale de los pedidos de LabFlow (ab_last_prices).",
    "-- Idempotente: no duplica lo que ya exista.",
    "",
    "-- Alias de nombres largos vistos en las hojas",
    "INSERT INTO public.fluorochrome_aliases (alias_norm, alias, fluorochrome_id)",
    "SELECT public.ab_norm(a.alias), a.alias, f.id",
    "  FROM (VALUES",
    ",\n".join(f"  ('Brilliant Violet {k}', '{v}')" for k, v in BV.items()) +
    ",\n  ('RealBlue 744', 'RB744'), ('Spark NIR 685', 'Spark NIR 685')",
    ") AS a(alias, canon)",
    "  JOIN public.fluorochromes f ON public.ab_norm(f.name) = public.ab_norm(a.canon)",
    " WHERE public.ab_norm(a.alias) <> public.ab_norm(f.name)",
    "ON CONFLICT DO NOTHING;",
    "",
    "-- Fluorocromos que aparecen en las hojas y aún no existen (sin verificar)",
    "INSERT INTO public.fluorochromes (name, verified)",
    "SELECT n, false FROM (VALUES",
    ",\n".join(f"  ({q(name)})" for name, _ in sorted(fluor_channel.values(), key=lambda x: x[0])),
    ") AS v(n)",
    " WHERE public.ab_fluorochrome_id(n) IS NULL",
    "ON CONFLICT DO NOTHING;",
    "",
    "-- Detector de los fluorocromos nuevos, según la lista de la hoja (sin verificar)",
    "INSERT INTO public.detector_fluorochromes (cytometer_id, detector, fluorochrome_id, verified, show_in_sheet, note)",
    "SELECT 'nl3l', v.det, public.ab_fluorochrome_id(v.n), false, true, 'Asignado según la lista de la hoja: revisar'",
    "  FROM (VALUES",
    ",\n".join(f"  ({q(name)}, {q(ch)})" for name, ch in sorted(fluor_channel.values(), key=lambda x: x[0]) if ch),
    ") AS v(n, det)",
    "  JOIN public.cytometer_detectors d ON d.cytometer_id = 'nl3l' AND d.detector = v.det",
    " WHERE public.ab_fluorochrome_id(v.n) IS NOT NULL",
    "   AND NOT EXISTS (SELECT 1 FROM public.detector_fluorochromes x",
    "                    WHERE x.cytometer_id = 'nl3l' AND x.fluorochrome_id = public.ab_fluorochrome_id(v.n))",
    "ON CONFLICT DO NOTHING;",
    "",
    "-- Productos",
    "INSERT INTO public.ab_products",
    "  (marker, fluorochrome_id, clone, host_target, isotype, vendor_name, catalog_number,",
    "   format, notes, seeded)",
    "SELECT v.marker, public.ab_fluorochrome_id(v.fluor), v.clone, v.host, v.iso, v.vendor, v.cat,",
    "       v.fmt, v.notes, true",
    "  FROM (VALUES",
]
vals = []
for p in products:
    note = "Importado de: " + ", ".join(sorted(p["sheets"]))
    if p["custom"]:
        note += ". Reactivo personalizado."
    vals.append("  (" + ", ".join(q(x) for x in (
        p["marker"], p["fluor"], p["clone"], p["host"], p["isotype"], p["vendor"],
        p["catalog"], p["size"], note)) + ")")
sql.append(",\n".join(vals))
sql += [
    ") AS v(marker, fluor, clone, host, iso, vendor, cat, fmt, notes)",
    " WHERE NOT EXISTS (",
    "   SELECT 1 FROM public.ab_products p",
    "    WHERE lower(p.marker) = lower(v.marker)",
    "      AND p.fluorochrome_id IS NOT DISTINCT FROM public.ab_fluorochrome_id(v.fluor)",
    "      AND coalesce(lower(p.clone), '') = coalesce(lower(v.clone), '')",
    "      AND coalesce(lower(p.vendor_name), '') = coalesce(lower(v.vendor), '')",
    "      AND coalesce(lower(p.catalog_number), '') = coalesce(lower(v.cat), ''));",
    "",
]
OUT.write_text("\n".join(sql), encoding="utf-8", newline="\n")

print(f"{len(rows)} filas leídas, {len(products)} productos únicos -> {OUT.relative_to(ROOT)}")
for p in products:
    print(f"  {p['marker']:<14}{(p['fluor'] or ''):<20}{(p['clone'] or ''):<18}{(p['vendor'] or '-'):<18}{p['catalog'] or '-':<14}{p['size'] or '-':<18}")
sys.exit(0)
