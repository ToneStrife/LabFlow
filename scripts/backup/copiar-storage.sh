#!/usr/bin/env bash
# Copia los archivos de Supabase Storage (todos los buckets) en un .tar.gz.enc
# Uso: copiar-storage.sh DIRECTORIO_SALIDA
# Variables: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, BACKUP_PASSPHRASE
source "$(dirname "$0")/comun.sh"
requerir_var SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY BACKUP_PASSPHRASE
SALIDA="${1:?Indica el directorio de salida}"
AQUI="$(cd "$(dirname "$0")" && pwd)"
FECHA="$(date -u +%Y-%m-%d)"
mkdir -p "$SALIDA"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

registrar "Descargando archivos de Storage"
node "$AQUI/descargar-storage.mjs" "$TMP/archivos"
# Un bucket puede estar vacio; el manifiesto siempre existe si todo fue bien.
[ -s "$TMP/archivos/MANIFIESTO.json" ] || fallar "No se genero el manifiesto"

# Comprobacion de validez: numero minimo de archivos copiados en total.
MIN_ARCHIVOS="${MIN_ARCHIVOS_STORAGE:-100}"
TOTAL="$(node -e 'const m=require(process.argv[1]);console.log(m.buckets.reduce((a,b)=>a+b.descargados,0))' "$TMP/archivos/MANIFIESTO.json")"
registrar "Archivos copiados: $TOTAL (minimo $MIN_ARCHIVOS)"
[ "$TOTAL" -ge "$MIN_ARCHIVOS" ] || fallar "Se copiaron menos archivos de los esperados ($TOTAL < $MIN_ARCHIVOS)"

ARCHIVO="$SALIDA/labflow-storage-$FECHA.tar.gz.enc"
tar -C "$TMP/archivos" -czf "$TMP/storage.tar.gz" .
registrar "Cifrando"
cifrar "$TMP/storage.tar.gz" "$ARCHIVO"
( cd "$SALIDA" && sha256sum "$(basename "$ARCHIVO")" > "$(basename "$ARCHIVO").sha256" )
registrar "Listo: $ARCHIVO ($(du -h "$ARCHIVO" | cut -f1))"
