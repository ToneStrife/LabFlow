#!/usr/bin/env bash
# Vuelca la base de datos (public + auth + esquema de storage) y deja un
# archivo cifrado en el directorio indicado. Solo LEE de Supabase.
# Uso: copiar-db.sh DIRECTORIO_SALIDA
# Variables: SUPABASE_DB_URL, BACKUP_PASSPHRASE
source "$(dirname "$0")/comun.sh"
requerir_var SUPABASE_DB_URL BACKUP_PASSPHRASE
SALIDA="${1:?Indica el directorio de salida}"
AQUI="$(cd "$(dirname "$0")" && pwd)"
FECHA="$(date -u +%Y-%m-%d)"
mkdir -p "$SALIDA"
PAQ="$(mktemp -d)"
trap 'rm -rf "$PAQ"' EXIT

registrar "Volcando esquemas public y auth (formato custom, comprimido)"
pg_dump "$SUPABASE_DB_URL" --format=custom --no-owner --no-acl \
  --schema=public --schema=auth --file="$PAQ/public_auth.dump"

registrar "Volcando esquema de storage (estructura y politicas) y tabla buckets"
pg_dump "$SUPABASE_DB_URL" --schema-only --no-owner --no-acl \
  --schema=storage --file="$PAQ/storage_esquema.sql"
pg_dump "$SUPABASE_DB_URL" --data-only --inserts --no-owner --no-acl \
  --table=storage.buckets --file="$PAQ/storage_buckets.sql"

registrar "Registrando recuentos de filas en origen"
: > "$PAQ/conteos_origen.csv"
while read -r tabla minimo; do
  case "$tabla" in ''|\#*) continue;; esac
  n="$(psql "$SUPABASE_DB_URL" -Atqc "select count(*) from $tabla")"
  echo "$tabla,$n" >> "$PAQ/conteos_origen.csv"
done < "${TABLAS_CLAVE:-$AQUI/tablas-clave.txt}"
psql "$SUPABASE_DB_URL" -Atqc \
  "select count(*) from pg_tables where schemaname='public'" > "$PAQ/num_tablas_public.txt"

cat > "$PAQ/LEEME.txt" <<TXT
Copia de seguridad de LabFlow - $FECHA (UTC)
public_auth.dump      -> pg_restore (esquemas public y auth, con datos)
storage_esquema.sql   -> psql (estructura y politicas de storage)
storage_buckets.sql   -> psql (definicion de los buckets)
conteos_origen.csv    -> filas por tabla clave en el momento de la copia
Pasos completos: docs/copias-de-seguridad.md del repositorio.
TXT

ARCHIVO="$SALIDA/labflow-db-$FECHA.tar.gz.enc"
TAR="$SALIDA/labflow-db-$FECHA.tar.gz.tmp"
tar -C "$PAQ" -czf "$TAR" .
registrar "Cifrando"
cifrar "$TAR" "$ARCHIVO"
rm -f "$TAR"
( cd "$SALIDA" && sha256sum "$(basename "$ARCHIVO")" > "$(basename "$ARCHIVO").sha256" )
registrar "Listo: $ARCHIVO ($(du -h "$ARCHIVO" | cut -f1))"
