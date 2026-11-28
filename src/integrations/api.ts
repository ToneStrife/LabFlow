import { supabase } from "./supabase/client";
import {
  Profile,
  Vendor,
  AccountManager,
  Project,
  SupabaseRequest,
  RequestItem,
  RequestStatus,
  InventoryItem,
  EmailTemplate,
  Expenditure,
  UserNotificationPreferences,
  SupabaseRequestItem,
} from "@/data/types";
import { buildAuthReturnUrl } from "@/lib/auth-redirect";
import { esHostGmailSmtp, resolveSmtpUser } from "@/lib/smtp";
import { uploadRequestFile } from "@/utils/upload-request-file";
import { escapeHtml } from "@/utils/escape-html";
import { mensajeDeErrorDeFuncion } from "@/utils/function-error";
import { availableStatusNotifications } from "@/hooks/use-notification-preferences";
import { InventoryItemFormData } from "@/hooks/use-inventory"; 

interface FuzzySearchResult {
  inv: InventoryItem[];
  req: SupabaseRequestItem[];
}

export const apiFuzzySearchInternal = async (searchTerm: string): Promise<FuzzySearchResult> => {
  const [inventoryResult, requestItemsResult] = await Promise.all([
    supabase.rpc('search_inventory', { search_term: searchTerm }),
    supabase.rpc('search_request_items', { search_term: searchTerm }),
  ]);

  if (inventoryResult.error) {
    console.error("Error searching inventory:", inventoryResult.error);
    throw new Error(inventoryResult.error.message);
  }
  if (requestItemsResult.error) {
    console.error("Error searching request items:", requestItemsResult.error);
    throw new Error(requestItemsResult.error.message);
  }

  return {
    inv: inventoryResult.data as InventoryItem[],
    req: requestItemsResult.data as SupabaseRequestItem[],
  };
};

export const apiGetProfiles = async (): Promise<Profile[]> => {
  const { data, error } = await supabase.from('profiles').select('id, first_name, last_name, email, avatar_url, updated_at, role, default_sede_id, notify_on_status_change, notify_on_new_request');
  if (error) throw new Error(error.message);
  return data as Profile[];
};

export const apiUpdateProfile = async (id: string, data: Partial<Profile>): Promise<void> => {
  const { data: updated, error } = await supabase
    .from('profiles')
    .update(data)
    .eq('id', id)
    .select('id')
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!updated) {
    throw new Error('No se pudo actualizar el perfil. Comprueba tus permisos.');
  }
};

/**
 * Llama a una Edge Function de gestion de usuarios.
 *
 * Arregla dos cosas que antes fallaban a ciegas. Una, refresca la sesion
 * antes de llamar: el token caduca y la funcion responde 401 sin explicar
 * nada. Y dos, saca el mensaje real del cuerpo de la respuesta, que
 * supabase-js guarda en error.context y no en error.message, de ahi el
 * "Edge Function returned a non-2xx status code" que no dice nada.
 */
const invocarFuncionDeUsuarios = async (
  nombre: string,
  cuerpo: Record<string, unknown>,
): Promise<any> => {
  const { data: { session }, error: refreshError } = await supabase.auth.refreshSession();
  if (refreshError || !session) {
    throw new Error("Tu sesión ha caducado. Vuelve a iniciar sesión e inténtalo de nuevo.");
  }

  const { data, error } = await supabase.functions.invoke(nombre, {
    body: JSON.stringify(cuerpo),
    method: 'POST',
  });

  if (!error) return data;

  let mensaje = error.message;

  if (data && typeof data === 'object' && 'error' in data) {
    mensaje = (data as any).error;
  }

  const contexto = (error as any).context;
  if (contexto instanceof Response) {
    try {
      const cuerpoError = await contexto.clone().json();
      if (cuerpoError?.error) mensaje = cuerpoError.error;
    } catch {
      // La respuesta no era JSON: nos quedamos con lo que traiga el error.
    }
    if (contexto.status === 401) {
      mensaje = "Tu sesión ha caducado. Vuelve a iniciar sesión e inténtalo de nuevo.";
    } else if (contexto.status === 403) {
      mensaje = "Hace falta ser administrador para esto.";
    }
  }

  throw new Error(mensaje);
};

export const apiDeleteProfile = async (id: string): Promise<void> => {
  await invocarFuncionDeUsuarios('delete-user', { userIdToDelete: id });
};

interface InviteUserData {
  email: string;
  first_name?: string;
  last_name?: string;
  role?: Profile['role'];
  /** Laboratorio al que se invita (el de esta subweb). */
  labId: string;
}

export const apiInviteUser = async (data: InviteUserData): Promise<any> => {
  const { email, first_name, last_name, role, labId } = data;

  return invocarFuncionDeUsuarios('invite-user', {
    email,
    first_name,
    last_name,
    role,
    labId,
    redirectTo: buildAuthReturnUrl(),
  });
};

export const apiResetUserPassword = async (userId: string): Promise<void> => {
  await invocarFuncionDeUsuarios('reset-user-password', {
    userId,
    redirectTo: buildAuthReturnUrl(),
  });
};

export const apiGetVendors = async (): Promise<Vendor[]> => {
  const { data, error } = await supabase.from('vendors').select('*');
  if (error) throw new Error(error.message);
  return data;
};

export const apiAddVendor = async (data: Omit<Vendor, "id" | "created_at">): Promise<Vendor> => {
  const { data: newVendor, error } = await supabase
        .from('vendors')
        .insert([{
          name: data.name,
          contact_person: data.contact_person,
          email: data.email,
          phone: data.phone,
          notes: data.notes,
          brands: data.brands,
        }])
        .select()
        .single();
  if (error) throw new Error(error.message);
  return newVendor as Vendor;
};

export const apiUpdateVendor = async (id: string, data: Partial<Omit<Vendor, "id" | "created_at">>): Promise<Vendor> => {
  const { data: updatedVendor, error } = await supabase
        .from('vendors')
        .update({
          name: data.name,
          contact_person: data.contact_person,
          email: data.email,
          phone: data.phone,
          notes: data.notes,
          brands: data.brands,
        })
        .eq('id', id)
        .select()
        .single();
  if (error) throw new Error(error.message);
  return updatedVendor as Vendor;
};

export const apiDeleteVendor = async (id: string): Promise<void> => {
  const { error } = await supabase.from('vendors').delete().eq('id', id);
  if (error) throw new Error(error.message);
};

export const apiGetAccountManagers = async (): Promise<AccountManager[]> => {
  const { data, error } = await supabase.from('account_managers').select('*');
  if (error) throw new Error(error.message);
  return data;
};

export const apiAddAccountManager = async (data: Omit<AccountManager, "id" | "created_at">): Promise<AccountManager> => {
  const { data: newManager, error } = await supabase.from('account_managers').insert(data).select().single();
  if (error) throw new Error(error.message);
  return newManager as AccountManager;
};

export const apiUpdateAccountManager = async (id: string, data: Partial<Omit<AccountManager, "id" | "created_at">>): Promise<AccountManager> => {
  const { data: updatedManager, error } = await supabase.from('account_managers').update(data).eq('id', id).select().single();
  if (error) throw new Error(error.message);
  return updatedManager as AccountManager;
};

export const apiDeleteAccountManager = async (id: string): Promise<void> => {
  const { error } = await supabase.from('account_managers').delete().eq('id', id);
  if (error) throw new Error(error.message);
};

export const apiGetProjects = async (): Promise<Project[]> => {
  const { data, error } = await supabase.from('projects').select('*');
  if (error) throw new Error(error.message);
  return data;
};

export const apiAddProject = async (data: Omit<Project, "id" | "created_at">): Promise<Project> => {
  const { data: newProject, error } = await supabase.from('projects').insert(data).select().single();
  if (error) throw new Error(error.message);
  return newProject as Project;
};

export const apiUpdateProject = async (id: string, data: Partial<Omit<Project, "id" | "created_at">>): Promise<Project> => {
  const { data: updatedProject, error } = await supabase.from('projects').update(data).eq('id', id).select().single();
  if (error) throw new Error(error.message);
  return updatedProject as Project;
};

export const apiDeleteProject = async (id: string): Promise<void> => {
  const { error } = await supabase.from('projects').delete().eq('id', id);
  if (error) throw new Error(error.message);
};

export const apiGetRequests = async (): Promise<SupabaseRequest[]> => {
  const { data: requestsData, error: requestsError } = await supabase
    .from('requests')
    .select(`
      *,
      items:request_items (*),
      shipping_address:shipping_addresses (*),
      billing_address:billing_addresses (*)
    `)
    .order('created_at', { ascending: false });

  if (requestsError) {
    throw new Error(requestsError.message);
  }

  const requests: SupabaseRequest[] = requestsData.map(req => ({
    ...req,
    items: req.items || null,
    quote_url: req.quote_url || null,
    po_number: req.po_number || null,
    po_url: req.po_url || null,
    slip_url: req.slip_url || null,
    project_codes: req.project_codes || null,
    notes: req.notes || null,
    account_manager_id: req.account_manager_id || null,
    shipping_address_id: req.shipping_address_id || null,
    billing_address_id: req.billing_address_id || null,
    request_number: req.request_number || null,
  })) as SupabaseRequest[];

  return requests;
};

interface AddRequestData {
  vendorId: string;
  requesterId: string;
  accountManagerId: string | null;
  shippingAddressId: string; 
  billingAddressId: string; 
  notes?: string | null;
  projectCodes?: string[] | null;
  items: RequestItem[];
}

const getNotificationRecipients = async (preferenceField: keyof Profile, roles: Profile['role'][] = ['Admin']): Promise<Profile[]> => {
    const { data, error } = await supabase
        .from('profiles')
        .select(`id, first_name, last_name, role, ${preferenceField}`)
        .in('role', roles)
        .eq(preferenceField, true);

    if (error) {
        console.error(`Error fetching profiles for notification preference ${preferenceField}:`, error);
        return [];
    }
    return data as Profile[] || [];
};

const getRequesterProfile = async (requesterId: string): Promise<Profile | null> => {
    const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', requesterId)
        .single();
    if (error) {
        return null;
    }
    return data as Profile;
};

const avisarNuevaSolicitud = async (created: SupabaseRequest, requesterId: string): Promise<void> => {
  try {
    const requester = await getRequesterProfile(requesterId);
    const requesterName = requester ? `${requester.first_name || ''} ${requester.last_name || ''}`.trim() : 'Alguien';
    const requestNumber = created.request_number || created.id.substring(0, 8);
    const sedeId = created.sede_id ?? null;
    const pushIds = new Set<string>();

    if (sedeId) {
      const { data: destinatarios } = await supabase.rpc('destinatarios_aviso_solicitud', { p_sede_id: sedeId });
      const lista = (destinatarios ?? []) as Array<{ user_id: string; email: string | null; push: boolean; correo: string }>;
      const yaElegidos = new Set(lista.map((item) => item.user_id));
      const envios: Promise<unknown>[] = [];
      for (const item of lista) {
        if (item.push) pushIds.add(item.user_id);
        if (item.correo === 'daily') {
          envios.push(Promise.resolve(supabase.rpc('encolar_aviso_diario', {
            p_user_id: item.user_id,
            p_request_id: created.id,
            p_sede_id: sedeId,
          })));
        }
        if (item.correo === 'instant' && item.email) {
          envios.push(apiSendEmail({
            to: item.email,
            subject: `Nueva solicitud #${requestNumber}`,
            body: `<p><strong>${escapeHtml(requesterName)}</strong> ha creado la solicitud #${escapeHtml(requestNumber)}.</p>`,
          }));
        }
      }
      const resultados = await Promise.allSettled(envios);
      for (const r of resultados) {
        if (r.status === 'rejected') console.error('No se pudo enviar un aviso de nueva solicitud:', r.reason);
      }
      const legacy = await getNotificationRecipients('notify_on_new_request', ['Admin']);
      for (const admin of legacy) {
        if (!yaElegidos.has(admin.id)) pushIds.add(admin.id);
      }
    } else {
      const legacy = await getNotificationRecipients('notify_on_new_request', ['Admin']);
      for (const admin of legacy) pushIds.add(admin.id);
    }

    if (pushIds.size > 0) {
        await supabase.functions.invoke('send-notification', {
            method: 'POST',
            body: JSON.stringify({
                user_ids: [...pushIds],
                title: `🔔 Nueva solicitud #${requestNumber}`,
                body: `${requesterName} ha creado una solicitud.`,
                link: `/requests/${created.id}`,
            }),
        });
    }
  } catch (e) {
    console.error("Failed to send notification for new request:", e);
  }

};

export const apiAddRequest = async (data: AddRequestData): Promise<SupabaseRequest> => {
  const { vendorId, requesterId, accountManagerId, shippingAddressId, billingAddressId, notes, projectCodes, items } = data;

  const itemsJsonb = items.map(item => ({
    productName: item.productName,
    catalogNumber: item.catalogNumber,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    format: item.format,
    link: item.link,
    notes: item.notes,
    brand: item.brand,
  }));

  const accountManagerIdUuid = (accountManagerId && accountManagerId.trim() !== '') ? accountManagerId : null;

  const { data: newRequest, error } = await supabase.rpc('create_request_with_items', {
    vendor_id_in: vendorId,
    account_manager_id_in: accountManagerIdUuid,
    shipping_address_id_in: shippingAddressId,
    billing_address_id_in: billingAddressId,
    notes_in: notes,
    project_codes_in: projectCodes,
    items_in: itemsJsonb,
  });

  if (error) {
    throw new Error(error.message);
  }

  let created = newRequest as SupabaseRequest;

  // Rellenar sede_id / lab_id desde la dirección de envío si el RPC no lo hizo
  // (el trigger requests_fill_lab_sede también cubre INSERT/UPDATE).
  if (created?.id && (!created.sede_id || !created.lab_id) && shippingAddressId) {
    const { data: addr } = await supabase
      .from("shipping_addresses")
      .select("sede_id")
      .eq("id", shippingAddressId)
      .maybeSingle();
    const sedeId = (addr as { sede_id?: string | null } | null)?.sede_id ?? null;
    let labId: string | null = null;
    if (sedeId) {
      const { data: sede } = await supabase
        .from("sedes")
        .select("lab_id")
        .eq("id", sedeId)
        .maybeSingle();
      labId = (sede as { lab_id?: string } | null)?.lab_id ?? null;
    }
    const patch: Record<string, string> = {};
    if (!created.sede_id && sedeId) patch.sede_id = sedeId;
    if (!created.lab_id && labId) patch.lab_id = labId;
    if (Object.keys(patch).length) {
      const { data: withScope } = await supabase
        .from("requests")
        .update(patch)
        .eq("id", created.id)
        .select(`*, items:request_items (*)`)
        .maybeSingle();
      if (withScope) created = withScope as SupabaseRequest;
    }
  }

  // Los avisos salen en segundo plano: la solicitud ya está creada y no
  // hace falta que quien la crea espere a cada correo.
  void avisarNuevaSolicitud(created, requesterId);

  return created;
};

const getUserStatusPreferences = async (userId: string): Promise<RequestStatus[]> => {
    const { data, error } = await supabase
        .from('user_notification_preferences')
        .select('notified_statuses')
        .eq('user_id', userId)
        .single();

    if (error && error.code !== 'PGRST116') {
        return [];
    }
    // Sin fila de preferencias (casi todos los perfiles) la pantalla enseña todos
    // los estados marcados. Aquí antes se leía como «ninguno» y no llegaba ningún
    // aviso hasta que la persona guardaba sus preferencias a mano.
    return data?.notified_statuses ?? availableStatusNotifications;
};

/** Avisa del cambio de estado a quien lo tenga activado en sus preferencias. */
const notifyStatusChange = async (
  id: string,
  status: RequestStatus,
  requesterId: string,
  accountManagerId: string | null,
  requestNumber: string
): Promise<void> => {
  try {
    const ids = [requesterId, accountManagerId].filter((x): x is string => Boolean(x));
    const { data: perfiles } = await supabase
      .from('profiles')
      .select('id, notify_on_status_change')
      .in('id', ids);
    const allProfiles = (perfiles ?? []) as Array<{ id: string; notify_on_status_change: boolean | null }>;
    let targetUserIds: string[] = [];
    let title: string;
    let body: string;
    const link = `/requests/${id}`;

    const requesterProfile = allProfiles.find(p => p.id === requesterId);
    if (requesterProfile?.notify_on_status_change) {
        const preferredStatuses = await getUserStatusPreferences(requesterId);
        if (preferredStatuses.includes(status)) {
            targetUserIds.push(requesterId);
        }
    }
    
    if (accountManagerId) {
        const managerProfile = allProfiles.find(p => p.id === accountManagerId);
        if (managerProfile?.notify_on_status_change) {
            const preferredStatuses = await getUserStatusPreferences(accountManagerId);
            if (preferredStatuses.includes(status)) {
                targetUserIds.push(accountManagerId);
            }
        }
    }
    
    switch (status) {
      case 'Quote Requested':
          title = `📨 Presupuesto pedido para #${requestNumber}`;
          body = `Se ha pedido presupuesto al proveedor.`;
          break;
      case 'PO Requested':
          title = `📝 Falta el PO de #${requestNumber}`;
          body = `El presupuesto ya está. Ahora hace falta la orden de compra.`;
          break;
      case 'Ordered':
          title = `📦 Solicitud #${requestNumber} pedida`;
          body = `Ya se ha hecho el pedido. Falta que llegue.`;
          break;
      case 'Received':
          title = `🎉 Solicitud #${requestNumber} recibida`;
          body = `Los artículos de tu solicitud han sido recibidos y añadidos al inventario.`;
          break;
      case 'Denied':
          title = `❌ Solicitud #${requestNumber} denegada`;
          body = `Tu solicitud ha sido denegada. Revisa los detalles para más información.`;
          break;
      case 'Cancelled':
          title = `🚫 Solicitud #${requestNumber} cancelada`;
          body = `Tu solicitud ha sido cancelada.`;
          break;
      default:
          title = `Cambio de estado en la solicitud #${requestNumber}`;
          body = `El estado ha cambiado a ${status}.`;
          break;
    }
    
    if (targetUserIds.length > 0) {
        const uniqueTargetIds = Array.from(new Set(targetUserIds));
        await supabase.functions.invoke('send-notification', {
            method: 'POST',
            body: JSON.stringify({
                user_ids: uniqueTargetIds,
                title: title,
                body: body,
                link: link,
            }),
        });
    }
  } catch (e) {
    console.error("Failed to send notification for status change:", e);
  }
};

export const apiUpdateRequestStatus = async (
  id: string,
  status: RequestStatus,
  quoteUrl: string | null = null,
  poNumber: string | null = null
): Promise<SupabaseRequest> => {
  
  const { data: oldRequest, error: fetchError } = await supabase
    .from('requests')
    .select('status, requester_id, account_manager_id, request_number')
    .eq('id', id)
    .single();

  if (fetchError) throw new Error(fetchError.message);
  
  const oldStatus = oldRequest.status;
  const requesterId = oldRequest.requester_id;
  const accountManagerId = oldRequest.account_manager_id;
  const requestNumber = oldRequest.request_number || id.substring(0, 8);

  const updateData: Partial<SupabaseRequest> = { status };
  if (quoteUrl !== null) updateData.quote_url = quoteUrl;
  if (poNumber !== null) updateData.po_number = poNumber;

  const { data: updatedRequest, error } = await supabase
    .from('requests')
    .update(updateData)
    .eq('id', id)
    .select(`
      *,
      items:request_items (*)
    `)
    .single();

  if (error) throw new Error(error.message);

  if (oldStatus !== status) {
    void notifyStatusChange(id, status, requesterId, accountManagerId, requestNumber);
  }

  return updatedRequest as SupabaseRequest;
};

interface UpdateFullRequestData {
  vendorId: string;
  shippingAddressId: string;
  billingAddressId: string;
  accountManagerId: string | null;
  notes?: string | null;
  projectCodes?: string[] | null;
}

export const apiUpdateFullRequest = async (id: string, data: UpdateFullRequestData): Promise<SupabaseRequest> => {
  const updateData: Partial<SupabaseRequest> = {
    vendor_id: data.vendorId,
    shipping_address_id: data.shippingAddressId,
    billing_address_id: data.billingAddressId,
    account_manager_id: data.accountManagerId,
    notes: data.notes,
    project_codes: data.projectCodes ?? [],
  };

  const { data: updatedRequest, error } = await supabase
    .from('requests')
    .update(updateData)
    .eq('id', id)
    .select(`
      *,
      items:request_items (*)
    `)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!updatedRequest) {
    throw new Error("No se pudo guardar. Comprueba que puedes editar esta solicitud.");
  }
  return updatedRequest as SupabaseRequest;
};

export const apiUpdateRequestMetadata = async (
  id: string,
  data: {
    accountManagerId?: string | null;
    notes?: string | null;
    projectCodes?: string[] | null;
  }
): Promise<SupabaseRequest> => {
  const updateData: Partial<SupabaseRequest> = {};
  if (data.accountManagerId !== undefined) updateData.account_manager_id = data.accountManagerId;
  if (data.notes !== undefined) updateData.notes = data.notes;
  if (data.projectCodes !== undefined) updateData.project_codes = data.projectCodes;

  const { data: updatedRequest, error } = await supabase
    .from('requests')
    .update(updateData)
    .eq('id', id)
    .select(`
      *,
      items:request_items (*)
    `)
    .single();

  if (error) throw new Error(error.message);
  return updatedRequest as SupabaseRequest;
};

export const apiUpdateRequestFile = async (
  id: string,
  fileType: "quote" | "po" | "slip",
  file: File | null, 
  poNumber: string | null = null
): Promise<{ filePath: string | null; poNumber: string | null }> => {
  const { filePath, poNumber: returnedPoNumber } = await uploadRequestFile({
    requestId: id,
    fileType,
    file,
    poNumber,
  });

  const updateData: Partial<SupabaseRequest> = {};
  if (filePath) {
    if (fileType === 'quote') {
      updateData.quote_url = filePath;
    } else if (fileType === 'po') {
      updateData.po_url = filePath;
    } else if (fileType === 'slip') {
      updateData.slip_url = filePath;
    }
  }

  if (fileType === 'po' && returnedPoNumber) {
    updateData.po_number = returnedPoNumber;
  }
  
  if (Object.keys(updateData).length === 0) {
      return { filePath: filePath, poNumber: returnedPoNumber };
  }

  const { data: before } = await supabase
    .from('requests')
    .select('status')
    .eq('id', id)
    .maybeSingle();

  const { data: after, error: dbUpdateError } = await supabase
    .from('requests')
    .update(updateData)
    .eq('id', id)
    .select('status, requester_id, account_manager_id, request_number')
    .single();

  if (dbUpdateError) {
    throw new Error(`File uploaded, but failed to update database: ${dbUpdateError.message}`);
  }

  // Adjuntar presupuesto o PO hace avanzar el estado en la base
  // (trigger requests_avanza_con_documentos): se avisa igual que si lo cambiara la app.
  if (before && after.status !== before.status) {
    void notifyStatusChange(
      id,
      after.status as RequestStatus,
      after.requester_id,
      after.account_manager_id,
      after.request_number || id.substring(0, 8)
    );
  }

  return { filePath: filePath, poNumber: returnedPoNumber };
};

export const apiDeleteRequest = async (id: string): Promise<void> => {
  const { error } = await supabase.from('requests').delete().eq('id', id);
  if (error) throw new Error(error.message);
};

export const apiRevertRequestReception = async (requestId: string): Promise<void> => {
  const { error } = await supabase.rpc('revert_request_reception', { request_id_in: requestId });
  if (error) {
    throw new Error(error.message);
  }
};

export const apiGetInventory = async (): Promise<InventoryItem[]> => {
  const { data, error } = await supabase.from('inventory').select('*');
  if (error) throw new Error(error.message);
  return data;
};

export const apiAddInventoryItem = async (data: InventoryItemFormData): Promise<InventoryItem> => {
  const { data: newItem, error } = await supabase.rpc('add_or_update_inventory_item', {
    product_name_in: data.product_name,
    catalog_number_in: data.catalog_number,
    brand_in: data.brand || null,
    quantity_in: data.quantity,
    unit_price_in: data.unit_price || null,
    format_in: data.format || null,
    sede_id_in: data.sede_id || null,
  }).single();
  if (error) throw new Error(error.message);

  const extras: Partial<InventoryItem> = {};
  if (data.location) extras.location = data.location;
  if (data.sede_id !== undefined) extras.sede_id = data.sede_id || null;

  if (Object.keys(extras).length > 0) {
    const { data: updated, error: extrasError } = await supabase
      .from('inventory')
      .update(extras)
      .eq('id', (newItem as InventoryItem).id)
      .select()
      .single();
    if (!extrasError && updated) return updated as InventoryItem;
  }

  return newItem as InventoryItem;
};

export const apiUpdateInventoryItem = async (id: string, data: Partial<InventoryItemFormData>): Promise<InventoryItem> => {
  const { data: updatedItem, error } = await supabase.from('inventory').update(data).eq('id', id).select().single();
  if (error) throw new Error(error.message);
  return updatedItem as InventoryItem;
};

export const apiDeleteInventoryItem = async (id: string): Promise<void> => {
  const { error } = await supabase.from('inventory').delete().eq('id', id);
  if (error) throw new Error(error.message);
};

export const apiGetExpenditures = async (): Promise<Expenditure[]> => {
  const { data, error } = await supabase.from('expenditures').select('*').order('date_incurred', { ascending: false });
  if (error) throw new Error(error.message);
  return data;
};

export const apiAddExpenditure = async (data: Omit<Expenditure, "id" | "created_at">): Promise<Expenditure> => {
  const { data: newExpenditure, error } = await supabase.from('expenditures').insert(data).select().single();
  if (error) throw new Error(error.message);
  return newExpenditure as Expenditure;
};

export const apiUpdateExpenditure = async (id: string, data: Partial<Omit<Expenditure, "id" | "created_at">>): Promise<Expenditure> => {
  const { data: updatedExpenditure, error } = await supabase.from('expenditures').update(data).eq('id', id).select().single();
  if (error) throw new Error(error.message);
  return updatedExpenditure as Expenditure;
};

export const apiDeleteExpenditure = async (id: string): Promise<void> => {
  const { error } = await supabase.from('expenditures').delete().eq('id', id);
  if (error) throw new Error(error.message);
};

interface EmailData {
  to: string;
  subject: string;
  body: string;
  fromName?: string;
  /** Remitente (De). Misma cuenta SMTP; p. ej. niceto@go.ugr.es en Farmacia. */
  from?: string;
  attachments?: { name: string; url: string }[]; 
}

export const apiSendEmail = async (email: EmailData): Promise<void> => {
  const { data, error } = await supabase.functions.invoke('send-email', {
    body: JSON.stringify(email),
    method: 'POST',
  });

  if (error) {
    throw new Error(await mensajeDeErrorDeFuncion(error, data, 'No se pudo enviar el correo.'));
  }

  // La Edge Function puede devolver { error } con HTTP 200 en algunos casos.
  if (data && typeof data === 'object' && 'error' in data && (data as any).error) {
    throw new Error(String((data as any).error));
  }
  
  return data;
};

export interface SmtpAccountPublic {
  id: string;
  email: string;
  smtp_host: string | null;
  smtp_user: string;
  label: string | null;
  updated_at: string;
  updated_by: string | null;
  has_password: boolean;
}

export interface UpsertSmtpAccountInput {
  email: string;
  smtp_user: string;
  smtp_host?: string | null;
  /** Vacío/omitido = conservar la contraseña existente. */
  smtp_password?: string;
  label?: string | null;
}

const COLUMNAS_SMTP = "id, email, smtp_host, smtp_user, label, updated_at, updated_by";

const filaSmtp = (row: Record<string, unknown>, hasPassword = false): SmtpAccountPublic => ({
  id: String(row.id),
  email: String(row.email),
  smtp_host: (row.smtp_host as string | null) ?? null,
  smtp_user: String(row.smtp_user),
  label: (row.label as string | null) ?? null,
  updated_at: String(row.updated_at),
  updated_by: (row.updated_by as string | null) ?? null,
  has_password: typeof row.has_password === "boolean" ? row.has_password : hasPassword,
});

const faltaColumnaHasPassword = (message: string) => /has_password/i.test(message);

const explicarErrorSmtp = (message: string) => {
  if (/row-level security|42501|PGRST116/i.test(message)) {
    return "No se ha podido guardar ese correo. Cada persona puede guardar el suyo; un administrador puede guardar cualquier buzón.";
  }
  return message;
};

export const apiGetSmtpAccounts = async (): Promise<SmtpAccountPublic[]> => {
  const conIndicador = await supabase
    .from("smtp_accounts")
    .select(`${COLUMNAS_SMTP}, has_password`)
    .order("email", { ascending: true });

  if (!conIndicador.error) {
    return (conIndicador.data ?? []).map((row) => filaSmtp(row as Record<string, unknown>));
  }

  // La migración que añade has_password puede no estar aplicada todavía.
  if (!faltaColumnaHasPassword(conIndicador.error.message)) {
    throw new Error(explicarErrorSmtp(conIndicador.error.message));
  }

  const plano = await supabase
    .from("smtp_accounts")
    .select(COLUMNAS_SMTP)
    .order("email", { ascending: true });
  if (plano.error) throw new Error(explicarErrorSmtp(plano.error.message));
  return (plano.data ?? []).map((row) => filaSmtp(row as Record<string, unknown>));
};

/** Google muestra las App Passwords con espacios; SMTP las quiere sin ellos. */
const normalizeSmtpPassword = (password: string) => password.replace(/\s+/g, "").trim();

export const apiUpsertSmtpAccount = async (
  input: UpsertSmtpAccountInput
): Promise<SmtpAccountPublic> => {
  // No loguear input: puede contener smtp_password.
  const email = input.email.trim().toLowerCase();
  const smtpUser = resolveSmtpUser(email, input.smtp_user);
  if (!email || !email.includes("@")) throw new Error("Email inválido");
  if (!smtpUser) throw new Error("El usuario SMTP es obligatorio");

  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id ?? null;

  const { data: existing, error: existingError } = await supabase
    .from("smtp_accounts")
    .select("id")
    .eq("email", email)
    .maybeSingle();
  if (existingError) throw new Error(explicarErrorSmtp(existingError.message));

  const password = normalizeSmtpPassword(input.smtp_password ?? "");
  if (!existing && !password) {
    throw new Error("Al crear la cuenta debes indicar la contraseña SMTP.");
  }

  let smtpHost = input.smtp_host?.trim() || null;
  if (!smtpHost && esHostGmailSmtp(email)) {
    smtpHost = "smtp.gmail.com";
  }

  const payload: Record<string, unknown> = {
    email,
    smtp_user: smtpUser,
    smtp_host: smtpHost,
    label: input.label?.trim() || null,
    updated_at: new Date().toISOString(),
    updated_by: userId,
  };
  if (password) payload.smtp_password = password;

  const escribir = (columnas: string) => {
    const consulta = existing
      ? supabase.from("smtp_accounts").update(payload).eq("id", existing.id)
      : supabase.from("smtp_accounts").insert(payload);
    return consulta.select(columnas).single();
  };

  const conIndicador = await escribir(`${COLUMNAS_SMTP}, has_password`);
  if (!conIndicador.error) {
    if (!conIndicador.data) throw new Error("No se pudo guardar la cuenta SMTP.");
    return filaSmtp(conIndicador.data as unknown as Record<string, unknown>, Boolean(password));
  }

  if (!faltaColumnaHasPassword(conIndicador.error.message)) {
    throw new Error(explicarErrorSmtp(conIndicador.error.message));
  }

  const plano = await escribir(COLUMNAS_SMTP);
  if (plano.error) throw new Error(explicarErrorSmtp(plano.error.message));
  if (!plano.data) throw new Error("No se pudo guardar la cuenta SMTP.");
  return filaSmtp(plano.data as unknown as Record<string, unknown>, Boolean(password) || Boolean(existing));
};

export const apiGetEmailTemplates = async (): Promise<EmailTemplate[]> => {
  const { data, error } = await supabase.from('email_templates').select('*');
  if (error) throw new Error(error.message);
  return data;
};

export const apiAddEmailTemplate = async (data: Omit<EmailTemplate, "id" | "created_at">): Promise<EmailTemplate> => {
  const { data: newTemplate, error } = await supabase.from('email_templates').insert(data).select().single();
  if (error) throw new Error(error.message);
  return newTemplate as EmailTemplate;
};

export const apiUpdateEmailTemplate = async (id: string, data: Partial<Omit<EmailTemplate, "id" | "created_at">>): Promise<EmailTemplate> => {
  const { data: updatedTemplate, error } = await supabase.from('email_templates').update(data).eq('id', id).select().single();
  if (error) throw new Error(error.message);
  return updatedTemplate as EmailTemplate;
};

export const apiDeleteEmailTemplate = async (id: string): Promise<void> => {
  const { error } = await supabase.from('email_templates').delete().eq('id', id);
  if (error) throw new Error(error.message);
};