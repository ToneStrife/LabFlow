#!/usr/bin/env bash
# Sube una copia cifrada al destino S3-compatible y aplica la retencion.
# Uso: subir-y-rotar.sh TIPO ARCHIVO   (TIPO = db | storage)
#   - sube a  TIPO/diaria/  y, si es dia 1 del mes, tambien a TIPO/mensual/
#   - conserva DIARIAS_A_GUARDAR (def. 30) diarias y MENSUALES_A_GUARDAR (def. 12) mensuales
# Variables: BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID,
#            BACKUP_S3_SECRET_ACCESS_KEY, (opcional) BACKUP_S3_REGION
source "$(dirname "$0")/comun.sh"
requerir_var BACKUP_S3_ENDPOINT BACKUP_S3_BUCKET BACKUP_S3_ACCESS_KEY_ID BACKUP_S3_SECRET_ACCESS_KEY
exportar_credenciales_s3
TIPO="${1:?TIPO: db o storage}"
ARCHIVO="${2:?Indica el archivo}"
DIARIAS="${DIARIAS_A_GUARDAR:-30}"
MENSUALES="${MENSUALES_A_GUARDAR:-12}"
NOMBRE="$(basename "$ARCHIVO")"
BASE="s3://$BACKUP_S3_BUCKET/$TIPO"

subir() {
  s3 s3 cp "$ARCHIVO" "$1/$NOMBRE" --only-show-errors
  s3 s3 cp "$ARCHIVO.sha256" "$1/$NOMBRE.sha256" --only-show-errors
  # Comprobar que llego completo
  local remoto
  remoto="$(s3 s3api head-object --bucket "$BACKUP_S3_BUCKET" --key "${1#s3://$BACKUP_S3_BUCKET/}/$NOMBRE" --query ContentLength --output text)"
  [ "$remoto" = "$(stat -c %s "$ARCHIVO")" ] || fallar "El tamano subido ($remoto) no coincide con el local"
}

registrar "Subiendo a $BASE/diaria/"
subir "$BASE/diaria"
if [ "$(date -u +%d)" = "01" ] || [ "${FORZAR_MENSUAL:-0}" = "1" ]; then
  registrar "Dia 1: copia mensual en $BASE/mensual/"
  subir "$BASE/mensual"
fi

# Retencion: los nombres llevan la fecha, asi que ordenar por nombre = ordenar por fecha.
podar() {
  local carpeta="$1" guardar="$2" sobran
  sobran="$(s3 s3 ls "$BASE/$carpeta/" | awk '{print $4}' | grep -E '\.tar\.gz\.enc$' | sort | head -n -"$guardar" || true)"
  for f in $sobran; do
    registrar "Retencion: borrando $carpeta/$f"
    s3 s3 rm "$BASE/$carpeta/$f" --only-show-errors
    s3 s3 rm "$BASE/$carpeta/$f.sha256" --only-show-errors || true
  done
}
podar diaria "$DIARIAS"
podar mensual "$MENSUALES"
registrar "Contenido actual:"
s3 s3 ls "$BASE/" --recursive | grep -E '\.enc$' || true
