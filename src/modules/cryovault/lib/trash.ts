import { cvdb, type CvTabla } from '@/modules/cryovault/db';

/**
 * Papelera de CryoVault. Nada se borra de verdad: dar de baja es poner
 * deleted_at. La base de datos sella la hora y el usuario (el cliente no los
 * decide), registra la baja en la auditoría y arrastra a los hijos.
 */
export type TrashEntity = 'freezer' | 'rack' | 'box' | 'sample' | 'freezer_zone' | 'rack_zone';

export async function softDelete(tabla: CvTabla, ids: string[]) {
  if (ids.length === 0) return;
  const { data, error } = await cvdb.from(tabla)
    .update({ deleted_at: new Date().toISOString() })
    .in('id', ids)
    .is('deleted_at', null)
    .select('id');
  if (error) throw error;
  if ((data?.length ?? 0) < ids.length) throw new Error('No se pudo borrar todo lo pedido (¿sin permiso?).');
}

/** Restaura desde la papelera. Devuelve los avisos (celdas ocupadas, rack borrado…). */
export async function restoreFromTrash(entity: TrashEntity, id: string): Promise<string[]> {
  const { data, error } = await cvdb.rpc('restore_trash', { p_entity_type: entity, p_id: id });
  if (error) throw new Error(error.message);
  const warnings = (data as { warnings?: unknown } | null)?.warnings;
  return Array.isArray(warnings) ? warnings.filter((w): w is string => typeof w === 'string') : [];
}
