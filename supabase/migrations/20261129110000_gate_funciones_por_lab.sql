-- Bloqueo por lab de Sofia y citometria (se re-ejecuta tras 20261128*)
-- =================================================================
-- 20261129100000_aislamiento_por_lab.sql crea estas politicas RESTRICTIVAS solo
-- para las tablas que existan en ese momento. Si las migraciones de anticuerpos,
-- paneles y firmas (20261128*) se aplican DESPUES de aquella, sus tablas quedan
-- sin el bloqueo. Esta migracion es idempotente y lo reinstala.

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('sofia_devices', 'sofia'),
      ('sofia_firmware', 'sofia'),
      ('cytometers', 'citometria'),
      ('cytometer_detectors', 'citometria'),
      ('fluorochromes', 'citometria'),
      ('fluorochrome_aliases', 'citometria'),
      ('detector_fluorochromes', 'citometria'),
      ('fluorochrome_spectra', 'citometria'),
      ('ab_products', 'citometria'),
      ('ab_marker_aliases', 'citometria'),
      ('ab_vials', 'citometria'),
      ('panels', 'citometria'),
      ('panel_mixes', 'citometria'),
      ('panel_rows', 'citometria'),
      ('panel_reagents', 'citometria')
    ) AS t(tabla, funcion)
  LOOP
    IF to_regclass('public.' || r.tabla) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS lab_feature_gate ON public.%I', r.tabla);
      EXECUTE format(
        'CREATE POLICY lab_feature_gate ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
        'USING (public.my_lab_has_feature(%L)) WITH CHECK (public.my_lab_has_feature(%L))',
        r.tabla, r.funcion, r.funcion
      );
    END IF;
  END LOOP;
END $$;
