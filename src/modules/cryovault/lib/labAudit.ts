import { cvdb } from '@/modules/cryovault/db';

export type LabDataOperation = 'lab_export' | 'lab_import' | 'box_import' | 'box_export';

/**
 * Anota en la auditoría del módulo que alguien ha importado o exportado datos.
 * Pasa por una función de la base de datos (cv_log_operation): ella pone el
 * usuario y el lab, y comprueba que quien llama tiene permiso.
 */
export async function logDataOperation(
  _userId: string,
  entityType: 'settings' | 'box',
  entityId: string,
  operation: LabDataOperation,
  details: Record<string, unknown>,
) {
  const { error } = await cvdb.rpc('log_operation', {
    p_entity_type: entityType,
    p_entity_id: entityId,
    p_operation: operation,
    p_details: details,
  });
  if (error) console.warn('[labAudit] No se pudo anotar la operación:', error.message);
}

/** @deprecated use logDataOperation */
export const logLabDataOperation = (
  userId: string,
  settingsEntityId: string,
  operation: LabDataOperation,
  details: Record<string, unknown>,
) => logDataOperation(userId, 'settings', settingsEntityId, operation, details);
