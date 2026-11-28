import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { esAdminDeLab } from '../_shared/lab-auth.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const ROLES_DE_LAB = ['member', 'lab_order_manager', 'admin_lab'];
const ROLES_GLOBALES = ['Requester', 'Order Manager', 'Admin'];

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      {
        global: {
          headers: { Authorization: req.headers.get('Authorization')! },
        },
      }
    );

    const { data: { user }, error: authError } = await authClient.auth.getUser();
    if (authError || !user) {
      return json({ error: 'Unauthorized' }, 401);
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    const { email, first_name, last_name, role, redirectTo, labId, labRole } = await req.json();

    if (!email) {
      return json({ error: 'Email is required' }, 400);
    }
    if (!labId || typeof labId !== 'string') {
      return json({ error: 'labId is required' }, 400);
    }

    // Quien invita debe ser administrador de ESE laboratorio. Ser Admin global
    // ya no basta: la invitación mete a la persona en un lab concreto.
    // Excepción: el propietario de la plataforma puede dar de alta al primer
    // administrador de un lab nuevo. Eso no le da acceso a sus datos.
    const { data: perfilLlamante } = await supabaseAdmin
      .from('profiles')
      .select('role, is_owner')
      .eq('id', user.id)
      .single();
    const esPropietario = Boolean(perfilLlamante?.is_owner);
    if (!esPropietario && !(await esAdminDeLab(supabaseAdmin, user.id, labId))) {
      return json({ error: 'Forbidden' }, 403);
    }

    const rolEnLab = ROLES_DE_LAB.includes(labRole) ? labRole : 'member';

    // El rol global solo lo puede dar como "Admin" quien ya lo es.
    const puedeDarAdmin = perfilLlamante?.role === 'Admin';
    const rolGlobal =
      typeof role === 'string' && ROLES_GLOBALES.includes(role) && (role !== 'Admin' || puedeDarAdmin)
        ? role
        : undefined;

    const correo = String(email).trim().toLowerCase();

    // ¿Ya tiene cuenta (p. ej. un gestor que pasa a otro laboratorio)? Entonces
    // no se invita de nuevo: solo se le añade a este lab.
    const { data: existente } = await supabaseAdmin
      .from('profiles')
      .select('id')
      .ilike('email', correo)
      .maybeSingle();

    let usuarioId: string | undefined = existente?.id;
    let respuesta: unknown;

    if (existente) {
      respuesta = { user: { id: existente.id, email: correo }, existing: true };
    } else {
      // Invitamos al usuario con la URL de redirección específica para HashRouter
      const { data: invitedUser, error: inviteError } = await supabaseAdmin.auth.admin.inviteUserByEmail(correo, {
        data: { first_name, last_name },
        redirectTo: redirectTo, // CRÍTICO: Usar la URL que pasamos desde el cliente
      });

      if (inviteError) {
        return json({ error: inviteError.message }, 400);
      }
      usuarioId = invitedUser.user?.id;
      respuesta = invitedUser;

      if (usuarioId && rolGlobal) {
        await supabaseAdmin.from('profiles').update({ role: rolGlobal }).eq('id', usuarioId);
      }
    }

    if (usuarioId) {
      const { error: errorMiembro } = await supabaseAdmin
        .from('lab_members')
        .upsert({ lab_id: labId, user_id: usuarioId, role: rolEnLab }, { onConflict: 'lab_id,user_id' });
      if (errorMiembro) {
        return json({ error: `No se pudo añadir al laboratorio: ${errorMiembro.message}` }, 400);
      }
    }

    return json(respuesta);
  } catch (error: any) {
    return json({ error: error.message }, 500);
  }
});
