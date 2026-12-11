import * as React from "react";
import { PackagePlus, PlusCircle, Radar, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { abLabel } from "@/lib/antibodies";
import type { Arrival } from "@/lib/antibody-arrivals";

const VISIBLE_BY_DEFAULT = 4;

const fecha = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("es-ES");

type Props = {
  arrivals: Arrival[];
  canManage: boolean;
  /** id de la línea cuyos viales se están creando */
  busyId: string | null;
  ignoredCount: number;
  onAddProduct: (arrival: Arrival) => void;
  onRegisterVials: (arrival: Arrival) => void;
  onIgnore: (arrival: Arrival) => void;
  onRestoreIgnored: () => void;
};

/** Aviso de anticuerpos recibidos en un pedido que aún no están en el inventario. */
const ArrivalSuggestions = ({
  arrivals,
  canManage,
  busyId,
  ignoredCount,
  onAddProduct,
  onRegisterVials,
  onIgnore,
  onRestoreIgnored,
}: Props) => {
  const [showAll, setShowAll] = React.useState(false);
  if (arrivals.length === 0 && ignoredCount === 0) return null;

  const visible = showAll ? arrivals : arrivals.slice(0, VISIBLE_BY_DEFAULT);
  const hidden = arrivals.length - visible.length;

  return (
    <section aria-labelledby="arrivals-title" className="rounded-lg border border-dashed border-primary/50 bg-primary/5 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Radar className="h-5 w-5 text-primary" aria-hidden />
        <h2 id="arrivals-title" className="text-sm font-semibold">
          {arrivals.length === 0
            ? "No hay anticuerpos recibidos pendientes de registrar"
            : arrivals.length === 1
              ? "Ha llegado 1 anticuerpo que no está registrado"
              : `Han llegado ${arrivals.length} anticuerpos que no están registrados`}
        </h2>
        {ignoredCount > 0 && (
          <Button variant="link" size="sm" className="ml-auto h-auto p-0 text-xs" onClick={onRestoreIgnored}>
            Volver a mostrar {ignoredCount === 1 ? "el descartado" : `los ${ignoredCount} descartados`}
          </Button>
        )}
      </div>
      {arrivals.length > 0 && (
        <p className="mt-1 text-xs text-muted-foreground">
          Detectados en los pedidos recibidos. Añádelos para que cuenten en el stock y en los paneles.
        </p>
      )}

      <ul className="mt-2 grid grid-cols-1 gap-2 lg:grid-cols-2">
        {visible.map((a) => {
          const { line, product, guess } = a;
          const deduced = [guess.marker, guess.fluorochrome].filter(Boolean).join(" · ");
          return (
            <li key={line.id} className="flex min-w-0 flex-col gap-2 rounded-md border bg-card p-2 sm:flex-row sm:items-start">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="min-w-0 break-words text-sm font-medium" title={line.product_name}>
                    {product ? abLabel(product) : line.product_name}
                  </span>
                  <Badge variant={product ? "secondary" : "outline"} className="shrink-0">
                    {product ? "Faltan los viales" : "Nuevo"}
                  </Badge>
                </div>
                <div className="mt-0.5 break-words text-xs text-muted-foreground">
                  {[line.brand?.trim(), line.catalog_number, `${line.quantity} ud.`, `recibido el ${fecha(line.received_at)}`]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
                {!product && deduced && <div className="mt-0.5 text-xs">Parece: {deduced}</div>}
              </div>
              {canManage && (
                <div className="flex shrink-0 items-center gap-1">
                  {product ? (
                    <Button size="sm" disabled={busyId !== null} onClick={() => onRegisterVials(a)}>
                      <PackagePlus className="mr-1 h-4 w-4" />
                      {line.quantity === 1 ? "Registrar vial" : `Registrar ${line.quantity} viales`}
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => onAddProduct(a)}>
                      <PlusCircle className="mr-1 h-4 w-4" /> Añadir
                    </Button>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    title="Descartar: no es un anticuerpo o no hay que registrarlo"
                    aria-label={`Descartar la sugerencia de ${line.product_name}`}
                    onClick={() => onIgnore(a)}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {(hidden > 0 || showAll) && arrivals.length > VISIBLE_BY_DEFAULT && (
        <Button variant="link" size="sm" className="mt-1 h-auto p-0" onClick={() => setShowAll((s) => !s)}>
          {showAll ? "Ver menos" : `Ver ${hidden} más`}
        </Button>
      )}
    </section>
  );
};

export default ArrivalSuggestions;
