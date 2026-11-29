import { cvdb } from '@/modules/cryovault/db';
import { softDelete, restoreFromTrash } from '@/modules/cryovault/lib/trash';

export interface BoxSampleCounts {
  total: number;
  inUse: number;
}

export async function getBoxSampleCounts(boxId: string): Promise<BoxSampleCounts> {
  const { data, error } = await cvdb.from('samples')
    .select('id, status')
    .eq('box_id', boxId)
    .is('deleted_at', null);
  if (error) throw error;
  const rows = (data || []) as { id: string; status: string }[];
  return {
    total: rows.length,
    inUse: rows.filter((s) => s.status === 'in_use').length,
  };
}

function boxStatusFromOccupancy(rows: number, columns: number, occupancy: number) {
  const total = rows * columns;
  if (total > 0 && occupancy >= total) return 'full';
  return 'active';
}

export async function archiveBox(boxId: string) {
  const { error } = await cvdb.from('boxes')
    .update({
      archived: true,
      status: 'archived',
      updated_at: new Date().toISOString(),
    })
    .eq('id', boxId)
    .is('deleted_at', null);
  if (error) throw error;
}

export async function unarchiveBox(boxId: string) {
  const { data: box, error: fetchErr } = await cvdb.from('boxes')
    .select('rows, columns, occupancy')
    .eq('id', boxId)
    .single();
  if (fetchErr) throw fetchErr;
  const status = boxStatusFromOccupancy(box.rows, box.columns, box.occupancy);
  const { error } = await cvdb.from('boxes')
    .update({
      archived: false,
      status,
      updated_at: new Date().toISOString(),
    })
    .eq('id', boxId)
    .is('deleted_at', null);
  if (error) throw error;
}

/**
 * Da de baja la caja. La base de datos arrastra sus muestras con la misma marca
 * de tiempo, registra quién lo hizo y deja todo en la papelera.
 */
export async function softDeleteBoxWithSamples(boxId: string) {
  const { count, error } = await cvdb.from('samples')
    .select('id', { count: 'exact', head: true })
    .eq('box_id', boxId)
    .is('deleted_at', null);
  if (error) throw error;
  await softDelete('boxes', [boxId]);
  return { sampleCount: count ?? 0 };
}

/** Restaura la caja y sus muestras (sin pisar celdas ocupadas). Devuelve los avisos. */
export async function restoreBoxWithSamples(boxId: string): Promise<string[]> {
  return restoreFromTrash('box', boxId);
}
