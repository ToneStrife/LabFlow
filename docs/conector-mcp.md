# Conector MCP (LabFlow dentro de Claude)

Permite consultar LabFlow desde Claude (u otro cliente MCP) sin abrir la web:
solicitudes y su fase, artículos por recibir, recibidos sin factura, proveedores
y documentos. Además puede **registrar recepciones y facturas**. De CryoVault
consulta congeladores, cajas y muestras, y puede **dar de alta muestras** en una
caja. No borra ni corrige nada.

## Cómo funciona

- **Servidor.** La función Edge `mcp` (`supabase/functions/mcp`). Es un servidor
  MCP remoto por HTTP, sin estado. Dirección:
  `https://<ref>.supabase.co/functions/v1/mcp`.
- **Quién eres.** Cada persona entra con su cuenta de LabFlow por OAuth (servidor
  OAuth 2.1 de Supabase Auth). Claude nunca ve la contraseña.
- **Qué ves.** Todas las consultas se hacen con el token de la persona, no con la
  clave de servicio: deciden las políticas RLS, igual que en la web. Quien
  pertenece a varios laboratorios indica cuál en cada consulta (parámetro
  `laboratorio`); el servidor lo acota con la cabecera `x-lab-slug`, como hace la
  web con el subdominio.
- **Consentimiento.** La primera vez, Supabase manda a la persona a
  `https://<Site URL>/oauth/consent`, una pantalla de LabFlow
  (`src/pages/ConsentimientoOAuth.tsx`) donde inicia sesión y autoriza o deniega.

## Herramientas

| Herramienta | Qué devuelve |
| --- | --- |
| `listar_laboratorios` | Laboratorios de la persona |
| `resumen_panel` | Las cifras de las tarjetas del panel |
| `listar_solicitudes` | Solicitudes, con filtro por fase (`pendiente`, `presupuesto`, `po_pendiente`, `por_recibir`, `sin_facturar`, `recibida`, `denegada`, `cancelada`) y por texto |
| `ver_solicitud` | Ficha: artículos con pedido / recibido / facturado y lista de documentos |
| `listar_articulos_por_recibir` | Artículos de pedidos hechos con unidades por llegar |
| `listar_recibidos_sin_factura` | Artículos recibidos con unidades sin facturar |
| `listar_proveedores` | Proveedores del lab con contacto, correos y marcas |
| `obtener_enlace_documento` | Enlace de descarga de un documento, válido 5 minutos |

### Acciones

| Herramienta | Qué hace |
| --- | --- |
| `registrar_recepcion` | Albarán con las unidades recibidas de una solicitud ya pedida. Usa la misma función de la base de datos que la web (`receive_items`): suma al inventario y, si ha llegado todo, deja la solicitud como recibida |
| `registrar_factura` | Factura (número y unidades por artículo) sobre lo recibido y aún sin facturar |

- **Quién puede.** Los mismos permisos que en la web (`reception.receive`); lo
  decide la base de datos.
- **Confirmación en dos pasos.** Sin `confirmar: true` no guardan nada: devuelven
  el resumen (laboratorio, solicitud, artículos y cantidades) que monta el
  servidor, y solo la segunda llamada registra. Así la persona ve dos pasos y un
  texto colado en una nota no puede disparar el registro de una sola vez.
  En Claude, además, cada persona elige si una herramienta se ejecuta sola o
  pide permiso, y el administrador puede desactivar herramientas concretas.
- **Sin archivos.** El conector no recibe PDF. La idea es que la persona adjunte
  el albarán o la factura en el chat, el asistente lo lea y pase aquí el número
  y las líneas. El archivo en sí se adjunta desde la web; hoy la web solo deja
  adjuntarlo al crear la factura, así que las facturas registradas por el
  conector quedan sin PDF.
- **Anticuerpos.** La recepción no da de alta viales (lote y caducidad): la web
  los propone después en «llegadas de anticuerpos».
- **Sin sede, no.** Si ni la solicitud ni su dirección de envío tienen sede, la
  recepción se rechaza y hay que hacerla en la web, que deja elegirla.
- **Facturas, sin candado en la base de datos.** Igual que en la web, factura y
  líneas son dos inserciones y nada impide en la base de datos facturar más de
  lo recibido si dos registros coinciden a la vez. El conector lo comprueba
  antes, pero lo que lo cerraría es una función SQL transaccional (como
  `receive_items`) y un índice único por solicitud y número de factura.
- **Rastro.** Cada registro deja una línea en los registros de la función con
  usuario, solicitud y albarán o factura.
- **Deshacer.** Borrar un albarán o una factura, o corregir cantidades, solo
  desde la web.

### CryoVault

| Herramienta | Qué hace |
| --- | --- |
| `cryovault_listar_congeladores` | Congeladores con temperatura, ubicación, cajas y celdas ocupadas y libres |
| `cryovault_listar_cajas` | Cajas con su congelador, tamaño y sitio libre; filtro por congelador y texto |
| `cryovault_ver_caja` | Contenido de una caja: muestras con su posición, las que están fuera en uso y las posiciones libres |
| `cryovault_buscar_muestras` | Muestras por código, paciente, sujeto, proyecto, tipo, subtipo o notas, con su congelador, caja y posición |
| `cryovault_guardar_muestras` | **Acción.** Da de alta una lista de muestras en una caja existente o creada en el momento, y decide la celda de cada una |

- **Quién puede.** Lo mismo que en la web: `cryovault.view` para consultar y
  `cryovault.manage` para dar de alta, y solo en laboratorios con la función
  `cryovault`. Lo decide la base de datos (`cv_can` en las políticas de las
  tablas `cv_*`); sin permiso, las consultas salen vacías.
- **Colocación.** La muestra que trae `posicion` (por ejemplo `A3`) la
  conserva; las demás ocupan las celdas libres en el orden de la lista, por
  filas (lo habitual) o por columnas. Si no caben, una celda está ocupada o hay
  un código repetido en la lista, no se guarda nada. Hasta 200 muestras por
  llamada.
- **Caja nueva.** Con `crear_caja` hay que decir el congelador; el tamaño, si
  no se indica, es el habitual del laboratorio. La caja queda sin zona asignada:
  se coloca en su balda desde la web.
- **Confirmación en dos pasos**, como las otras acciones: sin `confirmar`
  devuelve el reparto (caja y posición de cada muestra) y no guarda.
- **Códigos repetidos.** La base de datos no impide dos muestras con el mismo
  código (la web tampoco). El conector avisa en el resumen si alguno ya existe,
  pero no lo bloquea.
- **Dos pasos sin transacción.** La caja y las muestras son dos inserciones.
  Las muestras entran todas o ninguna; si fallan tras crear la caja, la caja
  queda vacía y el mensaje dice cómo reintentar. Como en la web, no hay candado
  en la base de datos si dos personas llenan la misma celda a la vez; lo
  cerraría un índice único por caja y celda (no está hecho).
- **Un laboratorio cada vez.** Las políticas de CryoVault dejan ver a la vez
  todos los laboratorios de la persona; el conector filtra además por el
  laboratorio elegido (`lab_id`) en cada consulta.
- **Cajas que no admiten altas.** Las archivadas, las que están fuera del
  congelador en uso y las de más de 26 filas o 50 columnas.
- **Lo que no hace.** Sacar, devolver, mover, editar o borrar muestras, ni
  crear congeladores o racks: solo desde la web.

«Por recibir» y «sin facturar» se calculan con la misma regla que el panel de la
web (`src/hooks/use-pending-items.ts`, `use-pending-invoices.ts`); la copia del
servidor está en `supabase/functions/mcp/pendientes.ts`. Si cambia una, cambiar
la otra.

## Puesta en marcha (una sola vez)

1. **Activar el servidor OAuth.** Panel de Supabase → *Authentication* → *OAuth
   Server*: activarlo y poner *Authorization Path* = `/oauth/consent`.
   Después, una de dos:
   - **Recomendado: registrar a Claude a mano** y dejar desactivado el *Dynamic
     Client Registration*. En *OAuth Server* → nueva aplicación, con la dirección
     de vuelta que indique Claude al añadir el conector (hoy
     `https://claude.ai/api/mcp/auth_callback`). El *client id* y el secreto se
     pegan en los ajustes avanzados del conector en Claude. Así solo existe la
     aplicación que has creado tú.
   - **Más cómodo: activar *Dynamic Client Registration*.** Claude se registra
     solo, pero también puede registrarse cualquiera con el nombre que quiera
     (por ejemplo «Claude») y mandar a alguien del laboratorio un enlace de
     autorización. La pantalla de consentimiento enseña siempre el sitio que
     recibe el acceso y marca como «no verificada» toda aplicación que no vuelva
     a `claude.ai` / `claude.com`, pero depende de que la persona lo lea.
2. **Comprobar el Site URL.** *Authentication* → *URL Configuration*: el *Site
   URL* tiene que ser la web de Vercel (`https://lab-flow.es`), porque la
   pantalla de consentimiento es `Site URL + /oauth/consent`. En GitHub Pages esa
   ruta no existe.
3. **Desplegar la web** con esta rama (trae la pantalla de consentimiento).
4. **Desplegar la función**, sin verificación de JWT en la puerta:

   ```bash
   supabase functions deploy mcp
   ```

   `supabase/config.toml` fija `verify_jwt = false` para esta función (si se
   despliega desde el panel o por otra vía, hay que desactivar *Verify JWT* a
   mano). Es a propósito: una petición sin token tiene que llegar a la función para que
   responda `401` con la cabecera `WWW-Authenticate` que dice al cliente dónde
   autenticarse. El token se valida dentro (`auth.getUser`).
5. **Añadir el conector en Claude.** El administrador de la cuenta de equipo:
   *Configuración de la organización* → *Conectores* → añadir conector
   personalizado con la dirección de la función, tal cual y sin barra final
   (`https://<ref>.supabase.co/functions/v1/mcp`): el cliente la compara con la
   que anuncia el servidor. Después cada persona lo conecta
   desde su cuenta y pasa por la pantalla de consentimiento.

Variables opcionales de la función: `MCP_PUBLIC_URL` (si se sirve tras un dominio
propio), `LABFLOW_BASE_DOMAIN` (por defecto `lab-flow.es`) y
`LABFLOW_DEFAULT_LAB_SLUG` (por defecto `farbioq`); las dos últimas solo se usan
para construir los enlaces a las fichas de la web.

## Comprobaciones

```bash
# Lógica (protocolo, cálculo de pendientes, colocación en cajas, herramientas), sin base de datos:
node --experimental-strip-types scripts/probar-mcp.mjs

# Tras desplegar: sin token debe dar 401 con WWW-Authenticate…
curl -i -X POST https://<ref>.supabase.co/functions/v1/mcp

# …y los metadatos deben apuntar a Supabase Auth:
curl https://<ref>.supabase.co/functions/v1/mcp/.well-known/oauth-protected-resource
```

Para probar el flujo completo sin Claude: `npx @modelcontextprotocol/inspector`
con la dirección de la función.

## Límites conocidos

- **El token vale más que el conector.** El conector solo ofrece consultas y tres
  acciones, pero el token que recibe la aplicación es un token normal de la persona: quien lo
  tuviera podría llamar a la API de Supabase con todos sus permisos, también los
  de escritura. Lo guarda Anthropic, no el modelo. Para cerrarlo del todo habría
  que añadir políticas RLS restrictivas que nieguen las escrituras a los tokens
  con `client_id` (los de OAuth); no está hecho.
- **Enlaces de documentos.** Quien tenga el enlace puede descargar el archivo
  durante 5 minutos, sin iniciar sesión.
- **Firma de tokens.** El conector pide solo el ámbito `email`. Si un cliente
  pidiera `openid`, Supabase necesita claves de firma asimétricas en el proyecto
  (*Authentication* → *Signing Keys*).
- **Revocar el acceso.** Hoy solo desde el panel de Supabase (*OAuth Server*) o
  desconectando el conector en Claude; no hay pantalla en LabFlow.
- **Historial grande.** Cada consulta lee como mucho 5000 solicitudes. Las
  cuentas de «sin facturar» recorren todas las pedidas y recibidas del
  laboratorio; con muchos años de historial convendría pasarlas a una función
  SQL.
- **Texto escrito por otras personas.** Notas y nombres de producto llegan al
  modelo (acortados y avisados como datos). Alguien del laboratorio podría
  escribir ahí instrucciones para el asistente de otra persona; es un riesgo de
  cualquier conector y no se puede eliminar del todo desde el servidor.
- **Sin sedes.** Las consultas son de todo el laboratorio, no se filtra por sede.
- **Sin límite de peticiones propio**: solo los de la plataforma de Supabase.
- **El servidor OAuth de Supabase está en beta.**
