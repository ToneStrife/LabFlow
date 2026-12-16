/**
 * Tipos de CryoVault (congeladores, cajas y muestras) tal como los usa el conector.
 * El acceso real está en datos-cryovault.ts; las pruebas usan uno de mentira.
 */

export interface Congelador {
  id: string;
  nombre: string;
  temperatura: number | null;
  /** Edificio, sala y ubicación juntos, o null si no hay ninguno. */
  ubicacion: string | null;
}

export interface Caja {
  id: string;
  nombre: string;
  congelador_id: string;
  filas: number;
  columnas: number;
  /** Celdas ocupadas, según el contador que mantiene la base de datos. */
  ocupacion: number;
  tipo: string | null;
  estado: string;
  archivada: boolean;
  /** Zona (balda) del congelador, si está colocada. */
  zona: number | null;
  descripcion: string | null;
}

export interface Muestra {
  id: string;
  codigo: string;
  paciente: string | null;
  sujeto: string | null;
  proyecto: string | null;
  tipo: string;
  subtipo: string | null;
  volumen: number | null;
  unidades: string | null;
  concentracion: number | null;
  fecha_congelacion: string | null;
  fecha_recogida: string | null;
  descongelaciones: number;
  estado: string;
  notas: string | null;
  caja_id: string | null;
  /** Null si la muestra está fuera de la caja (en uso) o sin colocar. */
  fila: number | null;
  columna: number | null;
  posicion: string | null;
}

/** Opciones del módulo en un laboratorio: listas admitidas y valores por defecto. */
export interface AjustesCryo {
  tipos_muestra: readonly string[];
  tipo_muestra: string;
  estado_muestra: string;
  unidades: string;
  max_descongelaciones: number;
  filas_caja: number;
  columnas_caja: number;
  tipo_caja: string;
  estado_caja: string;
}

export interface CajaNueva {
  congelador_id: string;
  nombre: string;
  descripcion: string | null;
  filas: number;
  columnas: number;
  tipo: string;
  estado: string;
}

/** Una muestra lista para guardar: ya validada y con su celda decidida. */
export interface MuestraNueva {
  codigo: string;
  paciente: string | null;
  sujeto: string | null;
  proyecto: string | null;
  tipo: string;
  subtipo: string | null;
  volumen: number | null;
  unidades: string;
  concentracion: number | null;
  fecha_congelacion: string | null;
  fecha_recogida: string | null;
  notas: string | null;
  estado: string;
  max_descongelaciones: number;
  fila: number;
  columna: number;
  posicion: string;
}

/** Acceso a CryoVault de UN laboratorio, con los permisos de la persona. */
export interface RepositorioCryo {
  congeladores(): Promise<Congelador[]>;
  /** Cajas activas (no en la papelera), de todo el laboratorio o de un congelador. */
  cajas(congeladorId?: string): Promise<Caja[]>;
  cajaPorId(id: string): Promise<Caja | null>;
  /** Hay una caja con ese nombre exacto en el congelador, aunque esté en la papelera. */
  nombreDeCajaUsado(congeladorId: string, nombre: string): Promise<boolean>;
  muestrasDeCaja(cajaId: string): Promise<Muestra[]>;
  /** Muestras activas cuyo código, paciente, sujeto, proyecto, tipo, subtipo o notas contienen el texto. */
  buscarMuestras(buscado: string, limite: number): Promise<Muestra[]>;
  /** De los códigos dados, los que ya tiene alguna muestra activa del laboratorio. */
  codigosExistentes(codigos: readonly string[]): Promise<string[]>;
  ajustes(): Promise<AjustesCryo>;
  crearCaja(caja: CajaNueva): Promise<{ id: string }>;
  /** Guarda todas las muestras o ninguna. */
  crearMuestras(cajaId: string, muestras: readonly MuestraNueva[]): Promise<void>;
}
