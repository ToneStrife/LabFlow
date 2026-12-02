/** Lo que la función parse-vial-label lee de la etiqueta de un vial. */
export interface VialLabel {
  marker: string | null;
  clone: string | null;
  conjugate: string | null;
  vendor: string | null;
  catalogNumber: string | null;
  lot: string | null;
  /** YYYY-MM-DD; null si no se pudo convertir. */
  expiresAt: string | null;
  /** Caducidad tal y como estaba impresa. */
  expiresRaw: string | null;
  format: string | null;
}
