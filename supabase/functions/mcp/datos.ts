/**
 * Acceso a datos del conector MCP.
 *
 * Todas las consultas van con el token de la persona (nunca con la clave de
 * servicio), así que las políticas RLS deciden qué se ve, igual que en la web.
 * La cabecera `x-lab-slug` acota al laboratorio elegido a quien pertenece a
 * varios, como hace la web con el subdominio.
 */
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.76.1";
import type {
  Albaran,
  Factura,
  Laboratorio,
  Persona,
  Proveedor,
  Proyecto,
  Repositorio,
  Solicitud,
} from "./herramientas.ts";
import type { CantidadPorArticulo } from "./pendientes.ts";
import { ErrorDeHerramienta } from "./protocolo.ts";

const BUCKET = "LabFlow";
/** PostgREST devuelve como mucho 1000 filas por consulta; se pagina hasta el tope MAX_FILAS. */
const TAMANO_PAGINA = 1000;
const MAX_FILAS = 5000;
/** Los filtros `in (...)` viajan en la URL: se trocean para no pasarse de largo. */
const IDS_POR_CONSULTA = 100;

const SELECT_SOLICITUD = `
  id, request_number, created_at, status, vendor_id, requester_id, notes,
  project_codes, po_number, quote_url, po_url,
  items:request_items (id, product_name, catalog_number, brand, quantity, unit_price, format, notes),
  sede_id,
  shipping_address:shipping_addresses (name, city, sede_id)
`;

interface ErrorDeConsulta {
  message: string;
  code?: string;
}

/** `raise exception` de una función de la base de datos: el mensaje está escrito para la persona. */
const CODIGO_EXCEPCION_PROPIA = "P0001";
/** La RLS no deja hacer la operación. */
const CODIGO_SIN_PERMISO = "42501";

/** Como `exigir`, pero los rechazos que la persona puede entender le llegan tal cual. */
export const exigirAccion = <T>(resultado: { data: T | null; error: ErrorDeConsulta | null }, que: string): T => {
  const { error } = resultado;
  if (error?.code === CODIGO_EXCEPCION_PROPIA) throw new ErrorDeHerramienta(error.message);
  if (error?.code === CODIGO_SIN_PERMISO) throw new ErrorDeHerramienta(`${que}: tu cuenta no tiene permiso para hacerlo.`);
  return exigir(resultado, que);
};

export const exigir = <T>(resultado: { data: T | null; error: ErrorDeConsulta | null }, que: string): T => {
  if (resultado.error) throw new Error(`${que}: ${resultado.error.message}`);
  return resultado.data as T;
};

/** Cliente que actúa como la persona dueña del token. */
export const clienteDeUsuario = (url: string, claveAnon: string, token: string, labSlug?: string): SupabaseClient =>
  createClient(url, claveAnon, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
        ...(labSlug ? { "x-lab-slug": labSlug } : {}),
      },
    },
  });

// deno-lint-ignore no-explicit-any
export type Fila = Record<string, any>;

const aSolicitud = (fila: Fila): Solicitud => {
  const direccion = Array.isArray(fila.shipping_address) ? fila.shipping_address[0] : fila.shipping_address;
  return {
    id: fila.id,
    request_number: fila.request_number ?? null,
    created_at: fila.created_at,
    status: fila.status,
    vendor_id: fila.vendor_id ?? null,
    requester_id: fila.requester_id ?? null,
    notes: fila.notes ?? null,
    project_codes: fila.project_codes ?? null,
    po_number: fila.po_number ?? null,
    quote_url: fila.quote_url ?? null,
    po_url: fila.po_url ?? null,
    sede_id: fila.sede_id ?? direccion?.sede_id ?? null,
    direccion_envio: direccion ? [direccion.name, direccion.city].filter(Boolean).join(", ") : null,
    items: fila.items ?? null,
  };
};

// deno-lint-ignore no-explicit-any
type Consulta = any;

/**
 * Lee todas las filas de una consulta, página a página. PostgREST corta cada
 * respuesta en 1000 filas sin avisar, así que un `.limit()` mayor no sirve.
 * La consulta tiene que venir ordenada por algo único para que las páginas no
 * se pisen.
 */
export const leerTodo = async (construir: () => Consulta, que: string): Promise<Fila[]> => {
  const filas: Fila[] = [];
  for (let desde = 0; desde < MAX_FILAS; desde += TAMANO_PAGINA) {
    const pagina = exigir<Fila[]>(await construir().range(desde, desde + TAMANO_PAGINA - 1), que);
    filas.push(...pagina);
    if (pagina.length < TAMANO_PAGINA) break;
  }
  return filas;
};

export const trocear = <T>(lista: readonly T[], tamano: number): T[][] => {
  const trozos: T[][] = [];
  for (let i = 0; i < lista.length; i += tamano) trozos.push(lista.slice(i, i + tamano));
  return trozos;
};

/** Laboratorios activos de los que la persona es miembro (lo decide la RLS de `labs`). */
export const laboratoriosDe = async (cliente: SupabaseClient): Promise<Laboratorio[]> => {
  const filas = exigir<Fila[]>(
    await cliente.from("labs").select("id, slug, name").eq("activo", true).order("name"),
    "No se pudieron leer los laboratorios"
  );
  return filas.map((fila) => ({ id: fila.id, slug: fila.slug, nombre: fila.name }));
};

export const crearRepositorio = (cliente: SupabaseClient, usuarioId: string): Repositorio => {
  const solicitudes = async (estados?: readonly string[]): Promise<Solicitud[]> => {
    const filas = await leerTodo(() => {
      const consulta = cliente.from("requests").select(SELECT_SOLICITUD);
      const filtrada = estados?.length ? consulta.in("status", [...estados]) : consulta;
      return filtrada.order("created_at", { ascending: false }).order("id", { ascending: false });
    }, "No se pudieron leer las solicitudes");
    return filas.map(aSolicitud);
  };

  const unaSolicitud = async (columna: "id" | "request_number", valor: string): Promise<Solicitud | null> => {
    const filas = exigir<Fila[]>(
      await cliente.from("requests").select(SELECT_SOLICITUD).eq(columna, valor).limit(1),
      "No se pudo leer la solicitud"
    );
    return filas.length > 0 ? aSolicitud(filas[0]) : null;
  };

  /** Cantidades por artículo de las tablas de recepción o de facturación. */
  const cantidades = async (
    tabla: "received_items" | "invoiced_items",
    columnaCantidad: "quantity_received" | "quantity_invoiced",
    padre: "slip_id" | "invoice_id",
    solicitudIds: readonly string[],
  ): Promise<CantidadPorArticulo[]> => {
    // De trozo en trozo, no en paralelo: con mucho historial serían decenas de
    // consultas a la vez desde una función con memoria y tiempo limitados.
    const filas: Fila[] = [];
    for (const ids of trocear(solicitudIds, IDS_POR_CONSULTA)) {
      filas.push(
        ...(await leerTodo(
          () =>
            cliente
              .from(tabla)
              .select(`id, ${columnaCantidad}, request_item_id, ${padre}!inner(request_id)`)
              .in(`${padre}.request_id`, ids)
              .order("id"),
          "No se pudieron leer las cantidades recibidas o facturadas"
        ))
      );
    }
    return filas.map((fila) => ({
      request_item_id: fila.request_item_id,
      cantidad: Number(fila[columnaCantidad]) || 0,
    }));
  };

  const proveedores = async (labId: string): Promise<Proveedor[]> => {
    const [fichas, ajustes] = await Promise.all([
      leerTodo(
        () => cliente.from("vendors").select("id, name, contact_person, email, email_presupuesto, email_pedido, phone, notes, brands, scope, lab_id").order("id"),
        "No se pudieron leer los proveedores"
      ),
      leerTodo(
        () => cliente.from("vendor_lab_overrides").select("vendor_id, email, email_presupuesto, email_pedido, contact_person, phone, notes, disabled_for_lab").eq("lab_id", labId).order("vendor_id"),
        "No se pudieron leer los ajustes de proveedores"
      ),
    ]);
    const ajustePorProveedor = new Map(ajustes.map((fila) => [fila.vendor_id, fila]));
    // Misma regla que la web (src/lib/vendors.ts): globales con el ajuste del lab,
    // más los privados de este lab; fuera los desactivados para el lab.
    return fichas
      .filter((ficha) =>
        ficha.scope === "lab" ? ficha.lab_id === labId : !ajustePorProveedor.get(ficha.id)?.disabled_for_lab
      )
      .map((ficha) => {
        const ajuste = ficha.scope === "lab" ? undefined : ajustePorProveedor.get(ficha.id);
        const email = ajuste?.email ?? ficha.email ?? null;
        return {
          id: ficha.id,
          nombre: ficha.name,
          contacto: ajuste?.contact_person ?? ficha.contact_person ?? null,
          email_presupuesto: (ajuste?.email_presupuesto ?? ficha.email_presupuesto ?? email) || null,
          email_pedido: (ajuste?.email_pedido ?? ficha.email_pedido ?? email) || null,
          telefono: ajuste?.phone ?? ficha.phone ?? null,
          marcas: Array.isArray(ficha.brands) ? ficha.brands : [],
          notas: ajuste?.notes ?? ficha.notes ?? null,
          ambito: ficha.scope === "lab" ? "lab" : "global",
        };
      });
  };

  const personas = async (): Promise<Persona[]> =>
    (await leerTodo(
      () => cliente.from("profiles").select("id, first_name, last_name, email").order("id"),
      "No se pudieron leer las personas"
    )).map((fila) => ({
      id: fila.id,
      nombre: [fila.first_name, fila.last_name].filter(Boolean).join(" ") || fila.email || "Sin nombre",
    }));

  const proyectos = async (): Promise<Proyecto[]> =>
    (await leerTodo(
      () => cliente.from("projects").select("id, name, code").order("id"),
      "No se pudieron leer los proyectos"
    )).map((fila) => ({ id: fila.id, nombre: fila.name, codigo: fila.code ?? null }));

  const albaranes = async (solicitudId: string): Promise<Albaran[]> =>
    exigir<Albaran[]>(
      await cliente
        .from("packing_slips")
        .select("id, slip_number, received_at, slip_url")
        .eq("request_id", solicitudId)
        .order("received_at", { ascending: true }),
      "No se pudieron leer los albaranes"
    );

  const facturas = async (solicitudId: string): Promise<Factura[]> =>
    exigir<Factura[]>(
      await cliente
        .from("invoices")
        .select("id, invoice_number, invoiced_at, invoice_url")
        .eq("request_id", solicitudId)
        .order("invoiced_at", { ascending: true }),
      "No se pudieron leer las facturas"
    );

  const firmarArchivo = async (ruta: string, segundos: number): Promise<string | null> => {
    const { data, error } = await cliente.storage.from(BUCKET).createSignedUrl(ruta, segundos);
    if (error) {
      console.error("[mcp] No se pudo firmar el archivo:", error.message);
      return null;
    }
    return data?.signedUrl ?? null;
  };

  // La misma función que usa la web: albarán, líneas, inventario y estado en una transacción.
  const recibir: Repositorio["recibir"] = async (solicitudId, numeroAlbaran, lineas) => {
    const resultado = exigirAccion<Fila>(
      await cliente.rpc("receive_items", {
        p_request_id: solicitudId,
        p_slip_number: numeroAlbaran ?? "",
        p_slip_url: null,
        p_sede_id: null,
        p_items: lineas.map((linea) => ({
          request_item_id: linea.request_item_id,
          quantity_received: linea.cantidad,
          storage_location: null,
          antibody: null,
        })),
      }),
      "No se pudo registrar la recepción"
    );
    console.info(`[mcp] Recepción registrada: usuario ${usuarioId}, solicitud ${solicitudId}, albarán ${resultado.id}`);
    return { numero: resultado.slip_number, completa: resultado.completa === true };
  };

  // Como en la web, factura y líneas son dos inserciones; si fallan las líneas se retira la factura.
  const facturar: Repositorio["facturar"] = async (solicitudId, numeroFactura, lineas) => {
    const factura = exigirAccion<Fila>(
      await cliente
        .from("invoices")
        .insert({ request_id: solicitudId, invoice_number: numeroFactura, invoiced_by: usuarioId, invoice_url: null })
        .select("id, invoice_number")
        .single(),
      "No se pudo registrar la factura"
    );
    const lineasGuardadas = await cliente.from("invoiced_items").insert(
      lineas.map((linea) => ({
        invoice_id: factura.id,
        request_item_id: linea.request_item_id,
        quantity_invoiced: linea.cantidad,
      }))
    );
    if (lineasGuardadas.error) {
      const retirada = await cliente.from("invoices").delete().eq("id", factura.id);
      if (retirada.error) {
        console.error("[mcp] Factura sin líneas que no se pudo retirar:", factura.id, retirada.error.message);
        throw new ErrorDeHerramienta(
          `La factura «${factura.invoice_number}» se ha creado, pero sin artículos, y no se ha podido retirar. Bórrala desde la web antes de volver a intentarlo.`
        );
      }
      exigirAccion({ data: null, error: lineasGuardadas.error }, "No se pudieron registrar los artículos de la factura");
    }
    console.info(`[mcp] Factura registrada: usuario ${usuarioId}, solicitud ${solicitudId}, factura ${factura.id}`);
    return { numero: factura.invoice_number };
  };

  return {
    recibir,
    facturar,
    solicitudes,
    solicitudPorId: (id) => unaSolicitud("id", id),
    solicitudPorNumero: (numero) => unaSolicitud("request_number", numero),
    recibidos: (ids) => cantidades("received_items", "quantity_received", "slip_id", ids),
    facturados: (ids) => cantidades("invoiced_items", "quantity_invoiced", "invoice_id", ids),
    proveedores,
    personas,
    proyectos,
    albaranes,
    facturas,
    firmarArchivo,
  };
};
