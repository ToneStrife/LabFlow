# Genera supabase/migrations/20261129122000_paneles_tejido.sql.
#
# Añade el tejido al panel. save_panel se toma de 20261129113000 (ya con permisos
# por lab) y solo se le añade el campo, para no mantener dos copias a mano.
# Uso: python -I scripts/generar-paneles-tejido.py
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
MIG = ROOT / "supabase" / "migrations"
src = (MIG / "20261129113000_citometria_por_lab.sql").read_text(encoding="utf-8")
fn = re.search(r"CREATE OR REPLACE FUNCTION public\.save_panel\(p jsonb\).*?\n\$\$;\n", src, re.S).group(0)


def sub(old, new):
    global fn
    assert fn.count(old) == 1, (old[:70], fn.count(old))
    fn = fn.replace(old, new)


sub("      notes         = nullif(trim(coalesce(p ->> 'notes', '')), ''),\n",
    "      notes         = nullif(trim(coalesce(p ->> 'notes', '')), ''),\n"
    "      tissue        = nullif(trim(coalesce(p ->> 'tissue', '')), ''),\n")
sub("n_samples, surplus_mode, surplus_value, notes, parent_panel_id)", "n_samples, surplus_mode, surplus_value, notes, parent_panel_id, tissue)")
sub("AND public._panel_visible(id))\n    )\n", "AND public._panel_visible(id)),\n      nullif(trim(coalesce(p ->> 'tissue', '')), '')\n    )\n")

HEAD = """-- Paneles: tejido o tipo de muestra
-- =================================================================
-- GENERADO por scripts/generar-paneles-tejido.py. No editar a mano.
--
-- La dilución de un anticuerpo depende del tejido (PBMC, sangre total, bazo...).
-- Con el tejido apuntado en cada panel, al montar uno nuevo se puede proponer la
-- dilución que ya se usó con ese anticuerpo en otro panel del mismo tejido.
ALTER TABLE public.panels ADD COLUMN IF NOT EXISTS tissue text;
COMMENT ON COLUMN public.panels.tissue IS 'Tejido o tipo de muestra (PBMC, sangre total...). Sirve para proponer diluciones entre paneles.';

"""
TAIL = """
REVOKE ALL ON FUNCTION public.save_panel(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_panel(jsonb) TO authenticated;
"""
out = MIG / "20261129122000_paneles_tejido.sql"
out.write_text(HEAD + fn + TAIL, encoding="utf-8", newline="\n")
print("Escrito:", out.name)
