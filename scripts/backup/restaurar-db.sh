#!/usr/bin/env bash
# Restaura una copia de base de datos en el Postgres indicado (normalmente un
# proyecto Supabase NUEVO y vacio). Es destructivo sobre el destino: usalo
# solo contra el proyecto nuevo, nunca contra produccion.
# Uso: restaurar-db.sh ARCHIVO.tar.gz.enc URL_DESTINO
# Variables: BACKUP_PASSPHRASE
source "$(dirname "$0")/comun.sh"
requerir_var BACKUP_PASSPHRASE
ARCHIVO="${1:?Indica el archivo .enc}"
DESTINO="${2:?Indica la cadena de conexion del proyecto NUEVO}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
descifrar "$ARCHIVO" "$TMP/p.tar.gz"
mkdir "$TMP/p" && tar -C "$TMP/p" -xzf "$TMP/p.tar.gz"

registrar "Restaurando esquema public y datos"
# Se omite el CREATE SCHEMA public: el proyecto nuevo ya lo trae, con sus permisos.
pg_restore --list "$TMP/p/public_auth.dump" | grep -v ' SCHEMA - ' > "$TMP/lista.txt"
pg_restore --no-owner --no-acl --schema=public --use-list="$TMP/lista.txt" \
  --dbname="$DESTINO" "$TMP/p/public_auth.dump" || registrar "AVISO: pg_restore devolvio avisos en public; revisa los mensajes"

registrar "Restaurando usuarios (auth) solo datos"
# El proyecto nuevo ya tiene su propio esquema auth; solo se cargan las filas.
pg_restore --no-owner --no-acl --data-only --disable-triggers --schema=auth \
  --dbname="$DESTINO" "$TMP/p/public_auth.dump" || registrar "AVISO: pg_restore devolvio avisos en auth; revisa los mensajes"

registrar "Recreando buckets"
psql "$DESTINO" -v ON_ERROR_STOP=0 -f "$TMP/p/storage_buckets.sql" || true
registrar "Hecho. Ahora restaura los archivos de Storage (ver docs/copias-de-seguridad.md)."
