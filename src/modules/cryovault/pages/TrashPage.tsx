import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Trash2 } from 'lucide-react';
import { cvdb, cvProfiles } from '@/modules/cryovault/db';
import { useAuth } from '@/modules/cryovault/auth';
import { AppLayout } from '@/modules/cryovault/components/CvLayout';
import { Button } from '@/components/ui/button';
import { restoreFromTrash, type TrashEntity } from '@/modules/cryovault/lib/trash';

/**
 * Papelera de CryoVault: lo que se borró, quién y cuándo, con botón para
 * restaurarlo. Nada se borra de verdad. Lo arrastrado por la baja de otro
 * elemento (racks y zonas de un congelador, muestras de una caja) no se lista
 * aparte: vuelve con su elemento.
 */
interface Fila {
  id: string;
  deleted_at: string | null;
  deleted_by: string | null;
  [campo: string]: unknown;
}

const listaBorrados = async (tabla: 'freezers' | 'racks' | 'boxes' | 'samples' | 'freezer_zones' | 'rack_zones') => {
  const { data, error } = await cvdb.from(tabla).select('*').not('deleted_at', 'is', null)
    .order('deleted_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as Fila[];
};

const nombres = async (tabla: 'freezers' | 'racks' | 'boxes') => {
  const { data, error } = await cvdb.from(tabla).select('id, name');
  if (error) throw error;
  return new Map(((data ?? []) as { id: string; name: string }[]).map((f) => [f.id, f.name]));
};

const cuando = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-ES') : '—');

export function TrashPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const puedeGestionar = user?.role === 'admin' || user?.role === 'researcher';
  const puedeCongeladores = user?.role === 'admin';
  const [mensaje, setMensaje] = useState<{ tipo: 'error' | 'aviso'; texto: string } | null>(null);
  const on = !!user && puedeGestionar;

  const freezers = useQuery({ queryKey: ['trash', 'freezers'], queryFn: () => listaBorrados('freezers'), enabled: on });
  const racks = useQuery({ queryKey: ['trash', 'racks'], queryFn: () => listaBorrados('racks'), enabled: on });
  const boxes = useQuery({ queryKey: ['trash', 'boxes'], queryFn: () => listaBorrados('boxes'), enabled: on });
  const samples = useQuery({ queryKey: ['trash', 'samples'], queryFn: () => listaBorrados('samples'), enabled: on });
  const fZones = useQuery({ queryKey: ['trash', 'freezer_zones'], queryFn: () => listaBorrados('freezer_zones'), enabled: on });
  const rZones = useQuery({ queryKey: ['trash', 'rack_zones'], queryFn: () => listaBorrados('rack_zones'), enabled: on });
  const nFreezers = useQuery({ queryKey: ['trash', 'n-freezers'], queryFn: () => nombres('freezers'), enabled: on });
  const nRacks = useQuery({ queryKey: ['trash', 'n-racks'], queryFn: () => nombres('racks'), enabled: on });
  const nBoxes = useQuery({ queryKey: ['trash', 'n-boxes'], queryFn: () => nombres('boxes'), enabled: on });
  const perfiles = useQuery({
    queryKey: ['trash', 'perfiles'],
    queryFn: async () => {
      const { data } = await cvProfiles();
      return new Map((data ?? []).map((p) => [p.id, p.full_name || p.email || 'Usuario']));
    },
    enabled: on,
  });

  const quien = (f: Fila) => (f.deleted_by ? perfiles.data?.get(f.deleted_by) ?? 'Usuario' : 'Desconocido');
  const nombre = (m: Map<string, string> | undefined, id: unknown) => (typeof id === 'string' ? m?.get(id) ?? '—' : '—');

  // Lo que arrastró la baja de otro elemento (misma marca de tiempo) no se lista aparte.
  const vista = useMemo(() => {
    const fz = new Map((freezers.data ?? []).map((f) => [f.id, f.deleted_at]));
    const bx = new Map((boxes.data ?? []).map((b) => [b.id, b.deleted_at]));
    const rk = new Map((racks.data ?? []).map((r) => [r.id, r.deleted_at]));
    const hijosDeCaja = new Map<string, number>();
    for (const s of samples.data ?? []) {
      const caja = s.box_id as string | null;
      if (caja && bx.get(caja) === s.deleted_at) hijosDeCaja.set(caja, (hijosDeCaja.get(caja) ?? 0) + 1);
    }
    const hijosDeFreezer = new Map<string, number>();
    for (const r of racks.data ?? []) {
      const f = r.freezer_id as string;
      if (fz.get(f) === r.deleted_at) hijosDeFreezer.set(f, (hijosDeFreezer.get(f) ?? 0) + 1);
    }
    return {
      racks: (racks.data ?? []).filter((r) => fz.get(r.freezer_id as string) !== r.deleted_at),
      samples: (samples.data ?? []).filter((s) => !(s.box_id && bx.get(s.box_id as string) === s.deleted_at)),
      fZones: (fZones.data ?? []).filter((z) => fz.get(z.freezer_id as string) !== z.deleted_at),
      rZones: (rZones.data ?? []).filter((z) => rk.get(z.rack_id as string) !== z.deleted_at),
      hijosDeCaja,
      hijosDeFreezer,
    };
  }, [freezers.data, racks.data, boxes.data, samples.data, fZones.data, rZones.data]);

  const restaurar = useMutation({
    mutationFn: ({ entidad, id }: { entidad: TrashEntity; id: string }) => restoreFromTrash(entidad, id),
    onSuccess: (avisos) => {
      setMensaje(avisos.length ? { tipo: 'aviso', texto: avisos.join(' ') } : null);
      queryClient.invalidateQueries();
    },
    onError: (e: Error) => setMensaje({ tipo: 'error', texto: e.message }),
  });

  const secciones: {
    titulo: string; entidad: TrashEntity; filas: Fila[]; permitido: boolean;
    titular: (f: Fila) => string; detalle: (f: Fila) => string;
  }[] = [
    {
      titulo: 'Congeladores', entidad: 'freezer', filas: freezers.data ?? [], permitido: puedeCongeladores,
      titular: (f) => String(f.name),
      detalle: (f) => {
        const n = vista.hijosDeFreezer.get(f.id) ?? 0;
        return n ? `Con ${n} rack(s) y sus zonas` : 'Sin racks';
      },
    },
    {
      titulo: 'Racks', entidad: 'rack', filas: vista.racks, permitido: puedeGestionar,
      titular: (f) => String(f.name), detalle: (f) => `Congelador ${nombre(nFreezers.data, f.freezer_id)}`,
    },
    {
      titulo: 'Cajas', entidad: 'box', filas: boxes.data ?? [], permitido: puedeGestionar,
      titular: (f) => String(f.name),
      detalle: (f) => `Congelador ${nombre(nFreezers.data, f.freezer_id)} · ${vista.hijosDeCaja.get(f.id) ?? 0} muestra(s)`,
    },
    {
      titulo: 'Muestras', entidad: 'sample', filas: vista.samples, permitido: puedeGestionar,
      titular: (f) => String(f.sample_code),
      detalle: (f) => f.box_id ? `Caja ${nombre(nBoxes.data, f.box_id)} · celda ${f.position_label ?? '—'}` : 'Sin ubicar',
    },
    {
      titulo: 'Zonas de congelador', entidad: 'freezer_zone', filas: vista.fZones, permitido: puedeGestionar,
      titular: (f) => `${f.name} (zona ${f.zone_number})`, detalle: (f) => `Congelador ${nombre(nFreezers.data, f.freezer_id)}`,
    },
    {
      titulo: 'Zonas de rack', entidad: 'rack_zone', filas: vista.rZones, permitido: puedeGestionar,
      titular: (f) => `${f.name} (zona ${f.zone_number})`, detalle: (f) => `Rack ${nombre(nRacks.data, f.rack_id)}`,
    },
  ];

  const cargando = [freezers, racks, boxes, samples].some((q) => q.isLoading);
  const total = secciones.reduce((n, s) => n + s.filas.length, 0);

  return (
    <AppLayout>
      <div className="space-y-6">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold"><Trash2 className="h-5 w-5" /> Papelera</h1>
          <p className="text-sm text-muted-foreground">
            Nada se borra de verdad: lo eliminado se queda aquí y se puede restaurar. Los congeladores los restaura
            quien gestiona congeladores; el resto, quien gestiona cajas y muestras.
          </p>
        </div>

        {!puedeGestionar ? (
          <p className="text-sm text-muted-foreground">No tienes permiso para ver la papelera.</p>
        ) : (
          <>
            {mensaje && (
              <p
                role="alert"
                className={mensaje.tipo === 'error'
                  ? 'rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700'
                  : 'rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800'}
              >
                {mensaje.texto}
              </p>
            )}
            {cargando ? (
              <p className="text-sm text-muted-foreground">Cargando…</p>
            ) : total === 0 ? (
              <p className="rounded-lg border bg-muted/30 py-8 text-center text-sm text-muted-foreground">La papelera está vacía.</p>
            ) : (
              secciones.filter((s) => s.filas.length > 0).map((s) => (
                <section key={s.entidad} aria-label={s.titulo}>
                  <h2 className="mb-2 text-sm font-semibold">{s.titulo} <span className="font-normal text-muted-foreground">({s.filas.length})</span></h2>
                  <ul className="space-y-2">
                    {s.filas.map((f) => (
                      <li key={f.id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-3 py-2 text-sm">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{s.titular(f)}</p>
                          <p className="text-xs text-muted-foreground">{s.detalle(f)}</p>
                          <p className="text-xs text-muted-foreground">Borrado por {quien(f)} · {cuando(f.deleted_at)}</p>
                        </div>
                        {s.permitido && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={restaurar.isPending}
                            onClick={() => restaurar.mutate({ entidad: s.entidad, id: f.id })}
                          >
                            <RotateCcw className="mr-1 h-3.5 w-3.5" /> Restaurar
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            )}
            <p className="text-xs text-muted-foreground">
              ¿Buscas el historial completo? Está en <Link className="underline" to="/cryovault/reports">Informes</Link> (pestaña Auditoría).
            </p>
          </>
        )}
      </div>
    </AppLayout>
  );
}

export default TrashPage;
