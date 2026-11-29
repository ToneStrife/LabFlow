# Copias de seguridad de LabFlow

Copia automática, **cifrada** y **fuera de Supabase** de la base de datos y de los archivos de Storage. Funciona con una GitHub Action programada; no hay que instalar nada en ningún ordenador.

## Resumen

| Qué | Cuándo | Dónde queda | Cuánto se conserva |
|---|---|---|---|
| Base de datos (esquemas `public` y `auth`, estructura y políticas de `storage`, definición de buckets) | Cada día, 03:17 UTC | Bucket S3-compatible externo, carpeta `db/` | 30 diarias + 12 mensuales (la del día 1) |
| Archivos de Storage (hoy: buckets `LabFlow` ≈ 130 MB y `sofia-firmware` ≈ 9 MB; `cryovault` está vacío) | Cada domingo (o a demanda) | Mismo bucket, carpeta `storage/` | 8 semanales + 12 mensuales |

- Todo se cifra **antes de salir de GitHub** con AES-256 (OpenSSL, PBKDF2) y una frase que solo conocéis vosotros. El destino solo ve archivos ilegibles.
- Cada copia se **verifica restaurándola** en un Postgres temporal (ver más abajo). Si algo falla, el job se pone en rojo, GitHub envía un correo y se abre una incidencia con la etiqueta `copia-de-seguridad`.
- Los scripts solo **leen** de Supabase; nunca escriben ni borran nada allí.
- Las copias de la base de datos incluyen los usuarios de `auth` (con sus contraseñas ya cifradas por Supabase) y las 2.058+ muestras de CryoVault (`cv_*`).

### Qué no cubre

- Las **Edge Functions** y las migraciones ya están en este repositorio (`supabase/`), que es su copia. Los **secretos** de Supabase (claves SMTP, etc.) no se copian: guárdalos en un gestor de contraseñas.
- El proyecto antiguo de CryoVault (`yyfthcebyqylhjkrzsph`) es otro proyecto de Supabase y **no** entra en esta copia. Sus datos ya están en LabFlow (tablas `cv_*`); si va a seguir en uso, se puede duplicar el workflow con otros secretos.
- No es una copia en caliente con recuperación a un instante exacto: el punto de recuperación es la última copia (máximo 24 h de datos perdidos).

## Decisión pendiente: ¿dónde guardar las copias?

El workflow funciona con **cualquier almacenamiento compatible con S3**. Hay que elegir uno (no se ha contratado nada):

| Opción | Coste aproximado | Notas |
|---|---|---|
| **Cloudflare R2** (recomendada) | 10 GB gratis al mes y sin cobro por descargas; requiere cuenta y tarjeta | Tamaño previsto de todo: menos de 4 GB |
| **Backblaze B2** | 10 GB gratis; requiere cuenta | Muy sencillo; la descarga en una restauración puede tener un coste mínimo |
| **Amazon S3** | De pago por uso, céntimos al mes con estos tamaños | Más complejo de configurar |
| Repositorio privado distinto de GitHub | Gratis | No implementado: habría que subir como *release*; límite de 2 GB por archivo y menos cómodo de rotar |

Con cualquiera de las tres primeras, los secretos son los mismos (solo cambia el valor de `BACKUP_S3_ENDPOINT`).

## Secretos que debe configurar el usuario

Se crean en GitHub: **repositorio → Settings → Secrets and variables → Actions → New repository secret**. Pega cada valor ahí y nunca en un chat, un archivo del repositorio o un correo.

| Secreto | Qué es | Dónde se obtiene |
|---|---|---|
| `SUPABASE_DB_URL` | Cadena de conexión de Postgres del proyecto LabFlow | Supabase → proyecto → botón **Connect** → *Session pooler* (debe ser el *pooler*, no la conexión directa: GitHub solo usa IPv4). Sustituye `[YOUR-PASSWORD]` por la contraseña de la base de datos. Termina en algo como `...pooler.supabase.com:5432/postgres` |
| `SUPABASE_URL` | URL del proyecto, p. ej. `https://syuulozqwzveujlgppml.supabase.co` | Supabase → Project Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | Clave `service_role` (solo para leer los archivos de Storage) | Supabase → Project Settings → API Keys. Es una clave muy poderosa: no la uses en ningún otro sitio |
| `BACKUP_PASSPHRASE` | Frase de cifrado: larga y aleatoria (mínimo 30 caracteres) | La inventas tú (p. ej. 5–6 palabras al azar). **Guárdala también en un gestor de contraseñas y en papel: sin ella las copias no se pueden abrir y no hay forma de recuperarla** |
| `BACKUP_S3_ENDPOINT` | URL del almacenamiento. R2: `https://<ID_CUENTA>.r2.cloudflarestorage.com`. B2: `https://s3.<region>.backblazeb2.com` | Panel del proveedor |
| `BACKUP_S3_BUCKET` | Nombre del bucket (créalo **privado**, p. ej. `labflow-copias`) | Panel del proveedor |
| `BACKUP_S3_ACCESS_KEY_ID` | ID de la clave de acceso | Panel del proveedor: crea un token **solo para ese bucket** con lectura y escritura |
| `BACKUP_S3_SECRET_ACCESS_KEY` | Secreto de esa clave | Se muestra una sola vez al crearla |
| `BACKUP_S3_REGION` *(opcional)* | Región; por defecto `auto` (vale para R2). Para B2 pon la de tu bucket, p. ej. `eu-central-003` | Panel del proveedor |

Consejo: crea la clave del bucket **sin permiso de borrado** si el proveedor lo permite y activa el versionado/bloqueo de objetos, para que ni un fallo ni un atacante puedan borrar el histórico (la retención de los scripts necesita borrar; en ese caso limpia a mano de vez en cuando).

### Activarlo

1. Elige destino y crea el bucket privado y su clave.
2. Crea los 9 secretos (8 si omites `BACKUP_S3_REGION`).
3. En GitHub → pestaña **Actions** → *Copia de seguridad (Supabase)* → **Run workflow**. Tarda unos minutos.
4. Entra en tu bucket y comprueba que aparecen `db/diaria/labflow-db-AAAA-MM-DD.tar.gz.enc` y (con *incluir Storage* marcado) `storage/diaria/labflow-storage-….enc`.
5. A partir de ahí corre sola cada día. Si un día falla recibirás un correo de GitHub y una incidencia.

Nota: GitHub desactiva los workflows programados si el repositorio lleva 60 días sin actividad. Mira de vez en cuando la pestaña Actions o la carpeta del bucket (debería haber un archivo con la fecha de ayer).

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
2. **Descarga la copia** que quieras (la más reciente suele ser lo correcto) desde el bucket: `db/diaria/labflow-db-FECHA.tar.gz.enc` (y `storage/…` si hay que recuperar archivos). Con el panel del proveedor o con la CLI: `aws --endpoint-url <ENDPOINT> s3 cp s3://<BUCKET>/db/diaria/labflow-db-FECHA.tar.gz.enc .`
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

**Lo que este ensayo no demuestra** y se comprobará en la primera ejecución real: la conexión al *pooler* de Supabase y la compatibilidad de `pg_dump 17` con la base real (la prueba diaria de restauración del workflow lo vigila), y la restauración sobre un proyecto Supabase nuevo de verdad (los permisos del rol `postgres` de Supabase difieren algo de un superusuario; `restaurar-db.sh` está pensado para ello, pero conviene hacer un simulacro con un proyecto nuevo de prueba antes de necesitarlo).

## Ficheros

- `.github/workflows/copia-de-seguridad.yml`: programación, verificación y alertas.
- `scripts/backup/copiar-db.sh`, `verificar-db.sh`, `subir-y-rotar.sh`, `copiar-storage.sh`, `descargar-storage.mjs`: copia.
- `scripts/backup/restaurar-db.sh`, `restaurar-storage.mjs`: restauración.
- `scripts/backup/tablas-clave.txt`: tablas y mínimos que se comprueban.
