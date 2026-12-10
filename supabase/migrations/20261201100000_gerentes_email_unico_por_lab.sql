-- Gerentes de cuenta: el email era único en toda la base de datos, pero desde el
-- aislamiento por laboratorio cada lab solo ve los suyos. Un gerente ya dado de alta
-- en FarBioQ (p. ej. Jesús) impedía darlo de alta en Cardio con "duplicado" sin que
-- Cardio pudiera verlo. La unicidad pasa a ser por laboratorio.
ALTER TABLE public.account_managers DROP CONSTRAINT IF EXISTS account_managers_email_key;

CREATE UNIQUE INDEX IF NOT EXISTS account_managers_lab_email_key
  ON public.account_managers (lab_id, lower(email));
