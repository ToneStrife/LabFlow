-- Semilla del inventario de anticuerpos (fase 2).
-- Generada por scripts/generar-semilla-anticuerpos.py desde
-- docs/referencia/Aurora Panels 3L Granada.xlsx. No edites a mano: vuelve a generarla.
-- Todos los productos entran como seeded = true (sin vial registrado).
-- El precio NO se importa: sale de los pedidos de LabFlow (ab_last_prices).
-- Idempotente: no duplica lo que ya exista.

-- Alias de nombres largos vistos en las hojas
INSERT INTO public.fluorochrome_aliases (alias_norm, alias, fluorochrome_id)
SELECT public.ab_norm(a.alias), a.alias, f.id
  FROM (VALUES
  ('Brilliant Violet 421', 'BV421'),
  ('Brilliant Violet 480', 'BV480'),
  ('Brilliant Violet 510', 'BV510'),
  ('Brilliant Violet 570', 'BV570'),
  ('Brilliant Violet 605', 'BV605'),
  ('Brilliant Violet 650', 'BV650'),
  ('Brilliant Violet 711', 'BV711'),
  ('Brilliant Violet 750', 'BV750'),
  ('Brilliant Violet 785', 'BV785'),
  ('RealBlue 744', 'RB744'), ('Spark NIR 685', 'Spark NIR 685')
) AS a(alias, canon)
  JOIN public.fluorochromes f ON public.ab_norm(f.name) = public.ab_norm(a.canon)
 WHERE public.ab_norm(a.alias) <> public.ab_norm(f.name)
ON CONFLICT DO NOTHING;

-- Fluorocromos que aparecen en las hojas y aún no existen (sin verificar)
INSERT INTO public.fluorochromes (name, verified)
SELECT n, false FROM (VALUES
  ('APC-Fire 810'),
  ('APC-Vio770'),
  ('Alexa Fluor 647'),
  ('Alexa Fluor 700'),
  ('BV 421'),
  ('BV510'),
  ('BV570'),
  ('BV605'),
  ('BV650'),
  ('BV711'),
  ('BV750'),
  ('BV785'),
  ('Brilliant Blue 700'),
  ('Brilliant Violet 480'),
  ('Brilliant Violet 605'),
  ('Brilliant Violet 711'),
  ('Brilliant Violet 750'),
  ('Brilliant Violet 785'),
  ('FITC'),
  ('Live/Dead NIR'),
  ('PE'),
  ('PE-Cy5'),
  ('PE-Cy7'),
  ('PE-Dazzle 594'),
  ('PE-Fire 640'),
  ('PE-Fire 810'),
  ('Pacific Blue'),
  ('PerCP-Cy5.5'),
  ('RealBlue 744'),
  ('Red 718'),
  ('Spark Blue 550'),
  ('Spark NIR 685'),
  ('Zombie NIR')
) AS v(n)
 WHERE public.ab_fluorochrome_id(n) IS NULL
ON CONFLICT DO NOTHING;

-- Detector de los fluorocromos nuevos, según la lista de la hoja (sin verificar)
INSERT INTO public.detector_fluorochromes (cytometer_id, detector, fluorochrome_id, verified, show_in_sheet, note)
SELECT 'nl3l', v.det, public.ab_fluorochrome_id(v.n), false, true, 'Asignado según la lista de la hoja: revisar'
  FROM (VALUES
  ('APC-Fire 810', 'R8'),
  ('APC-Vio770', 'R7'),
  ('Alexa Fluor 647', 'R2'),
  ('Alexa Fluor 700', 'R4'),
  ('BV 421', 'V1'),
  ('BV510', 'V7'),
  ('BV570', 'V8'),
  ('BV605', 'V10'),
  ('BV650', 'V11'),
  ('BV711', 'V13'),
  ('BV750', 'V14'),
  ('BV785', 'V15'),
  ('Brilliant Blue 700', 'B9'),
  ('Brilliant Violet 480', 'V5'),
  ('Brilliant Violet 605', 'V10'),
  ('Brilliant Violet 711', 'V13'),
  ('Brilliant Violet 750', 'V14'),
  ('Brilliant Violet 785', 'V15'),
  ('FITC', 'B2'),
  ('Live/Dead NIR', 'R6'),
  ('PE', 'B4'),
  ('PE-Cy5', 'B8'),
  ('PE-Cy7', 'B13'),
  ('PE-Dazzle 594', 'B6'),
  ('PE-Fire 640', 'B7'),
  ('PE-Fire 810', 'B14'),
  ('Pacific Blue', 'V3'),
  ('PerCP-Cy5.5', 'B9'),
  ('RealBlue 744', 'B12'),
  ('Red 718', 'R4'),
  ('Spark Blue 550', 'B3'),
  ('Spark NIR 685', 'R3'),
  ('Zombie NIR', 'R6')
) AS v(n, det)
  JOIN public.cytometer_detectors d ON d.cytometer_id = 'nl3l' AND d.detector = v.det
 WHERE public.ab_fluorochrome_id(v.n) IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM public.detector_fluorochromes x
                    WHERE x.cytometer_id = 'nl3l' AND x.fluorochrome_id = public.ab_fluorochrome_id(v.n))
ON CONFLICT DO NOTHING;

-- Productos
INSERT INTO public.ab_products
  (marker, fluorochrome_id, clone, host_target, isotype, vendor_name, catalog_number,
   format, notes, seeded)
SELECT v.marker, public.ab_fluorochrome_id(v.fluor), v.clone, v.host, v.iso, v.vendor, v.cat,
       v.fmt, v.notes, true
  FROM (VALUES
  ('CD40', 'PE-Cy7', '5C3', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '334321', '25 Tests', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('CD27', 'PE-Fire 810', 'O323', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '302859', '25 Tests', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('IgG1', 'FITC', NULL, 'Human', NULL, NULL, NULL, NULL, 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4. Reactivo personalizado.'),
  ('IgG4', 'FITC', NULL, 'Human', NULL, NULL, NULL, NULL, 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4. Reactivo personalizado.'),
  ('IgM', 'Spark Blue 550', 'MHM-88', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '314555', '25 Tests', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('IgG2', 'PE', 'HP6002 (also known as AB4-DH4)', 'Mouse anti-Human', 'IgG1 κ', 'BD Biosciences', '568960', '25 Tests', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('CD86', 'PE-Fire 640', 'IT2.2', 'Mouse anti-Human', 'IgG2b κ', 'BioLegend', '305457', '25 Tests', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('CD32', 'Brilliant Blue 700', 'FLI8.26', 'Mouse anti-Human', 'IgG2b κ', 'BD Biosciences', '742216', '50 µg', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('HOPX', 'Alexa Fluor 647', NULL, 'Rabbit anti-Human', 'IgG', 'Bioss', 'bs-9462R-A647', '100 µl', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('CD38', 'Spark NIR 685', 'HIT2', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '303552', '100 Tests', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('CD29', 'Alexa Fluor 700', 'TS2/16', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '303019', '25 µg', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('Zombie NIR', 'Zombie NIR', NULL, 'N/A anti-All Species', 'IgG', 'BioLegend', '423105', '100 Tests', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('IgA', 'APC-Vio770', 'IS11-8E10', 'Mouse anti-Human', 'IgG1 κ', 'Miltenyi Biotec', '130-113-999', '30 tests in 60 µL', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('CD19', 'APC-Fire 810', 'HIB19', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '302272', '100 Tests', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('CD183', 'Brilliant Violet 605', 'G025H7', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '353727', '25 Tests', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('CD23', 'Brilliant Violet 711', 'M-L233', 'Mouse anti-Human', 'IgG1 κ', 'BD Biosciences', '740790', '50 µg', 'Importado de: Panel 1. MBC2 NEA Granada'),
  ('IgG', 'Brilliant Violet 750', 'G18-145', 'Mouse anti-Human', 'IgG1 κ', 'BD Biosciences', '746959', '50 µg', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('IgD', 'Brilliant Violet 785', 'IA6-2', 'Mouse anti-Human', 'IgG2a κ', 'BioLegend', '348241', '25 Tests', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('CD11c', 'Pacific Blue', 'Bu15', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '337212', '100 Tests', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('CD20', 'Brilliant Violet 480', '2H7', 'Mouse anti-Human', 'IgG2b κ', 'BD Biosciences', '566181', '25 Tests', 'Importado de: Panel 1. MBC2 NEA Granada, Panel 1. MBC2 phenotyping v4'),
  ('CD161', 'BV 421', 'HP-3G10', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '339914', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('IL-17A', 'Pacific Blue', 'BL168', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '512312', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('HLA-DR', 'BV510', 'L243', 'Mouse anti-Human', 'IgG2a κ', 'BioLegend', '307646', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('CD45RA', 'BV570', 'HI100', 'Mouse anti-Human', 'IgG2b κ', 'BioLegend', '304132', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('CD183', 'BV605', 'G025H7', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '353728', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('IFN-gamma', 'BV650', '4S.B3', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '502538', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('CCR7', 'BV711', 'G043H7', 'Mouse anti-Human', 'IgG2a κ', 'BioLegend', '353228', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('CD3', 'BV750', 'SK7', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '344846', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('IL-2', 'BV785', 'MQ1-17H12', 'Rat anti-Human', 'IgG2a κ', 'BioLegend', '500348', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('CD40L', 'FITC', '24-31', 'Mouse anti-Human', 'IgG1 κ', 'Thermo', '11-1548-42', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('CD4', 'Spark Blue 550', 'SK3', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '344656', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('IL-22', 'PE', '2G12A41', 'Mouse anti-Human', 'IgG2a κ', 'BioLegend', '366704', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('CD49d', 'PE-Dazzle 594', '9F10', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '304326', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('CCR6', 'PE-Fire 640', 'G034E3', 'Mouse anti-Human', 'IgG2b κ', 'BioLegend', '353449', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('FoxP3', 'PE-Cy5', 'PCH101', 'Rat anti-Human', 'IgG2a κ', 'Thermo', '15-4776-42', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('IL-13', 'PerCP-Cy5.5', 'JES10-5A2', 'Rat anti-Human', 'IgG1 κ', 'BioLegend', '501911', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('CD69', 'RealBlue 744', 'FN50', 'Mouse anti-Human', 'IgG1 κ', 'BD Biosciences', '570500', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('IL-4', 'PE-Cy7', 'MP4-25D2', 'Rat anti-Human', 'IgG1 κ', 'BioLegend', '500824', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('CD194', 'PE-Fire 810', 'L291H4', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '359433', '25 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('CD185', 'Alexa Fluor 647', 'RF8B2', 'Rat anti-Human', 'IgG2b κ', 'BD Biosciences', '558113', '100 µg', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('IL-10', 'Red 718', 'JES3-19F1', 'Rat anti-Human', 'IgG2a κ', 'BD Biosciences', '567059', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('CD294', 'APC-Vio770', NULL, 'Human', NULL, 'Miltenyi Biotec', '130-119-623', NULL, 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen. Reactivo personalizado.'),
  ('CD27', 'APC-Fire 810', 'O323', 'Mouse anti-Human', 'IgG1 κ', 'BioLegend', '302864', '100 Tests', 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen'),
  ('Live/Dead NIR', 'Live/Dead NIR', NULL, 'All Species', NULL, NULL, NULL, NULL, 'Importado de: Panel 2. Th2ASpecific, Panel 3. Legendscreen. Reactivo personalizado.')
) AS v(marker, fluor, clone, host, iso, vendor, cat, fmt, notes)
 WHERE NOT EXISTS (
   SELECT 1 FROM public.ab_products p
    WHERE lower(p.marker) = lower(v.marker)
      AND p.fluorochrome_id IS NOT DISTINCT FROM public.ab_fluorochrome_id(v.fluor)
      AND coalesce(lower(p.clone), '') = coalesce(lower(v.clone), '')
      AND coalesce(lower(p.vendor_name), '') = coalesce(lower(v.vendor), '')
      AND coalesce(lower(p.catalog_number), '') = coalesce(lower(v.cat), ''));
