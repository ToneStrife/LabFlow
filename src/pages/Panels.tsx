import { Link, useNavigate } from "react-router-dom";
import { CopyPlus, Eye, GitBranch, Loader2, Pencil, PlusCircle, Trash2 } from "lucide-react";
import ErrorState from "@/components/ErrorState";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCan } from "@/hooks/use-permissions";
import { useDeletePanel, usePanels } from "@/hooks/use-panels";
import { pageContainerClass, pageDescriptionClass, pageHeaderClass, pageTitleClass } from "@/lib/layout";
import { cn } from "@/lib/utils";

const fecha = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("es-ES");

const Panels = () => {
  const { can } = useCan();
  const canManage = can("panels.manage");
  const navigate = useNavigate();
  const { data, isLoading, error } = usePanels();
  const del = useDeletePanel();
  const nameById = new Map((data ?? []).map((p) => [p.id, [p.name, p.version].filter(Boolean).join(" ")]));

  if (isLoading) {
    return (
      <div className="flex items-center justify-center p-6">
        <Loader2 className="mr-2 h-8 w-8 animate-spin" /> Cargando paneles…
      </div>
    );
  }
  if (error) return <ErrorState que="los paneles" error={error} />;

  return (
    <div className={pageContainerClass}>
      <div className={cn(pageHeaderClass, "items-center")}>
        <div>
          <h1 className={pageTitleClass}>Paneles de citometría</h1>
          <p className={pageDescriptionClass}>
            Diseña paneles con los anticuerpos del inventario: detectores, mixes, volúmenes y avisos.
          </p>
        </div>
        {canManage && (
          <Button onClick={() => navigate("/panels/new")}>
            <PlusCircle className="mr-2 h-4 w-4" /> Nuevo panel
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-md border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Panel</TableHead>
              <TableHead>Versión</TableHead>
              <TableHead>Propietario</TableHead>
              <TableHead>Fecha</TableHead>
              <TableHead>Muestras</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {(data ?? []).length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                  Aún no hay paneles.
                </TableCell>
              </TableRow>
            )}
            {(data ?? []).map((p) => (
              <TableRow key={p.id} className="cursor-pointer" onClick={() => navigate(`/panels/${p.id}`)}>
                <TableCell className="font-medium">
                  <Link
                    to={`/panels/${p.id}`}
                    className="text-primary underline-offset-4 hover:underline"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {p.name}
                  </Link>
                  {p.parent_panel_id && nameById.get(p.parent_panel_id) && (
                    <div className="text-xs font-normal text-muted-foreground">a partir de {nameById.get(p.parent_panel_id)}</div>
                  )}
                </TableCell>
                <TableCell>{p.version ?? "—"}</TableCell>
                <TableCell>{p.owner_name ?? "—"}</TableCell>
                <TableCell>{fecha(p.panel_date)}</TableCell>
                <TableCell>{p.n_samples}</TableCell>
                <TableCell className="whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                  <Button variant="outline" size="sm" asChild className="mr-1">
                    <Link to={`/panels/${p.id}`} aria-label={`${canManage ? "Editar" : "Ver"} ${p.name}`}>
                      {canManage ? <Pencil className="mr-1 h-4 w-4" /> : <Eye className="mr-1 h-4 w-4" />}
                      {canManage ? "Editar" : "Ver"}
                    </Link>
                  </Button>
                  {canManage && (
                    <>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Nueva versión"
                        aria-label={`Nueva versión de ${p.name}`}
                        onClick={() => navigate(`/panels/new?from=${p.id}&as=version`)}
                      >
                        <GitBranch className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Duplicar"
                        aria-label={`Duplicar ${p.name}`}
                        onClick={() => navigate(`/panels/new?from=${p.id}`)}
                      >
                        <CopyPlus className="h-4 w-4" />
                      </Button>
                    </>
                  )}
                  {canManage && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Eliminar ${p.name}`}
                      onClick={() => {
                        if (window.confirm(`¿Eliminar el panel «${p.name}»? No se puede deshacer.`)) del.mutate(p.id);
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
};

export default Panels;
