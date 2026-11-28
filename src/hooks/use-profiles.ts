import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Profile } from "@/data/types"; 
import { toast } from "sonner";
import { useLabHost } from "@/components/LabHostProvider";
import { apiGetProfiles, apiUpdateProfile, apiDeleteProfile, apiInviteUser, apiResetUserPassword } from "@/integrations/api";

// export const useAccountManagerProfiles = () => {
//   return useQuery<Profile[], Error>({
//     queryKey: ["accountManagers"],
//     queryFn: async () => {
//       const profiles = await apiGetProfiles();
//       return profiles.filter(profile => profile.role === "Account Manager");
//     },
//   });
// };

export const useAllProfiles = () => {
  return useQuery<Profile[], Error>({
    queryKey: ["allProfiles"],
    queryFn: async () => {
      return apiGetProfiles();
    },
  });
};

interface ProfileUpdateFormData { 
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null; 
  role?: Profile["role"];
  default_sede_id?: string | null;
  notify_on_status_change?: boolean; // Added
  notify_on_new_request?: boolean; // Added
}

interface InviteUserData {
  email: string;
  first_name?: string | null;
  last_name?: string | null;
  role?: Profile['role'];
}

export const useInviteUser = () => {
  const queryClient = useQueryClient();
  const { lab } = useLabHost();
  return useMutation<any, Error, InviteUserData>({
    mutationFn: async (data) => {
      if (!lab) throw new Error("No se pudo determinar el laboratorio de esta subweb.");
      return apiInviteUser({ ...data, labId: lab.id });
    },
    onSuccess: (invitedUser) => {
      queryClient.invalidateQueries({ queryKey: ["allProfiles"] });
      queryClient.invalidateQueries({ queryKey: ["accountManagers"] });
      if (invitedUser.existing) {
        toast.success("Persona añadida al laboratorio.", {
          description: `${invitedUser.user.email} ya tenía cuenta: puede entrar con su contraseña habitual.`,
        });
        return;
      }
      toast.success("Invitación enviada.", {
        description: `${invitedUser.user.email} recibirá un código de 6 dígitos. Tiene que entrar en LabFlow, pulsar "Ya tengo un código" y escribirlo con su email para elegir contraseña.`,
      });
    },
    onError: (error) => {
      toast.error("No se pudo enviar la invitación.", {
        description: error.message,
      });
    },
  });
};

export const useUpdateProfile = () => {
  const queryClient = useQueryClient();
  return useMutation<void, Error, { id: string; data: Partial<ProfileUpdateFormData> }>({
    mutationFn: async ({ id, data }) => {
      const { email, ...profileData } = data;
      return apiUpdateProfile(id, profileData);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["allProfiles"] });
      queryClient.invalidateQueries({ queryKey: ["accountManagers"] });
      queryClient.invalidateQueries({ queryKey: ["session"] });
      toast.success("Perfil actualizado.");
    },
    onError: (error) => {
      toast.error("No se pudo actualizar el perfil.", {
        description: error.message,
      });
    },
  });
};

export const useDeleteProfile = () => {
  const queryClient = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: async (id) => {
      return apiDeleteProfile(id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["allProfiles"] });
      queryClient.invalidateQueries({ queryKey: ["accountManagers"] });
      toast.success("Perfil eliminado.");
    },
    onError: (error) => {
      toast.error("No se pudo eliminar el perfil.", {
        description: error.message,
      });
    },
  });
};

export const useResetUserPassword = () => {
  return useMutation<void, Error, string>({
    mutationFn: async (userId) => apiResetUserPassword(userId),
    onSuccess: () => {
      toast.success("Código de restablecimiento enviado.", {
        description:
          "El usuario recibirá un código de 6 dígitos. Tiene que entrar en LabFlow, pulsar \"Ya tengo un código\" y escribirlo con su email.",
      });
    },
    onError: (error) => {
      toast.error("No se pudo enviar el restablecimiento.", {
        description: error.message,
      });
    },
  });
};

export const getFullName = (profile: Profile | undefined | null): string => {
  if (!profile) return "N/A";
  const name = `${profile.first_name || ''} ${profile.last_name || ''}`.trim();
  return name || profile.id;
};