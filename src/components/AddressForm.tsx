import React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2 } from "lucide-react";
import { Address } from "@/data/types";
import SedeDot from "@/components/SedeDot";
import { TODAS_LAS_SEDES } from "@/lib/sedes";
import { useLabsCatalog } from "@/components/LabsCatalogProvider";

const addressFormSchema = z.object({
  name: z.string().min(1, { message: "El nombre de la dirección es obligatorio." }),
  address_line_1: z.string().min(1, { message: "La Línea de Dirección 1 es obligatoria." }),
  address_line_2: z.string().optional().nullable(),
  // Ciudad y provincia opcionales: en correos basta con la dirección y el CP.
  city: z.string().optional().nullable(),
  state: z.string().optional().nullable(),
  zip_code: z.string().min(1, { message: "El Código Postal es obligatorio." }),
  country: z.string().optional().nullable(),
  cif: z.string().optional().nullable(),
  sede_id: z.string().optional().nullable(),
});

export type AddressFormValues = z.infer<typeof addressFormSchema>;

interface AddressFormProps {
  initialData?: Address;
  onSubmit: (data: AddressFormValues) => void;
  onCancel?: () => void;
  isSubmitting: boolean;
  /** Solo las de envío necesitan sede para el filtro del dashboard */
  showSede?: boolean;
}

const AddressForm: React.FC<AddressFormProps> = ({
  initialData,
  onSubmit,
  onCancel,
  isSubmitting,
  showSede = false,
}) => {
  // Sedes del laboratorio activo. La lista fija de FarBioQ (SEDES) ofrecía
  // CIBM/Farmacia en otros labs y la dirección se guardaba en un lab ajeno.
  const { sedes } = useLabsCatalog();
  const form = useForm<AddressFormValues>({
    resolver: zodResolver(addressFormSchema),
    defaultValues: initialData ? {
      name: initialData.name,
      address_line_1: initialData.address_line_1,
      address_line_2: initialData.address_line_2 || null,
      city: initialData.city,
      state: initialData.state,
      zip_code: initialData.zip_code,
      country: initialData.country,
      cif: initialData.cif || null,
      sede_id: initialData.sede_id || null,
    } : {
      name: "",
      address_line_1: "",
      address_line_2: null,
      city: "",
      state: "",
      zip_code: "",
      country: "España",
      cif: null,
      sede_id: null,
    },
  });

  const handleSubmit = (data: AddressFormValues) => {
    onSubmit({
      ...data,
      city: data.city?.trim() || "",
      state: data.state?.trim() || "",
      country: data.country?.trim() || "España",
      sede_id: showSede
        ? data.sede_id === TODAS_LAS_SEDES || !data.sede_id
          ? null
          : data.sede_id
        : null,
    });
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-4">
        <FormField
          control={form.control}
          name="name"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Nombre de la Dirección (ej. Laboratorio Principal, Almacén)</FormLabel>
              <FormControl><Input {...field} disabled={isSubmitting} /></FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        {showSede && (
        <FormField
          control={form.control}
          name="sede_id"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Sede</FormLabel>
              <Select
                onValueChange={field.onChange}
                value={field.value || TODAS_LAS_SEDES}
                disabled={isSubmitting}
              >
                <FormControl>
                  <SelectTrigger>
                    <SelectValue placeholder="Selecciona sede" />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  <SelectItem value={TODAS_LAS_SEDES}>Sin sede asignada</SelectItem>
                  {sedes.map((sede) => (
                    <SelectItem key={sede.id} value={sede.id}>
                      <span className="flex items-center gap-2">
                        <SedeDot color={sede.color} />
                        {sede.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FormMessage />
            </FormItem>
          )}
        />
        )}
        <FormField
          control={form.control}
          name="cif"
          render={({ field }) => (
            <FormItem>
              <FormLabel>CIF / ID de IVA (Opcional)</FormLabel>
              <FormControl><Input {...field} disabled={isSubmitting} value={field.value || ""} onChange={(e) => field.onChange(e.target.value || null)} /></FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="address_line_1"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Línea de dirección 1</FormLabel>
              <FormControl><Input {...field} disabled={isSubmitting} /></FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="address_line_2"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Línea de Dirección 2 (Opcional)</FormLabel>
              <FormControl><Input {...field} disabled={isSubmitting} value={field.value || ""} onChange={(e) => field.onChange(e.target.value || null)} /></FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="zip_code"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Código postal</FormLabel>
              <FormControl><Input {...field} disabled={isSubmitting} /></FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <details className="rounded-lg border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">
            Ciudad, provincia y país (opcional)
          </summary>
          <div className="mt-3 grid grid-cols-2 gap-4">
            <FormField
              control={form.control}
              name="city"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Ciudad</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      value={field.value ?? ""}
                      disabled={isSubmitting}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="state"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Provincia</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      value={field.value ?? ""}
                      disabled={isSubmitting}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="country"
              render={({ field }) => (
                <FormItem className="col-span-2">
                  <FormLabel>País</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      value={field.value ?? ""}
                      disabled={isSubmitting}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
        </details>
        <div className="flex justify-end space-x-2 pt-4">
          {onCancel && (
            <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>
              Cancelar
            </Button>
          )}
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Guardando...
              </>
            ) : (
              initialData ? "Guardar cambios" : "Añadir dirección"
            )}
          </Button>
        </div>
      </form>
    </Form>
  );
};

export default AddressForm;