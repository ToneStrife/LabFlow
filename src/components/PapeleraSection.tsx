import React from "react";
import { Loader2, RotateCcw, Trash2, AlertTriangle } from "lucide-react";
import ErrorState from "@/components/ErrorState";
import ConfirmDialog from "@/components/ConfirmDialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatFechaHora } from "@/lib/format";
import { useCan } from "@/hooks/use-permissions";
import { etiquetaTabla } from "@/lib/papelera-etiquetas";
import { usePapelera, useRestaurarLote, useTablasPapelera, type LotePapelera } from "@/hooks/use-papelera";

const TODAS = "todas";

/** Lo que se borró junto al elemento principal (artículos, albaranes, facturas...). */
const detalleLote = (lote: LotePapelera) => {
  const otras = Object.entries(lote.tablas ?? {}).filter(([tabla]) => tabla !== lote.tabla);
  if (otras.length === 0) return null;
  return otras.map(([tabla, n]) => `${n} × ${etiquetaTabla(tabla).toLowerCase()}`).join(", ");
};

const PapeleraSection: React.FC = () => {
  const { can } = useCan();
  const puedeRestaurar = can("papelera.restore");

  const [tabla, setTabla] = React.useState<string>(TODAS);
  const [desde, setDesde] = React.useState("");
  const [hasta, setHasta] = React.useState("");
  const [verRestaurados, setVerRestaurados] = React.useState(false);

  const { data: lotes, isLoading, error } = usePapelera({
    tabla: tabla === TODAS ? undefined : tabla,
    desde: desde || undefined,
    hasta: hasta || undefined,
    incluirRestaurados: verRestaurados,
  });
  const { data: tablas = [] } = useTablasPapelera();
  const restaurar = useRestaurarLote();

  const [elegido, setElegido] = React.useState<LotePapelera | null>(null);
  const [conflicto, setConflicto] = React.useState<string | null>(null);

  const cerrar = () => {
    if (restaurar.isPending) return;
    setElegido(null);
    setConflicto(null);
  };

  const confirmar = async () => {
    if (!elegido) return;
    setConflicto(null);
    try {
      await restaurar.mutateAsync(elegido);
      setElegido(null);
    } catch (e) {
      setConflicto(e instanceof Error ? e.message : "No se pudo restaurar.");
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl flex items-center gap-2">
          <Trash2 className="h-5 w-5" /> Papelera
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Todo lo que se borra en LabFlow se guarda aquí, agrupado por borrado: un pedido
          vuelve con sus artículos, albaranes y facturas. Restaurar es todo o nada.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
          <div className="space-y-1.5">
            <Label>Tabla</Label>
            <Select value={tabla} onValueChange={setTabla}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value={TODAS}>Todas</SelectItem>
                {tablas.map((t) => (
                  <SelectItem key={t} value={t}>{etiquetaTabla(t)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="papelera-desde">Borrado desde</Label>
            <Input id="papelera-desde" type="date" value={desde} max={hasta || undefined} onChange={(e) => setDesde(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="papelera-hasta">Borrado hasta</Label>
            <Input id="papelera-hasta" type="date" value={hasta} min={desde || undefined} onChange={(e) => setHasta(e.target.value)} />
          </div>
          <div className="flex items-center gap-2 pb-2">
            <Switch id="papelera-restaurados" checked={verRestaurados} onCheckedChange={setVerRestaurados} />
            <Label htmlFor="papelera-restaurados">Incluir ya restaurados</Label>
          </div>
        </div>

        {isLoading ? (
          <div className="flex justify-center items-center h-32 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin mr-2" /> Cargando papelera...
          </div>
        ) : error ? (
          <ErrorState que="la papelera" error={error} />
        ) : (
          <div className="rounded-md border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[160px]">Borrado</TableHead>
                  <TableHead>Elemento</TableHead>
                  <TableHead>Incluye</TableHead>
                  <TableHead>Borrado por</TableHead>
                  <TableHead className="text-right w-[140px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {(lotes ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                      La papelera está vacía.
                    </TableCell>
                  </TableRow>
                ) : (
                  (lotes ?? []).map((lote) => (
                    <TableRow key={lote.lote}>
                      <TableCell className="whitespace-nowrap text-sm">{formatFechaHora(lote.borrado_en)}</TableCell>
                      <TableCell>
                        <div className="font-medium">{lote.resumen ?? "Sin nombre"}</div>
                        <Badge variant="secondary" className="mt-1">{etiquetaTabla(lote.tabla)}</Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {detalleLote(lote) ?? "—"}
                      </TableCell>
                      <TableCell className="text-sm">
                        {lote.borrado_por_nombre ?? <span className="text-muted-foreground">Sistema o servicio</span>}
                      </TableCell>
                      <TableCell className="text-right">
                        {lote.restaurado_en ? (
                          <Badge variant="outline">Restaurado {formatFechaHora(lote.restaurado_en)}</Badge>
                        ) : !lote.restaurable ? (
                          <span className="text-xs text-destructive" title={lote.motivo ?? undefined}>No restaurable</span>
                        ) : puedeRestaurar ? (
                          <Button size="sm" variant="outline" onClick={() => { setConflicto(null); setElegido(lote); }}>
                            <RotateCcw className="h-4 w-4 mr-1" /> Restaurar
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>

      <ConfirmDialog
        open={!!elegido}
        onOpenChange={(abierto) => !abierto && cerrar()}
        title="Restaurar de la papelera"
        destructive={false}
        confirmLabel="Restaurar"
        isPending={restaurar.isPending}
        onConfirm={confirmar}
        description={
          elegido && (
            <span className="block space-y-2">
              <span className="block">
                Se volverá a crear «{elegido.resumen ?? etiquetaTabla(elegido.tabla)}»
                {elegido.filas > 1 ? ` junto con lo que se borró con él (${elegido.filas} registros en total)` : ""}.
                Si algo choca con datos actuales, no se restaura nada.
              </span>
              {conflicto && (
                <span className="flex gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-destructive">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>{conflicto}</span>
                </span>
              )}
            </span>
          )
        }
      />
    </Card>
  );
};

export default PapeleraSection;
