// Botão "+ Novo" no header com atalhos para criar entidades.
// No TechProjects, os diálogos reutilizam as ações autenticadas já existentes.
import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  Plus,
  UserPlus,
  Users,
  Building2,
  Briefcase,
  ListTodo,
  Video,
  StickyNote,
  LifeBuoy,
  Link2,
  FolderKanban,
  List,
  Clock3,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useActiveModule } from "@/lib/modules/active-module";
import { AssociateCandidateJobDialog } from "@/components/ats/associate-candidate-job-dialog";
import { QuickCreateProjectDialog } from "@/components/projects/quick-create-project-dialog";
import { CreateProjectTaskDialog } from "@/components/projects/create-project-task-dialog";
import { CreateProjectListDialog } from "@/components/projects/create-project-list-dialog";
import { QuickTimeEntryDialog } from "@/components/projects/quick-time-entry-dialog";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { isProjectQuickCreateShortcut } from "@/lib/projects/quick-create-shortcut";

type QuickItem = {
  to:
    | "/leads"
    | "/contacts"
    | "/companies"
    | "/deals"
    | "/tickets"
    | "/tasks"
    | "/meetings"
    | "/notes";
  label: string;
  icon: typeof Plus;
  /** false para rotas que ainda não têm modal de cadastro (apenas navega). */
  hasCreateModal: boolean;
};

const items: readonly QuickItem[] = [
  { to: "/leads", label: "Lead", icon: UserPlus, hasCreateModal: true },
  { to: "/contacts", label: "Contato", icon: Users, hasCreateModal: true },
  { to: "/companies", label: "Empresa", icon: Building2, hasCreateModal: true },
  { to: "/deals", label: "Negócio", icon: Briefcase, hasCreateModal: true },
  { to: "/tickets", label: "Ticket", icon: LifeBuoy, hasCreateModal: true },
  { to: "/tasks", label: "Tarefa", icon: ListTodo, hasCreateModal: true },
  { to: "/meetings", label: "Reunião", icon: Video, hasCreateModal: false },
  { to: "/notes", label: "Nota", icon: StickyNote, hasCreateModal: false },
] as const;

export function QuickCreateMenu() {
  const navigate = useNavigate();
  const activeModule = useActiveModule();
  const permissions = usePermissions();
  const [associateOpen, setAssociateOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const isProjects = activeModule === "projects";
  const ready =
    !permissions.isLoading &&
    !permissions.isError &&
    Boolean(permissions.workspaceId) &&
    !readViewAs()?.readOnly;

  useEffect(() => {
    function onOpen() {
      setAssociateOpen(true);
    }
    window.addEventListener("ats:associate-open", onOpen as EventListener);
    return () => window.removeEventListener("ats:associate-open", onOpen as EventListener);
  }, []);

  useEffect(() => {
    if (!isProjects) return;
    function onShortcut(event: KeyboardEvent) {
      if (!isProjectQuickCreateShortcut(event)) return;
      event.preventDefault();
      setMenuOpen(true);
    }
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [isProjects]);

  const projectActions = [
    {
      key: "project",
      label: "Projeto",
      description: "Dados, espaço e lista inicial",
      icon: FolderKanban,
      allowed:
        ready &&
        permissions.canAny([
          "techprojects.projects.create.own",
          "techprojects.projects.create.workspace",
        ]),
      open: () => setProjectOpen(true),
    },
    {
      key: "task",
      label: "Tarefa",
      description: "Em uma lista com projeto",
      icon: ListTodo,
      allowed:
        ready &&
        permissions.canAny([
          "techprojects.tasks.create.own",
          "techprojects.tasks.create.team",
          "techprojects.tasks.create.workspace",
        ]),
      open: () => setTaskOpen(true),
    },
    {
      key: "list",
      label: "Lista",
      description: "Em um espaço ou pasta",
      icon: List,
      allowed:
        ready &&
        permissions.canAny([
          "techprojects.lists.create.own",
          "techprojects.lists.create.team",
          "techprojects.lists.create.workspace",
        ]),
      open: () => setListOpen(true),
    },
    {
      key: "time",
      label: "Horas",
      description: "Apontamento em rascunho",
      icon: Clock3,
      allowed:
        ready &&
        permissions.canAny([
          "techprojects.time_entries.create.own",
          "techprojects.time_entries.create.team",
          "techprojects.time_entries.create.workspace",
        ]),
      open: () => setTimeOpen(true),
    },
  ];

  return (
    <>
      <DropdownMenu
        open={isProjects ? menuOpen : undefined}
        onOpenChange={isProjects ? setMenuOpen : undefined}
      >
        <DropdownMenuTrigger asChild>
          <Button
            variant={isProjects ? "outline" : "ghost"}
            size={isProjects ? "sm" : "icon"}
            aria-label={isProjects ? "Criar novo no TechProjects (Alt+N)" : "Criar novo"}
            title={isProjects ? "Novo · Alt+N" : "Criar novo"}
            className={isProjects ? "gap-1.5" : undefined}
          >
            <Plus className={isProjects ? "h-4 w-4" : "h-5 w-5"} />
            {isProjects && <span>Novo</span>}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {isProjects ? (
            <>
              <DropdownMenuLabel className="flex items-center justify-between gap-3">
                <span>Criar no TechProjects</span>
                <kbd className="rounded border bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                  Alt+N
                </kbd>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {projectActions
                .filter((action) => action.allowed)
                .map((action) => (
                  <DropdownMenuItem
                    key={action.key}
                    className="items-start py-2"
                    onSelect={(event) => {
                      event.preventDefault();
                      setMenuOpen(false);
                      action.open();
                    }}
                  >
                    <action.icon className="mr-2 mt-0.5 h-4 w-4 text-muted-foreground" />
                    <span className="grid gap-0.5">
                      <span>{action.label}</span>
                      <span className="text-xs font-normal text-muted-foreground">
                        {action.description}
                      </span>
                    </span>
                  </DropdownMenuItem>
                ))}
              {ready && projectActions.every((action) => !action.allowed) && (
                <p className="px-2 py-3 text-xs text-muted-foreground">
                  Nenhuma ação de criação disponível para o seu perfil.
                </p>
              )}
              {!ready && (
                <p className="px-2 py-3 text-xs text-muted-foreground">Verificando permissões…</p>
              )}
            </>
          ) : (
            <>
              <DropdownMenuLabel>Criar</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {items.map((item) => (
                <DropdownMenuItem
                  key={item.to}
                  onSelect={(event) => {
                    event.preventDefault();
                    navigate({
                      to: item.to,
                      search: item.hasCreateModal ? ({ create: 1 } as never) : undefined,
                    });
                  }}
                >
                  <item.icon className="mr-2 h-4 w-4" />
                  {item.label}
                </DropdownMenuItem>
              ))}
              {activeModule === "ats" && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>TechHire</DropdownMenuLabel>
                  <DropdownMenuItem
                    onSelect={(event) => {
                      event.preventDefault();
                      setAssociateOpen(true);
                    }}
                  >
                    <Link2 className="mr-2 h-4 w-4" />
                    Associar candidato a vaga
                  </DropdownMenuItem>
                </>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <AssociateCandidateJobDialog open={associateOpen} onOpenChange={setAssociateOpen} />
      {isProjects && (
        <>
          <QuickCreateProjectDialog open={projectOpen} onOpenChange={setProjectOpen} />
          <CreateProjectTaskDialog open={taskOpen} onOpenChange={setTaskOpen} />
          <CreateProjectListDialog
            open={listOpen}
            onOpenChange={setListOpen}
            onCreated={(id) => void navigate({ to: "/projects/lists/$id", params: { id } })}
          />
          <QuickTimeEntryDialog open={timeOpen} onOpenChange={setTimeOpen} />
        </>
      )}
    </>
  );
}
