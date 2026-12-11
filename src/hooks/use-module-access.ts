import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
// Acesso efetivo a módulos (licença do workspace ∩ permissões do usuário).
// Fonte única para o troca-módulos, o gate de rotas e o painel de módulos.
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { getMyModuleAccess, type MyModuleAccess } from "@/lib/modules/module-access.functions";
import type { ModuleId } from "@/lib/modules/registry";

const NO_SESSION: MyModuleAccess = {
  workspaceId: null,
  licensed: [],
  allowed: [],
  unrestricted: false,
};

export function useModuleAccess() {
  const fn = useServerFn(getMyModuleAccess);
  const { user } = useAuth();
  const permissions = usePermissions();
  const identityReady =
    !!user?.id && !!permissions.workspaceId && !permissions.isLoading && !permissions.isError;
  const query = useQuery<MyModuleAccess>({
    queryKey: [
      "my-module-access",
      user?.id,
      permissions.workspaceId,
      [...permissions.permissions].sort().join("|"),
    ],
    enabled: identityReady,
    queryFn: async () => {
      // Sem sessão (ex.: /login) a server fn protegida retornaria 401.
      const { data } = await supabase.auth.getSession();
      if (!data.session) return NO_SESSION;
      return await fn();
    },
    staleTime: 5 * 60_000,
    retry: false,
  });

  const data = query.data;
  const ready =
    identityReady &&
    !query.isLoading &&
    !query.isError &&
    data?.workspaceId === permissions.workspaceId;
  const unrestricted = ready && data?.unrestricted === true;

  /** Only a successful selected-workspace response may authorize a module. */
  const canAccessModule = (moduleId: string): boolean => {
    if (!ready || !data) return false;
    if (unrestricted) return true;
    return data.allowed.includes(moduleId);
  };

  const allowedModules = (
    ready && !unrestricted ? ((data?.allowed ?? []) as ModuleId[]) : []
  ) as ModuleId[];

  /** Único módulo disponível, quando houver exatamente um. */
  const soleModule: ModuleId | null =
    !unrestricted && allowedModules.length === 1 ? allowedModules[0] : null;

  return {
    // Enquanto as permissões carregam a consulta fica desativada (isLoading=false);
    // isso é "verificando", nunca "sem acesso". Falha nas permissões vira erro com retry.
    loading: (!!user?.id && permissions.isLoading) || (identityReady && query.isLoading),
    isError: query.isError || (!!user?.id && permissions.isError),
    refetch: async () => {
      if (permissions.isError) permissions.refetch();
      return query.refetch();
    },
    unrestricted,
    allowedModules,
    soleModule,
    canAccessModule,
  };
}
