#!/usr/bin/env bash
# Sube una copia cifrada como "release" de un repositorio PRIVADO de GitHub
# (distinto de LabFlow) y aplica la retencion. Alternativa a S3 que no exige
# darse de alta en ningun servicio nuevo.
# Uso: subir-github.sh TIPO ARCHIVO   (TIPO = db | storage)
# Variables: BACKUP_REPO (p. ej. ToneStrife/labflow-copias), BACKUP_REPO_TOKEN
#   (token con permiso de contenido SOLO sobre ese repositorio),
#   DIARIAS_A_GUARDAR (def. 30), MENSUALES_A_GUARDAR (def. 12)
source "$(dirname "$0")/comun.sh"
requerir_var BACKUP_REPO BACKUP_REPO_TOKEN
export GH_TOKEN="$BACKUP_REPO_TOKEN"
TIPO="${1:?TIPO: db o storage}"
ARCHIVO="${2:?Indica el archivo}"
DIARIAS="${DIARIAS_A_GUARDAR:-30}"
MENSUALES="${MENSUALES_A_GUARDAR:-12}"
FECHA="$(date -u +%Y-%m-%d)"
NOMBRE="$(basename "$ARCHIVO")"

# Seguridad: el repositorio de copias tiene que ser privado.
PRIVADO="$(gh repo view "$BACKUP_REPO" --json isPrivate --jq .isPrivate)" \
  || fallar "No se puede acceder a $BACKUP_REPO con el token"
[ "$PRIVADO" = "true" ] || fallar "$BACKUP_REPO NO es privado: se cancela la subida"

publicar() {
  local etiqueta="$1"
  # Si ya existe (segunda ejecucion del mismo dia), se reemplaza.
  gh release delete "$etiqueta" --repo "$BACKUP_REPO" --cleanup-tag --yes >/dev/null 2>&1 || true
  gh release create "$etiqueta" "$ARCHIVO" "$ARCHIVO.sha256" --repo "$BACKUP_REPO" \
    --title "$etiqueta" --notes "Copia cifrada de LabFlow ($TIPO) del $FECHA. Ver docs/copias-de-seguridad.md."
  local remoto
  remoto="$(gh release view "$etiqueta" --repo "$BACKUP_REPO" --json assets \
    --jq ".assets[] | select(.name==\"$NOMBRE\") | .size")"
  [ "$remoto" = "$(stat -c %s "$ARCHIVO")" ] || fallar "El tamano subido ($remoto) no coincide con el local"
}

registrar "Publicando release $TIPO-diaria-$FECHA en $BACKUP_REPO"
publicar "$TIPO-diaria-$FECHA"
if [ "$(date -u +%d)" = "01" ] || [ "${FORZAR_MENSUAL:-0}" = "1" ]; then
  registrar "Dia 1: copia mensual"
  publicar "$TIPO-mensual-$FECHA"
fi

# Retencion: las etiquetas llevan la fecha, ordenar por nombre = ordenar por fecha.
podar() {
  local prefijo="$1" guardar="$2" sobran
  sobran="$(gh release list --repo "$BACKUP_REPO" --limit 1000 --json tagName --jq '.[].tagName' \
    | grep -E "^$prefijo-[0-9]{4}-[0-9]{2}-[0-9]{2}$" | sort | head -n -"$guardar" || true)"
  for t in $sobran; do
    registrar "Retencion: borrando $t"
    gh release delete "$t" --repo "$BACKUP_REPO" --cleanup-tag --yes
  done
}
podar "$TIPO-diaria" "$DIARIAS"
podar "$TIPO-mensual" "$MENSUALES"
registrar "Releases actuales de $TIPO:"
gh release list --repo "$BACKUP_REPO" --limit 1000 --json tagName --jq '.[].tagName' | grep "^$TIPO-" | sort || true
