# Genera supabase/migrations/20261129113000_citometria_por_lab.sql.
#
# La parte fija va aquí; save_panel se toma de 20261128140000_paneles.sql y se le
# cambian solo las comprobaciones de permiso, para no mantener dos copias a mano.
# Uso: python -I scripts/generar-citometria-por-lab.py
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
MIG = ROOT / "supabase" / "migrations"

src = (MIG / "20261128140000_paneles.sql").read_text(encoding="utf-8")
m = re.search(r"CREATE OR REPLACE FUNCTION public\.save_panel\(p jsonb\).*?\n\$\$;\n", src, re.S)
assert m, "no encuentro save_panel"
fn = m.group(0)


def sub(old, new):
    global fn
    assert fn.count(old) == 1, (old[:70], fn.count(old))
    fn = fn.replace(old, new)


sub("  v_actual timestamptz;\n", "  v_actual timestamptz;\n  v_lab uuid;\n")
sub("  IF NOT public.has_permission('panels.manage') THEN\n"
    "    RAISE EXCEPTION 'No tienes permiso para guardar paneles.';\n"
    "  END IF;\n",
    "  IF NOT public.my_lab_has_feature('citometria') THEN\n"
    "    RAISE EXCEPTION 'Tu laboratorio no tiene activada la citometría.';\n"
    "  END IF;\n")
sub("      RAISE EXCEPTION 'Panel no encontrado.';\n    END IF;\n",
    "      RAISE EXCEPTION 'Panel no encontrado.';\n    END IF;\n"
    "    IF NOT public.has_lab_permission('panels.manage', public.panel_lab(v_id)) THEN\n"
    "      RAISE EXCEPTION 'No tienes permiso para guardar paneles.';\n"
    "    END IF;\n")
sub("  ELSE\n    INSERT INTO public.panels\n",
    "  ELSE\n"
    "    -- Panel nuevo: en el lab que diga el cliente o, si no, en el único de la persona.\n"
    "    v_lab := coalesce(nullif(p ->> 'lab_id', '')::uuid, public.default_lab());\n"
    "    IF v_lab IS NULL THEN\n"
    "      RAISE EXCEPTION 'No se pudo determinar el laboratorio del panel.';\n"
    "    END IF;\n"
    "    IF NOT public.has_lab_permission('panels.manage', v_lab) THEN\n"
    "      RAISE EXCEPTION 'No tienes permiso para guardar paneles.';\n"
    "    END IF;\n"
    "    INSERT INTO public.panels\n")
sub("      nullif(p ->> 'lab_id', '')::uuid,\n", "      v_lab,\n")
sub("      (SELECT id FROM public.panels WHERE id = nullif(p ->> 'parent_panel_id', '')::uuid)\n",
    "      (SELECT id FROM public.panels\n"
    "        WHERE id = nullif(p ->> 'parent_panel_id', '')::uuid AND public._panel_visible(id))\n")

HEAD = r"""-- Citometría (anticuerpos y paneles) con aislamiento estricto por laboratorio
-- =================================================================
-- GENERADO por scripts/generar-citometria-por-lab.py. No editar a mano.
--
-- 20261129100000 quitó el acceso global de propietario y Admin y dejó solo la
-- pertenencia al lab. A las tablas de citometría les puso la puerta de la función
-- («citometria»), pero sus políticas propias seguían dejando pasar a propietario
-- y Admin, y a cualquiera cuando el producto o el panel no tenían laboratorio.
--
-- Desde aquí:
--   · Todo producto y todo panel pertenece a un lab (se rellena solo al crear).
--   · Un vial es del lab de su producto.
--   · Ver y escribir dependen de has_lab_permission(permiso, lab): la matriz
--     global Y ser miembro del lab (el admin del lab conserva su trabajo).
--   · Las funciones SECURITY DEFINER (save_panel) comprueban lo mismo.
--
-- Las tablas de referencia (citómetros, detectores, fluorocromos, alias, firmas)
-- siguen siendo comunes a todos los labs con la función: son datos del fabricante.
--
-- Depende de 20261128100000..140000 y de 20261129100000. Vale aplicarla tanto si
-- las 20261128* entraron antes como después de aquella.

-- ------------------------------------------------------------------
-- 1) Lab de un producto / de un panel (sin pasar por RLS)
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ab_product_lab(p_product_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT lab_id FROM public.ab_products WHERE id = p_product_id;
$$;

CREATE OR REPLACE FUNCTION public.panel_lab(p_panel_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT lab_id FROM public.panels WHERE id = p_panel_id;
$$;

REVOKE ALL ON FUNCTION public.ab_product_lab(uuid), public.panel_lab(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ab_product_lab(uuid), public.panel_lab(uuid) TO authenticated;

-- ------------------------------------------------------------------
-- 2) Todo tiene laboratorio
-- ------------------------------------------------------------------
-- Lo que hubiera sin lab (la semilla de las hojas, paneles de prueba) pasa a
-- FarBioQ, el único lab con la función hasta ahora.
DO $$
DECLARE
  f constant uuid := 'a0000000-0000-4000-8000-000000000001';
BEGIN
  IF EXISTS (SELECT 1 FROM public.labs WHERE id = f) THEN
    UPDATE public.ab_products SET lab_id = f WHERE lab_id IS NULL;
    UPDATE public.panels SET lab_id = f WHERE lab_id IS NULL;
  END IF;
END $$;

DROP TRIGGER IF EXISTS fill_lab_ab_products ON public.ab_products;
CREATE TRIGGER fill_lab_ab_products BEFORE INSERT ON public.ab_products
  FOR EACH ROW EXECUTE FUNCTION public.fill_lab_default();
DROP TRIGGER IF EXISTS fill_lab_panels ON public.panels;
CREATE TRIGGER fill_lab_panels BEFORE INSERT ON public.panels
  FOR EACH ROW EXECUTE FUNCTION public.fill_lab_default();

CREATE INDEX IF NOT EXISTS ab_products_lab_id_idx ON public.ab_products (lab_id);
CREATE INDEX IF NOT EXISTS panels_lab_id_idx ON public.panels (lab_id);

-- Un vial que viene de un pedido es del mismo lab que el pedido: la recepción
-- (receive_items, SECURITY DEFINER) no puede dejar viales en el producto de otro lab.
CREATE OR REPLACE FUNCTION public.ab_vials_mismo_lab()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.request_id IS NOT NULL
     AND public.request_lab(NEW.request_id) IS DISTINCT FROM public.ab_product_lab(NEW.product_id) THEN
    RAISE EXCEPTION 'El anticuerpo y el pedido son de laboratorios distintos.';
  END IF;
  IF NEW.sede_id IS NOT NULL
     AND public.sede_lab_id(NEW.sede_id) IS DISTINCT FROM public.ab_product_lab(NEW.product_id) THEN
    RAISE EXCEPTION 'La sede del vial no es del laboratorio del anticuerpo.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ab_vials_mismo_lab ON public.ab_vials;
CREATE TRIGGER ab_vials_mismo_lab BEFORE INSERT OR UPDATE OF product_id, request_id, sede_id ON public.ab_vials
  FOR EACH ROW EXECUTE FUNCTION public.ab_vials_mismo_lab();

-- ------------------------------------------------------------------
-- 3) Políticas
-- ------------------------------------------------------------------
DROP POLICY IF EXISTS ab_products_select ON public.ab_products;
DROP POLICY IF EXISTS ab_products_insert ON public.ab_products;
DROP POLICY IF EXISTS ab_products_update ON public.ab_products;
DROP POLICY IF EXISTS ab_products_delete ON public.ab_products;
CREATE POLICY ab_products_select ON public.ab_products
  FOR SELECT TO authenticated USING (public.has_lab_permission('antibodies.view', lab_id));
CREATE POLICY ab_products_insert ON public.ab_products
  FOR INSERT TO authenticated WITH CHECK (public.has_lab_permission('antibodies.manage', lab_id));
CREATE POLICY ab_products_update ON public.ab_products
  FOR UPDATE TO authenticated
  USING (public.has_lab_permission('antibodies.manage', lab_id))
  WITH CHECK (public.has_lab_permission('antibodies.manage', lab_id));
CREATE POLICY ab_products_delete ON public.ab_products
  FOR DELETE TO authenticated USING (public.has_lab_permission('antibodies.manage', lab_id));

DROP POLICY IF EXISTS ab_vials_select ON public.ab_vials;
DROP POLICY IF EXISTS ab_vials_insert ON public.ab_vials;
DROP POLICY IF EXISTS ab_vials_update ON public.ab_vials;
DROP POLICY IF EXISTS ab_vials_delete ON public.ab_vials;
CREATE POLICY ab_vials_select ON public.ab_vials
  FOR SELECT TO authenticated
  USING (public.has_lab_permission('antibodies.view', public.ab_product_lab(product_id)));
CREATE POLICY ab_vials_insert ON public.ab_vials
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_lab_permission('antibodies.manage', public.ab_product_lab(product_id))
    OR public.has_lab_permission('reception.receive', public.ab_product_lab(product_id))
  );
CREATE POLICY ab_vials_update ON public.ab_vials
  FOR UPDATE TO authenticated
  USING (public.has_lab_permission('antibodies.manage', public.ab_product_lab(product_id)))
  WITH CHECK (public.has_lab_permission('antibodies.manage', public.ab_product_lab(product_id)));
CREATE POLICY ab_vials_delete ON public.ab_vials
  FOR DELETE TO authenticated
  USING (public.has_lab_permission('antibodies.manage', public.ab_product_lab(product_id)));

CREATE OR REPLACE FUNCTION public._panel_visible(p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_lab_permission('antibodies.view', public.panel_lab(p_id));
$$;

DROP POLICY IF EXISTS panels_select ON public.panels;
DROP POLICY IF EXISTS panels_write ON public.panels;
CREATE POLICY panels_select ON public.panels
  FOR SELECT TO authenticated USING (public.has_lab_permission('antibodies.view', lab_id));
CREATE POLICY panels_write ON public.panels
  FOR ALL TO authenticated
  USING (public.has_lab_permission('panels.manage', lab_id))
  WITH CHECK (public.has_lab_permission('panels.manage', lab_id));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['panel_mixes', 'panel_rows', 'panel_reagents'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_write', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated '
      'USING (public.has_lab_permission(''panels.manage'', public.panel_lab(panel_id))) '
      'WITH CHECK (public.has_lab_permission(''panels.manage'', public.panel_lab(panel_id)))',
      t || '_write', t);
  END LOOP;
END $$;

-- ------------------------------------------------------------------
-- 4) Último precio: solo de pedidos del mismo lab que el producto
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ab_last_prices()
RETURNS TABLE (product_id uuid, unit_price numeric, price_date timestamptz, request_id uuid)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT DISTINCT ON (p.id) p.id, ri.unit_price, r.created_at, r.id
    FROM public.ab_products p
    JOIN public.request_items ri
      ON public.ab_norm(ri.catalog_number) = public.ab_norm(p.catalog_number)
    JOIN public.requests r ON r.id = ri.request_id AND r.lab_id = p.lab_id
   WHERE p.catalog_number IS NOT NULL
     AND ri.unit_price IS NOT NULL AND ri.unit_price > 0
     AND r.status::text NOT IN ('Denied', 'Cancelled')
   ORDER BY p.id, r.created_at DESC;
$$;
REVOKE EXECUTE ON FUNCTION public.ab_last_prices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ab_last_prices() TO authenticated;

-- ------------------------------------------------------------------
-- 5) save_panel: mismos pasos, permisos por lab
-- ------------------------------------------------------------------
"""

TAIL = """
REVOKE ALL ON FUNCTION public.save_panel(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_panel(jsonb) TO authenticated;
"""

out = MIG / "20261129113000_citometria_por_lab.sql"
out.write_text(HEAD + fn + TAIL, encoding="utf-8", newline="\n")
print("Escrito:", out, f"({len((HEAD + fn + TAIL).splitlines())} líneas)")

# ------------------------------------------------------------------ reversión
# Devuelve políticas y funciones a como las dejaron las migraciones 20261128*,
# copiándolas de allí. Los lab_id rellenados se quedan (no hacen daño).
inv = (MIG / "20261128100000_anticuerpos_inventario.sql").read_text(encoding="utf-8")
rec = (MIG / "20261128120000_anticuerpos_recepcion.sql").read_text(encoding="utf-8")
a = inv.index("CREATE POLICY ab_products_select")
b = inv.index("REVOKE ALL ON FUNCTION public.ab_fluorochrome_id")
pol_inv = inv[a:b]
a = src.index("CREATE OR REPLACE FUNCTION public._panel_visible")
b = src.index("-- Guardar un panel completo")
pol_pan = src[a:b]
precio = re.search(r"create or replace function public\.ab_last_prices\(\).*?\n\$\$;\n", rec, re.S).group(0)

drops = "".join(
    f"DROP POLICY IF EXISTS {t}_{op} ON public.{t};\n"
    for t in ("ab_products", "ab_vials") for op in ("select", "insert", "update", "delete")
) + "DROP POLICY IF EXISTS panels_select ON public.panels;\nDROP POLICY IF EXISTS panels_write ON public.panels;\n" + "".join(
    f"DROP POLICY IF EXISTS {t}_{op} ON public.{t};\n"
    for t in ("panel_mixes", "panel_rows", "panel_reagents") for op in ("select", "write")
)
DOWN = (
    "-- Deshace 20261129113000_citometria_por_lab.sql. GENERADO por scripts/generar-citometria-por-lab.py.\n"
    "-- Vuelve a las políticas y funciones de 20261128*. Los lab_id rellenados se conservan.\n"
    "DROP TRIGGER IF EXISTS ab_vials_mismo_lab ON public.ab_vials;\n"
    "DROP FUNCTION IF EXISTS public.ab_vials_mismo_lab();\n"
    "DROP TRIGGER IF EXISTS fill_lab_ab_products ON public.ab_products;\n"
    "DROP TRIGGER IF EXISTS fill_lab_panels ON public.panels;\n"
    "DROP INDEX IF EXISTS public.ab_products_lab_id_idx;\n"
    "DROP INDEX IF EXISTS public.panels_lab_id_idx;\n\n"
    + drops + "\n" + pol_inv + "\n" + pol_pan + "\n" + precio + "\n" + m.group(0)
    + "\nDROP FUNCTION IF EXISTS public.ab_product_lab(uuid);\nDROP FUNCTION IF EXISTS public.panel_lab(uuid);\n"
)
down = ROOT / "supabase" / "rollback" / "20261129113000_citometria_por_lab_down.sql"
down.write_text(DOWN, encoding="utf-8", newline="\n")
print("Escrito:", down)
