#!/usr/bin/env bash
# Elige el destino segun los secretos configurados: repositorio privado de
# GitHub (BACKUP_REPO) o almacenamiento S3-compatible (BACKUP_S3_ENDPOINT).
# Uso: subir.sh TIPO ARCHIVO
AQUI="$(cd "$(dirname "$0")" && pwd)"
if [ -n "${BACKUP_REPO:-}" ]; then
  exec "$AQUI/subir-github.sh" "$@"
else
  exec "$AQUI/subir-y-rotar.sh" "$@"
fi
