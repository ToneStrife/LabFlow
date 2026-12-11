#!/usr/bin/env bash
# Comprueba que una copia cifrada es valida de verdad: la descifra, mira el
# tamano, la RESTAURA en un Postgres temporal y compara filas de tablas clave.
# Uso: verificar-db.sh ARCHIVO.tar.gz.enc
# Variables: BACKUP_PASSPHRASE, RESTORE_TEST_URL (superusuario de un Postgres
# desechable, p. ej. el contenedor del workflow), MIN_BYTES (def. 300000)
source "$(dirname "$0")/comun.sh"
requerir_var BACKUP_PASSPHRASE RESTORE_TEST_URL
ARCHIVO="${1:?Indica el archivo .enc}"
AQUI="$(cd "$(dirname "$0")" && pwd)"
MIN_BYTES="${MIN_BYTES:-300000}"
TMP="$(mktemp -d)"
BD="verif_$(date +%s)_$RANDOM"
# URL del servidor temporal apuntando a la BD de ensayo
URL_BD="$(echo "$RESTORE_TEST_URL" | sed -E "s#/[^/?]*(\?|\$)#/$BD\1#")"
limpiar() {
  psql "$RESTORE_TEST_URL" -qc "drop database if exists \"$BD\" with (force)" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap limpiar EXIT

TAM="$(stat -c %s "$ARCHIVO")"
registrar "Tamano de la copia: $TAM bytes (minimo $MIN_BYTES)"
[ "$TAM" -ge "$MIN_BYTES" ] || fallar "La copia pesa demasiado poco ($TAM < $MIN_BYTES)"

if [ -f "$ARCHIVO.sha256" ]; then
  ( cd "$(dirname "$ARCHIVO")" && sha256sum -c "$(basename "$ARCHIVO").sha256" ) || fallar "El hash SHA-256 no coincide"
fi

registrar "Descifrando y desempaquetando"
descifrar "$ARCHIVO" "$TMP/paquete.tar.gz"
mkdir "$TMP/p" && tar -C "$TMP/p" -xzf "$TMP/paquete.tar.gz"
for f in public_auth.dump storage_esquema.sql storage_buckets.sql conteos_origen.csv; do
  [ -s "$TMP/p/$f" ] || fallar "Falta $f en la copia"
done
pg_restore --list "$TMP/p/public_auth.dump" > "$TMP/lista.txt" || fallar "pg_restore no puede leer el volcado"
registrar "Entradas en el volcado: $(wc -l < "$TMP/lista.txt")"

registrar "Preparando Postgres temporal ($BD)"
psql "$RESTORE_TEST_URL" -qc "create database \"$BD\"" >/dev/null
psql "$URL_BD" -q -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','service_role','authenticator','supabase_auth_admin','supabase_storage_admin','supabase_admin','dashboard_user','pgbouncer'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
  end loop; end $$;
create schema if not exists extensions;
create extension if not exists "uuid-ossp" schema extensions;
create extension if not exists pgcrypto schema extensions;
create extension if not exists pg_trgm schema extensions;
SQL

registrar "Restaurando (esta es la prueba real)"
# El esquema public ya existe en Supabase (y en el Postgres de ensayo): se omite su CREATE SCHEMA.
grep -v ' SCHEMA - public ' "$TMP/lista.txt" > "$TMP/lista_sin_public.txt"
if ! pg_restore --no-owner --no-acl --use-list="$TMP/lista_sin_public.txt" --dbname="$URL_BD" "$TMP/p/public_auth.dump" 2> "$TMP/errores.txt"; then
  registrar "pg_restore termino con errores:"; head -20 "$TMP/errores.txt" >&2
  fallar "La restauracion de public/auth dio errores"
fi
psql "$URL_BD" -q -v ON_ERROR_STOP=1 -f "$TMP/p/storage_esquema.sql" >/dev/null 2>"$TMP/err_st.txt" \
  || { head -20 "$TMP/err_st.txt" >&2; fallar "No se pudo aplicar el esquema de storage"; }
psql "$URL_BD" -q -v ON_ERROR_STOP=1 -f "$TMP/p/storage_buckets.sql" >/dev/null \
  || fallar "No se pudieron cargar los buckets"

registrar "Comparando filas de tablas clave"
FALLOS=0
while read -r tabla minimo; do
  case "$tabla" in ''|\#*) continue;; esac
  n="$(psql "$URL_BD" -Atqc "select count(*) from $tabla")"
  orig="$(grep "^$tabla," "$TMP/p/conteos_origen.csv" | cut -d, -f2)"
  if [ "$n" -lt "$minimo" ]; then registrar "  FALLO $tabla: $n filas < minimo $minimo"; FALLOS=$((FALLOS+1)); continue; fi
  # El recuento de origen se toma justo despues del volcado; si alguien trabaja
  # entre medias puede variar un poco. Tolerancia: max(5 filas, 1 %).
  dif=$(( n > orig ? n - orig : orig - n )); tol=$(( orig / 100 )); [ "$tol" -ge 5 ] || tol=5
  if [ "$dif" -gt "$tol" ]; then registrar "  FALLO $tabla: restaurado=$n origen=$orig (tolerancia $tol)"; FALLOS=$((FALLOS+1)); continue; fi
  registrar "  ok   $tabla: $n filas (minimo $minimo)"
done < "${TABLAS_CLAVE:-$AQUI/tablas-clave.txt}"
TABS="$(psql "$URL_BD" -Atqc "select count(*) from pg_tables where schemaname='public'")"
ORIG_TABS="$(cat "$TMP/p/num_tablas_public.txt")"
if [ "$TABS" != "$ORIG_TABS" ]; then
  registrar "  FALLO tablas en public: restauradas=$TABS origen=$ORIG_TABS"; FALLOS=$((FALLOS+1))
fi
[ "$FALLOS" -eq 0 ] || fallar "$FALLOS comprobacion(es) fallida(s)"
registrar "COPIA VALIDA: restaurada y verificada"
