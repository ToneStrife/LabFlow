-- CryoVault: cierra el acceso por API a las funciones internas
-- =================================================================
-- Las funciones de trigger y el recálculo de ocupación solo las ejecutan los
-- triggers (SECURITY DEFINER). Supabase concede EXECUTE a anon y authenticated
-- por defecto, y `REVOKE ... FROM PUBLIC` no lo quita: hay que revocar a cada
-- rol. Un trigger no necesita que el usuario tenga EXECUTE sobre su función.
REVOKE ALL ON FUNCTION
  public.cv_freezers_lab(), public.cv_racks_lab(), public.cv_boxes_lab(),
  public.cv_samples_lab(), public.cv_settings_lab(),
  public.cv_log_audit_event(), public.cv_lab_inmutable(), public.cv_set_updated_at(),
  public.cv_sync_box_occupancy_from_samples(), public.cv_sync_box_occupancy_on_box_resize(),
  public.cv_recalculate_box_occupancy(uuid)
  FROM PUBLIC, anon, authenticated;

-- Las que sí se llaman desde la app o desde las políticas RLS: solo authenticated.
REVOKE ALL ON FUNCTION
  public.cv_freezer_lab(uuid), public.cv_rack_lab(uuid), public.cv_rack_freezer(uuid),
  public.cv_box_lab(uuid), public.cv_sample_lab(uuid), public.cv_can(text, uuid),
  public.cv_position_label(integer, integer),
  public.cv_assert_cell_free(uuid, integer, integer, uuid),
  public.cv_log_sample_movement(uuid, uuid, uuid, text, text, text),
  public.cv_place_sample(uuid, uuid, integer, integer, text),
  public.cv_move_sample(uuid, integer, integer),
  public.cv_remove_sample_from_box(uuid),
  public.cv_return_sample(uuid, integer, integer),
  public.cv_checkout_samples(uuid[]), public.cv_checkout_box(uuid), public.cv_return_box(uuid)
  FROM PUBLIC, anon;
