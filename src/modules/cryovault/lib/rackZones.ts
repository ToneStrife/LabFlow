import { cvdb } from '@/modules/cryovault/db';
import type { RackZone } from '@/modules/cryovault/types';

export async function syncRackZones(rackId: string, shelfCount: number) {
  const count = Math.max(1, Math.min(20, shelfCount));
  const { data: existing, error: selectError } = await cvdb.from('rack_zones')
    .select('*')
    .eq('rack_id', rackId)
    .is('deleted_at', null);
  if (selectError) throw selectError;

  const existingNums = new Set((existing || []).map((z: RackZone) => z.zone_number));
  for (let n = 1; n <= count; n++) {
    if (!existingNums.has(n)) {
      const { error } = await cvdb.from('rack_zones').insert([{
        rack_id: rackId,
        zone_number: n,
        name: `Zona ${n}`,
        sort_order: n,
      }]);
      if (error) throw error;
    }
  }

  const { error: deleteError } = await cvdb.from('rack_zones')
    .update({ deleted_at: new Date().toISOString() })
    .eq('rack_id', rackId)
    .is('deleted_at', null)
    .gt('zone_number', count);
  if (deleteError) throw deleteError;
}
