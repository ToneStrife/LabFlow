/**
 * Tipos genéricos para insertar y actualizar filas del módulo.
 *
 * CryoVault tenía los tipos generados de su base de datos (`database.types.ts`).
 * LabFlow no los usa: su cliente de Supabase no está tipado. Aquí quedan los
 * dos alias que el código importado necesita, sin comprobar columnas.
 */
export type TablesInsert<_T extends string = string> = Record<string, unknown>;
export type TablesUpdate<_T extends string = string> = Record<string, unknown>;
