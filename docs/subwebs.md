# Subwebs por laboratorio (cardio.lab-flow.es, …)

Cada laboratorio vive en su subdominio, con sus propios datos y usuarios. Un
mismo despliegue de Vercel y una misma base de Supabase sirven a todos; el
aislamiento lo hace la base de datos (RLS), no la interfaz.

## Cómo funciona

- **Subdominio → lab.** `cardio.lab-flow.es` carga el lab con `slug = 'cardio'`
  (`src/lib/lab-host.ts`). El dominio base, `www`, `app` y el dominio actual de
  producción usan FarBioQ, para no romper lo que ya funciona.
- **Cabecera `x-lab-slug`.** El cliente de Supabase la envía en REST y storage.
  Las políticas RLS la usan para acotar al lab de la subweb a quien pertenezca a
  varios (un gestor). Es solo un estrechamiento: el acceso real sale siempre de
  `lab_members`.
- **Sin bypass.** Ni el propietario ni un Admin global ven datos de un lab en el
  que no son miembros. "Admin" a efectos de datos es `admin_lab` dentro de su lab.
- **Funciones por lab.** `labs.features` (`sofia`, `citometria`). Vacío por defecto.
  Solo FarBioQ las tiene. Se cambian por SQL de plataforma, no desde la app.
- **Gestor en varios labs.** Una sola cuenta con una fila en `lab_members` por lab.
  El selector de la cabecera salta a la subweb del otro lab. Hay que iniciar
  sesión en cada subdominio (las sesiones del navegador son por dominio).

## Alta de un laboratorio nuevo (operación de plataforma)

1. Crear el lab y su sede (SQL o `select create_lab_with_sedes(...)` como propietario):

   ```sql
   select public.create_lab_with_sedes(
     'Cardio', 'cardio', 'Laboratorio de cardiología', null, '[]'::jsonb,
     '[{"id":"cardio-lab","name":"Cardio","tipo":"otro"}]'::jsonb);
   ```

2. Invitar a su primer administrador. El propietario puede invitar a cualquier
   lab con `invite-user` (`labId`, `labRole: "admin_lab"`) sin ver sus datos.
   Si esa persona ya tiene cuenta, se le añade al lab sin nueva invitación.
3. Añadir el dominio en Vercel (ver abajo; el comodín ya cubre `cardio`).
4. (Opcional) activar funciones: `update labs set features = '{sofia}' where slug = 'cardio';`

## Vercel y DNS (una sola vez)

1. Dominio `lab-flow.es` en el proyecto de Vercel y el **comodín `*.lab-flow.es`**.
   El comodín requiere que los DNS del dominio estén en Vercel (nameservers
   `ns1.vercel-dns.com` / `ns2.vercel-dns.com`) para emitir el certificado.
2. Variables de entorno: `VITE_BASE_DOMAIN=lab-flow.es` (y, si hace falta,
   `VITE_DEFAULT_LAB_SLUG=farbioq`).
3. Supabase → Authentication → URL Configuration: añadir
   `https://*.lab-flow.es/**` a *Redirect URLs*.
4. Desarrollo y previews: `http://localhost:5173/?lab=cardio` fuerza el lab (solo
   en localhost y `*.vercel.app`).

## Orden de despliegue

1. Aplicar `supabase/migrations/20261129100000_aislamiento_por_lab.sql`.
   Vuelta atrás: `supabase/rollback/20261129100000_aislamiento_por_lab_down.sql`.
2. Desplegar las funciones Edge (`_shared/lab-auth.ts` es compartido).
3. Desplegar el frontend. Si el frontend sale antes que la migración, funciona
   como hasta ahora (no encuentra `lab_by_slug` y entra en modo anterior).

## Pendiente / límites conocidos

- La identidad de correo por defecto de la plataforma (`SMTP_FROM`) la puede usar
  cualquier lab. Los labs nuevos deberían usar su propio buzón.
- Plantillas de correo: las existentes pasan a FarBioQ; un lab nuevo no tiene
  plantillas hasta que se le creen.
- Sesión compartida entre subdominios (cookie en `.lab-flow.es`) para no iniciar
  sesión en cada uno.
- Los roles globales (`profiles.role`) siguen siendo globales; la matriz de
  permisos es común a todos los labs.
- `create_request_with_items` no comprueba que proveedor/proyecto sean del mismo
  lab que el pedido.
