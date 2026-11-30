// deno-lint-ignore-file no-explicit-any
/**
 * Control de acceso por laboratorio para las funciones Edge.
 *
 * Estas funciones usan la clave de servicio (saltan RLS), así que la regla
 * "cada lab ve lo suyo" hay que aplicarla aquí a mano. El rol "Admin" global
 * ya NO basta para actuar sobre personas de otros laboratorios: hace falta ser
 * `admin_lab` de un lab al que pertenezca esa persona.
 */
type Cliente = any;

const normalizar = (email: string | null | undefined) => (email ?? "").trim().toLowerCase();

/** lab_id -> rol de esa persona en el lab. */
export const rolesPorLab = async (admin: Cliente, userId: string): Promise<Map<string, string>> => {
  const { data, error } = await admin.from("lab_members").select("lab_id, role").eq("user_id", userId);
  if (error) throw new Error(`No se pudo leer la pertenencia a laboratorios: ${error.message}`);
  return new Map((data ?? []).map((fila: any) => [fila.lab_id as string, fila.role as string]));
};

export const esAdminDeLab = async (admin: Cliente, userId: string, labId: string): Promise<boolean> =>
  (await rolesPorLab(admin, userId)).get(labId) === "admin_lab";

/** Admin de lab en al menos uno de los labs de la persona objetivo. */
export const esAdminSobre = async (admin: Cliente, callerId: string, targetId: string): Promise<boolean> => {
  const mios = await rolesPorLab(admin, callerId);
  const suyos = await rolesPorLab(admin, targetId);
  return [...suyos.keys()].some((lab) => mios.get(lab) === "admin_lab");
};

/** Admin de lab en TODOS los labs de la persona objetivo (para borrar su cuenta entera). */
export const esAdminSobreTodos = async (admin: Cliente, callerId: string, targetId: string): Promise<boolean> => {
  const mios = await rolesPorLab(admin, callerId);
  const suyos = await rolesPorLab(admin, targetId);
  return suyos.size > 0 && [...suyos.keys()].every((lab) => mios.get(lab) === "admin_lab");
};

const miembrosDeLabs = async (admin: Cliente, labIds: string[]): Promise<string[]> => {
  if (labIds.length === 0) return [];
  const { data, error } = await admin.from("lab_members").select("user_id").in("lab_id", labIds);
  if (error) throw new Error(`No se pudo leer los miembros: ${error.message}`);
  return [...new Set<string>((data ?? []).map((fila: any) => fila.user_id as string))];
};

/** Ids de las personas que comparten algún lab con quien llama (incluida ella). */
export const idsQueComparten = async (admin: Cliente, userId: string): Promise<Set<string>> => {
  const labs = [...(await rolesPorLab(admin, userId)).keys()];
  return new Set([userId, ...(await miembrosDeLabs(admin, labs))]);
};

const emailsDe = async (admin: Cliente, ids: string[]): Promise<Set<string>> => {
  if (ids.length === 0) return new Set();
  const { data, error } = await admin.from("profiles").select("email").in("id", ids);
  if (error) throw new Error(`No se pudo leer los perfiles: ${error.message}`);
  return new Set((data ?? []).map((fila: any) => normalizar(fila.email)).filter(Boolean));
};

/**
 * Correos de envío (lab_members.smtp_from) fijados en esos labs y, si se indica,
 * los de esa persona en cualquiera de sus labs. El buzón con el que alguien envía
 * puede no ser el de su perfil (perfil niceto@ugr.es, envío niceto@go.ugr.es).
 */
const remitentesDeLabs = async (admin: Cliente, labIds: string[], userId?: string): Promise<Set<string>> => {
  const filas: any[] = [];
  if (labIds.length > 0) {
    const { data, error } = await admin.from("lab_members").select("smtp_from").in("lab_id", labIds);
    if (error) throw new Error(`No se pudo leer los remitentes del laboratorio: ${error.message}`);
    filas.push(...(data ?? []));
  }
  if (userId) {
    const { data, error } = await admin.from("lab_members").select("smtp_from").eq("user_id", userId);
    if (error) throw new Error(`No se pudo leer los remitentes propios: ${error.message}`);
    filas.push(...(data ?? []));
  }
  return new Set(filas.map((fila: any) => normalizar(fila.smtp_from)).filter(Boolean));
};

/** Correos de las personas de mis labs y sus buzones de envío (para remitentes permitidos). */
export const emailsDeMisLabs = async (admin: Cliente, userId: string): Promise<Set<string>> => {
  const labs = [...(await rolesPorLab(admin, userId)).keys()];
  const [perfiles, remitentes] = await Promise.all([
    emailsDe(admin, [userId, ...(await miembrosDeLabs(admin, labs))]),
    remitentesDeLabs(admin, labs),
  ]);
  return new Set([...perfiles, ...remitentes]);
};

/**
 * Correos cuyas cuentas SMTP puede ver/editar: la propia (perfil y buzón de envío)
 * y las de personas de labs que administra.
 */
export const emailsGestionables = async (admin: Cliente, userId: string): Promise<Set<string>> => {
  const roles = await rolesPorLab(admin, userId);
  const labsAdmin = [...roles.entries()].filter(([, rol]) => rol === "admin_lab").map(([lab]) => lab);
  const [perfiles, remitentes] = await Promise.all([
    emailsDe(admin, [userId, ...(await miembrosDeLabs(admin, labsAdmin))]),
    remitentesDeLabs(admin, labsAdmin, userId),
  ]);
  return new Set([...perfiles, ...remitentes]);
};
