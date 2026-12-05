import { SalesRouteAccess } from "@/components/sales-access";
import { salesRouteResources } from "@/lib/access-control/sales-route-map";
import { WorkspaceOutlet } from "@/components/workspace-outlet";
import { createFileRoute, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { CrossModuleBanner } from "@/components/cross-module-banner";
import { useAuth } from "@/lib/auth";
import { useMyRole } from "@/lib/use-my-role";
import { useModuleLicenses } from "@/hooks/use-module-licenses";
import { useModuleAccess } from "@/hooks/use-module-access";
import { detectModuleFromPath, setStoredActiveModule } from "@/lib/modules/active-module";
import { MODULES } from "@/lib/modules/registry";
import { useIdleListPreload } from "@/hooks/use-idle-list-preload";

import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

import { BugReportButton } from "@/components/bug-report/bug-report-button";
import { ChatTrigger } from "@/components/chat/chat-trigger";
import { SideDock } from "@/components/floating-dock/side-dock";
import { NotificationsBell } from "@/components/notifications-bell";
import { GlobalSearch } from "@/components/global-search/global-search";
import { GlobalSearchTrigger } from "@/components/global-search-trigger";
import { QuickCreateMenu } from "@/components/quick-create-menu";
import { SettingsMenu } from "@/components/settings-menu";
import { HelpButton } from "@/components/help/help-button";
import { AccountMenu } from "@/components/account-menu";
import { WorkspaceMenu } from "@/components/workspace-menu";
import { RouteBreadcrumbs } from "@/components/route-breadcrumbs";
import { FocusQueueBar } from "@/components/focus-queue-bar";
import { ModuleSwitcher } from "@/components/module-switcher";
import { ViewAsSwitcher } from "@/components/view-as/view-as-switcher";
import { ViewAsBanner } from "@/components/view-as/view-as-banner";

import { TimerWidget } from "@/components/timer-widget";
import { ActivityWindows } from "@/components/activity/activity-windows";

import { PhoneCountryProvider } from "@/components/phone/phone-country-provider";
export const Route = createFileRoute("/_authenticated")({
  component: AuthenticatedLayout,
});

const ADMIN_ONLY = [
  "/settings/roles",
  "/settings/teams",
  "/settings/api-keys",
  "/settings/webhooks",
  "/settings/audit-log",
  "/settings/hubspot-sync",
  "/settings/branding",
  "/settings/custom-objects",
  "/settings/custom-properties",
  "/settings/pipelines",
  "/integrations",
  "/settings/integrations",
  "/settings/marketplace",
  "/settings/import",
  "/leads/import-hubspot",
  "/settings/phones",
  "/settings/permissions",
  "/settings/rbac-diagnostics",
];
const MANAGER_PLUS = [
  "/settings/workflows",
  "/settings/sequences",
  "/settings/rotation",
  "/settings/sla",
  "/settings/scoring",
  "/settings/playbooks",
  "/settings/goals",
  "/settings/exports",
  "/settings/enrichment",
  "/settings/quotes",
  "/settings/quote-templates",
  "/settings/proposal-templates",
  "/settings/recurring",
  "/settings/macros",
  "/settings/surveys",
  "/settings/portal",
  "/settings/forms",
  "/settings/prospecting",
  "/settings/subscriptions",
  "/settings/email-templates",
  "/settings/segments",
  "/settings/booking",
  "/reports",
  "/dashboards",
  "/analytics",
  "/campaigns/whatsapp",
  "/campaigns/email",
];

const matches = (path: string, list: string[]) =>
  list.some((p) => path === p || path.startsWith(p + "/"));

function AuthenticatedLayout() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const {
    isAdmin,
    isManager,
    loading: roleLoading,
    isError: roleError,
    refetch: retryRole,
  } = useMyRole();
  const {
    isLicensed,
    loading: licenseLoading,
    isError: licenseError,
    refetch: retryLicense,
  } = useModuleLicenses();
  const {
    canAccessModule,
    soleModule,
    loading: accessLoading,
    isError: accessError,
    refetch: retryAccess,
  } = useModuleAccess();

  useIdleListPreload(!loading && !!user, user?.id ?? null);

  useEffect(() => {
    if (!loading && !user) router.navigate({ to: "/login" });
  }, [user, loading, router]);

  // Usuário com um único módulo disponível entra direto nele.
  // Só redireciona a partir da Home do ERP ou de um módulo sem acesso — páginas
  // neutras (conta, configurações pessoais, /modules, arquivos) seguem acessíveis.
  useEffect(() => {
    if (accessLoading || !soleModule) return;
    const current = detectModuleFromPath(path);
    if (current === soleModule) return;
    setStoredActiveModule(soleModule);
    const isErpHome = path === "/home" || path === "/home/";
    if (current && current !== soleModule) {
      router.navigate({ to: MODULES[soleModule].defaultRoute });
      return;
    }
    if (!current && isErpHome) {
      router.navigate({ to: MODULES[soleModule].defaultRoute });
    }
  }, [accessLoading, soleModule, path, router]);

  if (loading || !user) {
    return (
      <div className="min-h-screen grid place-items-center text-sm text-muted-foreground">
        Carregando...
      </div>
    );
  }

  // Só telas restritas a admin/gerente esperam a checagem de papel.
  const roleRestricted =
    !salesRouteResources(path) && (matches(path, ADMIN_ONLY) || matches(path, MANAGER_PLUS));
  const roleBlocked =
    !roleLoading &&
    roleRestricted &&
    ((matches(path, ADMIN_ONLY) && !isAdmin) || (matches(path, MANAGER_PLUS) && !isManager));

  const pathModule = detectModuleFromPath(path);
  const licenseBlocked = !!pathModule && !isLicensed(pathModule);
  const moduleBlocked = !accessLoading && !!pathModule && !canAccessModule(pathModule);
  const accessPending =
    (roleRestricted && roleLoading && !roleError) ||
    (!!pathModule && (accessLoading || licenseLoading));
  const accessFailed =
    (roleRestricted && roleError) || (!!pathModule && (licenseError || accessError));
  const blocked = accessPending || accessFailed || roleBlocked || licenseBlocked || moduleBlocked;

  return (
    <PhoneCountryProvider>
      <ActivityWindows>
        <SidebarProvider>
          <div className="flex h-screen w-full overflow-hidden bg-product-canvas">
            <AppSidebar />
            <div className="flex-1 flex flex-col min-w-0">
              <header
                data-layout-part="topbar"
                className="h-14 flex min-w-0 items-center gap-2 border-b border-product-divider bg-product-header px-3"
              >
                <SidebarTrigger className="shrink-0" />
                <ModuleSwitcher className="min-w-0 shrink" />
                <GlobalSearchTrigger />
                {!blocked && canAccessModule("projects") && isLicensed("projects") && (
                  <TimerWidget />
                )}
                <div className="flex-1" />
                <div className="flex shrink-0 items-center gap-1">
                  <ViewAsSwitcher />
                  <WorkspaceMenu />
                  <QuickCreateMenu />
                  <HelpButton />
                  <SettingsMenu />
                  <NotificationsBell />
                  <AccountMenu />
                </div>
              </header>
              <ViewAsBanner />

              {!blocked && <RouteBreadcrumbs />}
              <main
                className={`authenticated-content flex-1 bg-product-canvas ${path.startsWith("/inbox") ? "flex min-h-0 flex-col overflow-hidden p-2 md:p-3 [&>section]:min-h-0 [&>section]:flex-1 [&>section>div]:min-h-0" : "overflow-auto p-4 md:p-6"}`}
                data-product-surface="authenticated"
              >
                <FocusQueueBar />
                {!blocked && <CrossModuleBanner />}
                {accessPending ? (
                  <p className="p-6" role="status">
                    Verificando acesso…
                  </p>
                ) : accessFailed ? (
                  <div className="p-6 space-y-3" role="alert">
                    <p>Não foi possível verificar o acesso ao módulo.</p>
                    <Button
                      variant="outline"
                      onClick={() => {
                        void retryRole();
                        void retryLicense();
                        void retryAccess();
                      }}
                    >
                      Tentar novamente
                    </Button>
                  </div>
                ) : blocked ? (
                  <div className="mx-auto mt-24 max-w-md space-y-3 rounded-md border border-product-divider bg-product-panel p-8 text-center shadow-xs">
                    <ShieldAlert className="h-10 w-10 mx-auto text-muted-foreground" />
                    <h2 className="text-lg font-semibold">
                      {licenseBlocked && !roleBlocked
                        ? "Módulo não contratado"
                        : moduleBlocked && !roleBlocked
                          ? "Módulo sem acesso"
                          : "Acesso restrito"}
                    </h2>
                    <p className="text-sm text-muted-foreground">
                      {licenseBlocked && !roleBlocked
                        ? "Este módulo não está habilitado para o seu workspace. Um administrador pode contratá-lo em Módulos do workspace."
                        : moduleBlocked && !roleBlocked
                          ? "Você não tem acesso a este módulo. Fale com um administrador do workspace."
                          : "Você não tem permissão para acessar esta tela. Fale com um administrador do workspace."}
                    </p>
                  </div>
                ) : (
                  <SalesRouteAccess path={path}>
                    <WorkspaceOutlet />
                  </SalesRouteAccess>
                )}
              </main>
            </div>
          </div>
          <BugReportButton />
          <ChatTrigger />
          <SideDock />
          <GlobalSearch />
        </SidebarProvider>
      </ActivityWindows>
    </PhoneCountryProvider>
  );
}
