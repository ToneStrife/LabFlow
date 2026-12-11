#!/usr/bin/env python3
"""Descarga las copias cifradas mas recientes del repositorio privado de copias
a una carpeta local (pensado para el Programador de tareas de un Synology,
una vez al mes, pero vale en cualquier ordenador con Python 3).

Solo usa la biblioteca estandar de Python y SOLO LEE de GitHub.

Variables de entorno:
  BACKUP_REPO         p. ej. ToneStrife/labflow-copias
  BACKUP_REPO_TOKEN   token de GitHub de solo LECTURA (Contents: Read-only)
Uso: bajar-copias.py CARPETA_DESTINO [CUANTAS]
  CUANTAS = cuantas copias de cada tipo (db y storage) conservar localmente (def. 3)
Las copias ya descargadas no se vuelven a bajar. Las copias siguen cifradas.
"""
import json
import os
import sys
import urllib.request
from pathlib import Path

API = "https://api.github.com"


def peticion(url, aceptar="application/vnd.github+json"):
    req = urllib.request.Request(url, headers={
        "Authorization": f"Bearer {os.environ['BACKUP_REPO_TOKEN']}",
        "Accept": aceptar,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "labflow-bajar-copias",
    })
    return urllib.request.urlopen(req, timeout=120)


def main():
    if len(sys.argv) < 2 or not os.environ.get("BACKUP_REPO") or not os.environ.get("BACKUP_REPO_TOKEN"):
        sys.exit(__doc__)
    destino = Path(sys.argv[1])
    cuantas = int(sys.argv[2]) if len(sys.argv) > 2 else 3
    repo = os.environ["BACKUP_REPO"]
    destino.mkdir(parents=True, exist_ok=True)

    releases = []
    pagina = 1
    while True:
        with peticion(f"{API}/repos/{repo}/releases?per_page=100&page={pagina}") as r:
            lote = json.load(r)
        releases += lote
        if len(lote) < 100:
            break
        pagina += 1

    descargados = 0
    for tipo in ("db", "storage"):
        # Etiquetas db-diaria-AAAA-MM-DD / db-mensual-... ; ordenar por nombre = por fecha.
        mias = sorted((x for x in releases if x["tag_name"].startswith(f"{tipo}-diaria-")),
                      key=lambda x: x["tag_name"], reverse=True)[:cuantas]
        if not mias:
            print(f"AVISO: no hay releases de tipo {tipo}")
            continue
        for rel in mias:
            for a in rel["assets"]:
                final = destino / a["name"]
                if final.exists() and final.stat().st_size == a["size"]:
                    continue
                tmp = destino / (a["name"] + ".parcial")
                print(f"Descargando {a['name']} ({a['size']} bytes)")
                with peticion(a["url"], "application/octet-stream") as r, open(tmp, "wb") as f:
                    while True:
                        trozo = r.read(1 << 20)
                        if not trozo:
                            break
                        f.write(trozo)
                if tmp.stat().st_size != a["size"]:
                    tmp.unlink()
                    sys.exit(f"ERROR: tamano incorrecto al descargar {a['name']}")
                tmp.replace(final)
                descargados += 1

    # Limpieza local: conservar solo las ultimas `cuantas` de cada tipo.
    for tipo in ("labflow-db-", "labflow-storage-"):
        viejos = sorted(destino.glob(f"{tipo}*.tar.gz.enc"), reverse=True)[cuantas:]
        for v in viejos:
            print(f"Borrando copia local antigua {v.name}")
            v.unlink()
            Path(str(v) + ".sha256").unlink(missing_ok=True)
    print(f"Hecho. Archivos nuevos descargados: {descargados}")


if __name__ == "__main__":
    main()
