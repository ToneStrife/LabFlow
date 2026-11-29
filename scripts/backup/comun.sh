#!/usr/bin/env bash
# Funciones compartidas por los scripts de copia de seguridad.
set -euo pipefail

registrar() { echo "[$(date -u +%H:%M:%S)] $*"; }
fallar() { echo "ERROR: $*" >&2; exit 1; }

requerir_var() {
  local v
  for v in "$@"; do
    [ -n "${!v:-}" ] || fallar "Falta la variable/secreto $v"
  done
}

# Cifra con AES-256 y una clave derivada de la frase (PBKDF2). Uso: cifrar entrada salida
cifrar() {
  openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt \
    -pass env:BACKUP_PASSPHRASE -in "$1" -out "$2"
}
# Uso: descifrar entrada salida
descifrar() {
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 \
    -pass env:BACKUP_PASSPHRASE -in "$1" -out "$2" \
    || fallar "No se pudo descifrar: frase incorrecta o archivo corrupto"
}

# Cliente S3 compatible (R2, B2, S3...). Requiere aws-cli.
s3() {
  aws --endpoint-url "$BACKUP_S3_ENDPOINT" --region "${BACKUP_S3_REGION:-auto}" "$@"
}
exportar_credenciales_s3() {
  export AWS_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY_ID"
  export AWS_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_ACCESS_KEY"
  export AWS_EC2_METADATA_DISABLED=true
}
