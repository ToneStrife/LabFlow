# Copias de seguridad de LabFlow

Copia automática, **cifrada** y **fuera de Supabase** de la base de datos y de los archivos de Storage. Funciona con una GitHub Action programada; no hay que instalar nada en ningún ordenador.

## Resumen

| Qué | Cuándo | Dónde queda | Cuánto se conserva |
|---|---|---|---|
| Base de datos (esquemas `public` y `auth`, estructura y políticas de `storage`, definición de buckets) | Cada día, 03:17 UTC | Repositorio privado de GitHub (releases `db-…`) o bucket S3 externo | 30 diarias + 12 mensuales (la del día 1) |
| Archivos de Storage (hoy: buckets `LabFlow` ≈ 130 MB y `sofia-firmware` ≈ 9 MB; `cryovault` está vacío) | Cada domingo (o a demanda) | Mismo destino (releases `storage-…` o carpeta `storage/`) | 8 semanales + 12 mensuales |

- Todo se cifra **antes de salir de GitHub** con AES-256 (OpenSSL, PBKDF2) y una frase que solo conocéis vosotros. El destino solo ve archivos ilegibles.
- Cada copia se **verifica restaurándola** en un Postgres temporal (ver más abajo). Si algo falla, el job se pone en rojo, GitHub envía un correo y se abre una incidencia con la etiqueta `copia-de-seguridad`.
- Los scripts solo **leen** de Supabase; nunca escriben ni borran nada allí.
- Las copias de la base de datos incluyen los usuarios de `auth` (con sus contraseñas ya cifradas por Supabase) y las 2.058+ muestras de CryoVault (`cv_*`).

### Qué no cubre

- Las **Edge Functions** y las migraciones ya están en este repositorio (`supabase/`), que es su copia. Los **secretos** de Supabase (claves SMTP, etc.) no se copian: guárdalos en un gestor de contraseñas.
- El proyecto antiguo de CryoVault (`yyfthcebyqylhjkrzsph`) es otro proyecto de Supabase y **no** entra en esta copia. Sus datos ya están en LabFlow (tablas `cv_*`); si va a seguir en uso, se puede duplicar el workflow con otros secretos.
- No es una copia en caliente con recuperación a un instante exacto: el punto de recuperación es la última copia (máximo 24 h de datos perdidos).

## Destino de las copias

Hay dos destinos posibles; el workflow usa el que tenga secretos configurados (si están los dos, usa el repositorio privado).

**Opción A, sin darse de alta en nada nuevo (recomendada para empezar): repositorio privado de GitHub.** Cada copia cifrada se publica como *release* de un repositorio **privado distinto de LabFlow**. Es gratis, las copias están en tu cuenta de GitHub y las descargas desde la web (pestaña *Releases*). El script se niega a subir si el repositorio no es privado. Límite de GitHub: 2 GB por archivo (hoy una copia pesa decenas de MB).

**Opción B: almacenamiento S3-compatible** (Cloudflare R2, Backblaze B2, Amazon S3). Más independiente de GitHub, pero exige crear una cuenta en el proveedor.

Cualquiera de las dos deja las copias fuera de Supabase. Con la A, una caída de Supabase no las afecta, pero dependen de tu cuenta de GitHub; si quieres una segunda copia propia, descarga de vez en cuando la última *release* a tu Synology o a un disco (las copias van cifradas, no hay riesgo).

## Secretos que debe configurar el usuario

Se crean en GitHub: **repositorio LabFlow → Settings → Secrets and variables → Actions → New repository secret**. Pega cada valor ahí y nunca en un chat, un archivo del repositorio o un correo.

**Siempre:**

| Secreto | Qué es | Dónde se obtiene |
|---|---|---|
| `SUPABASE_DB_URL` | Cadena de conexión de Postgres del proyecto LabFlow | Supabase → proyecto → botón **Connect** → *Session pooler* (debe ser el *pooler*, no la conexión directa: GitHub solo usa IPv4). Sustituye `[YOUR-PASSWORD]` por la contraseña de la base de datos |
| `SUPABASE_URL` | URL del proyecto, p. ej. `https://syuulozqwzveujlgppml.supabase.co` | Supabase → Project Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | Clave `service_role` (solo para leer los archivos de Storage) | Supabase → Project Settings → API Keys. Es muy poderosa: no la uses en ningún otro sitio |
| `BACKUP_PASSPHRASE` | Frase de cifrado: larga y aleatoria (mínimo 30 caracteres) | La inventas tú (p. ej. 5–6 palabras al azar). **Guárdala también en un gestor de contraseñas y en papel: sin ella las copias no se pueden abrir y no hay forma de recuperarla** |

**Destino A (repositorio privado):**

| Secreto | Qué es | Dónde se obtiene |
|---|---|---|
| `BACKUP_REPO` | `propietario/nombre` del repositorio de copias, p. ej. `ToneStrife/labflow-copias` | Crea antes en GitHub un repositorio nuevo, **privado** y vacío (puedes marcar «Add a README») |
| `BACKUP_REPO_TOKEN` | Token de GitHub con acceso solo a ese repositorio | GitHub → tu foto → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate. *Repository access*: *Only select repositories* → el de copias. *Permissions → Repository → Contents*: **Read and write**. Caducidad: la máxima (1 año); apunta la fecha para renovarlo, porque al caducar las copias fallan (y avisan) |

**Destino B (S3-compatible)**, en lugar de los dos anteriores:

| Secreto | Qué es |
|---|---|
| `BACKUP_S3_ENDPOINT` | URL del almacenamiento. R2: `https://<ID_CUENTA>.r2.cloudflarestorage.com`. B2: `https://s3.<region>.backblazeb2.com` |
| `BACKUP_S3_BUCKET` | Nombre del bucket, privado |
| `BACKUP_S3_ACCESS_KEY_ID` / `BACKUP_S3_SECRET_ACCESS_KEY` | Clave de acceso solo para ese bucket, con lectura y escritura |
| `BACKUP_S3_REGION` *(opcional)* | Por defecto `auto` (vale para R2); en B2 la de tu bucket |

### Activarlo

1. Crea el repositorio privado de copias y su token (destino A), o el bucket y su clave (destino B).
2. Crea los secretos: los 4 «Siempre» más los del destino elegido.
3. En GitHub → pestaña **Actions** → *Copia de seguridad (Supabase)* → **Run workflow**. Tarda unos minutos.
4. Comprueba el destino: en el destino A, pestaña *Releases* del repositorio de copias (`db-diaria-AAAA-MM-DD` y, con *incluir Storage* marcado, `storage-diaria-…`); en el B, `db/diaria/labflow-db-AAAA-MM-DD.tar.gz.enc` en el bucket.
5. A partir de ahí corre sola cada día. Si un día falla recibirás un correo de GitHub y una incidencia.

Nota: GitHub desactiva los workflows programados si el repositorio lleva 60 días sin actividad. Mira de vez en cuando la pestaña Actions o las *Releases* (debería haber una con la fecha de ayer).

## Segunda copia en tu Synology (una vez al mes)

Si usas el destino A (repositorio privado), el Synology puede bajarse él mismo las copias, sin abrir puertos ni exponer nada. Ya trae el script `scripts/backup/bajar-copias.py` (solo lee de GitHub; copia las más recientes cifradas y borra las locales antiguas).

1. **Token de solo lectura**: GitHub → Settings → Developer settings → Fine-grained tokens → repositorio de copias, *Contents: Read-only*. No uses el token de escritura de las copias.
2. En DSM, **Package Center → instala Python 3** (si no lo tienes).
3. Copia `bajar-copias.py` a una carpeta del NAS (p. ej. `/volume1/copias-labflow/`).
4. **Panel de control → Programador de tareas → Crear → Tarea programada → Script definido por el usuario**, usuario `root` o el tuyo, calendario *mensual* (p. ej. día 2 a las 05:00; el día 1 se genera la mensual). En «Script del usuario»:
   ```sh
   export BACKUP_REPO='tu-usuario/labflow-copias'
   export BACKUP_REPO_TOKEN='pega-aqui-el-token-de-solo-lectura'
   python3 /volume1/copias-labflow/bajar-copias.py /volume1/copias-labflow/descargas 3
   ```
   (Ese token queda guardado en la configuración del NAS, no en este repositorio.) Activa en la tarea el envío de correo si falla.
5. Pulsa **Ejecutar** una vez y comprueba que aparecen los `.enc` en `descargas/`.

Esta descarga es un complemento: déjala mensual si quieres, pero **no desactives la copia diaria de GitHub**, que es la que limita la pérdida a un día.

## Cómo se comprueba que una copia es válida

El job `verificar-db.sh` hace esto con cada copia **antes de subirla**:

1. Tamaño mínimo (300 KB; la base real pesa varios MB) y suma SHA-256.
2. Descifra y desempaqueta (detecta frase incorrecta o archivo corrupto).
3. `pg_restore --list` lee el volcado.
4. **Restaura de verdad** en un Postgres 17 vacío que arranca en el propio job.
5. Compara el número de filas de las tablas clave (`scripts/backup/tablas-clave.txt`: `cv_samples`, `cv_boxes`, `requests`, `auth.users`…) con las de Supabase en el momento de la copia y exige un mínimo por tabla (p. ej. `cv_samples` ≥ 1500). Y que el número de tablas de `public` coincida.

Para Storage, `copiar-storage.sh` exige que todos los archivos listados se descarguen y que haya al menos 100 en total.

Si el laboratorio crece, sube los mínimos de `tablas-clave.txt`.

## Cómo restaurar paso a paso en un proyecto Supabase nuevo

Necesitas un ordenador con **PostgreSQL 17 (cliente: `psql` y `pg_restore`)**, `openssl` y Node 20. En Windows lo más fácil es WSL (Ubuntu): `sudo apt install postgresql-client openssl` y `curl`. La restauración **no se hace sobre el proyecto actual**, sino sobre uno nuevo y vacío.

1. **Crea un proyecto nuevo** en Supabase y apunta su cadena de conexión (Session pooler) y su `service_role`.
2. **Descarga la copia** que quieras (normalmente la más reciente): en el destino A, desde la web del repositorio de copias → *Releases* → release `db-diaria-FECHA` → archivo `labflow-db-FECHA.tar.gz.enc` (y la de `storage-…` si hay que recuperar archivos). En el B, desde el panel del proveedor o con `aws --endpoint-url <ENDPOINT> s3 cp s3://<BUCKET>/db/diaria/labflow-db-FECHA.tar.gz.enc .`
3. **Prepara el entorno** (frase en variable; no queda en el historial si empiezas la línea con un espacio):
   ```bash
   git clone https://github.com/ToneStrife/LabFlow && cd LabFlow
   export BACKUP_PASSPHRASE='la frase de cifrado'
   ```
4. **Aplica las migraciones del repositorio al proyecto nuevo** solo si el volcado no creara alguna función/extensión propia de Supabase (normalmente no hace falta: el volcado ya trae todas las tablas, funciones, políticas RLS y disparadores de `public`). Habilita antes en el proyecto nuevo las extensiones `uuid-ossp`, `pgcrypto` y `pg_trgm` (Database → Extensions).
5. **Restaura la base de datos**:
   ```bash
   scripts/backup/restaurar-db.sh labflow-db-FECHA.tar.gz.enc 'postgresql://postgres.xxxx:CONTRASEÑA@…pooler.supabase.com:5432/postgres'
   ```
   Restaura `public` con todos sus datos, carga las filas de `auth.users` y demás tablas de usuarios, y recrea los buckets. Revisa los avisos que muestre; los de «already exists» sobre objetos que Supabase crea de serie son normales.
6. **Restaura los archivos** (si procede):
   ```bash
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in labflow-storage-FECHA.tar.gz.enc | tar -xz -C archivos --one-top-level=archivos
   SUPABASE_URL=https://NUEVO.supabase.co SUPABASE_SERVICE_ROLE_KEY=… node scripts/backup/restaurar-storage.mjs archivos
   ```
7. **Apunta la aplicación al proyecto nuevo**: actualiza `VITE_SUPABASE_URL` y la clave pública en el despliegue (Vercel/GitHub Pages) y vuelve a desplegar. Reconfigura en el proyecto nuevo los secretos de Edge Functions y despliega `supabase/functions` (`supabase functions deploy`). Actualiza también el secreto `SUPABASE_DB_URL` del repositorio para que las copias sigan con el proyecto nuevo.
8. **Comprueba**: entra con un usuario existente (las contraseñas se conservan), abre CryoVault y verifica que el número de muestras es el esperado.

Para solo **abrir** una copia y mirar los datos sin proyecto nuevo, descifra y desempaqueta (`openssl … | tar -xz`) y restaura `public_auth.dump` en cualquier Postgres local con `pg_restore`.

## Resultado del ensayo de restauración

Hecho el 2026-11-29 en un Postgres 16 (WSL, Ubuntu 24.04), sin tocar Supabase. No hay `pg_dump` de la base real en este equipo ni se usó la cadena de conexión de producción (no se pide ni se almacena), así que el ensayo usa una **base reducida que imita la estructura de Supabase** (roles `anon`/`authenticated`, esquemas `auth` y `storage`, políticas RLS, extensiones en el esquema `extensions`, índice `pg_trgm`): 20.000 `cv_samples`, 25 `cv_boxes`, 8 usuarios.

| Prueba | Resultado |
|---|---|
| `copiar-db.sh` → archivo cifrado de 476 KB + SHA-256 | Correcto |
| `verificar-db.sh`: restauración en base vacía y recuento de filas | **Correcto**: 20.000 / 25 / 8 / 8 filas, idénticas al origen |
| `restaurar-db.sh` en una base «nueva» que ya tenía `auth`, `storage` y `extensions` | Correcto: 20.000 muestras, 8 usuarios, 8 perfiles, 2 buckets |
| Frase de cifrado incorrecta | Falla con error (código 1) |
| Archivo corrupto | Falla (error de gzip, código 2) |
| Tamaño menor al mínimo | Falla (código 1) |
| `cv_samples` por debajo del mínimo de filas | Falla (código 1) |
| `descargar-storage.mjs` contra una API de Storage simulada (carpetas anidadas, bucket vacío) | Correcto |

**Lo que este ensayo no demuestra** y se comprobará en la primera ejecución real: la subida y la retención en el destino (`subir-github.sh` y `subir-y-rotar.sh` solo se han revisado de sintaxis, no ejecutado contra GitHub ni S3), la conexión al *pooler* de Supabase y la compatibilidad de `pg_dump 17` con la base real (la prueba diaria de restauración del workflow lo vigila), y la restauración sobre un proyecto Supabase nuevo de verdad (los permisos del rol `postgres` de Supabase difieren algo de un superusuario; `restaurar-db.sh` está pensado para ello, pero conviene hacer un simulacro con un proyecto nuevo de prueba antes de necesitarlo).

## Ficheros

- `.github/workflows/copia-de-seguridad.yml`: programación, verificación y alertas.
- `scripts/backup/copiar-db.sh`, `verificar-db.sh`, `subir.sh` (elige destino), `subir-github.sh`, `subir-y-rotar.sh` (S3), `bajar-copias.py` (Synology), `copiar-storage.sh`, `descargar-storage.mjs`: copia.
- `scripts/backup/restaurar-db.sh`, `restaurar-storage.mjs`: restauración.
- `scripts/backup/tablas-clave.txt`: tablas y mínimos que se comprueban.
