import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth";
import { usePermissions } from "@/lib/access-control/use-permissions";
import { readViewAs } from "@/lib/view-as-client";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { searchProjectReferences } from "@/lib/projects/reference.functions";
import { SearchCreateField } from "@/components/ui/search-create-field";
const QuickCreateProjectDialog = lazy(() =>
  import("./quick-create-project-dialog").then((module) => ({
    default: module.QuickCreateProjectDialog,
  })),
);
import { Label } from "@/components/ui/label";
type Kind = "project" | "contract" | "service";

export function useReferenceIdentity() {
  const p = usePermissions(),
    { user } = useAuth();
  const view = readViewAs();
  return {
    p,
    user,
    identity: JSON.stringify([user?.id, p.workspaceId, [...(p.permissions ?? [])].sort(), view]),
    ready: !!user?.id && !!p.workspaceId && !p.isLoading && !p.isError && !view?.readOnly,
  };
}

/** Existing-source selection in a constrained linking context; only projects can be created here. */
export function ProjectReferencePicker({
  kind,
  parentId,
  contractId = null,
  value,
  onChange,
  disabled = false,
}: {
  kind: Kind;
  parentId: string;
  contractId?: string | null;
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
}) {
  const { p, identity, ready } = useReferenceIdentity();
  const [text, setText] = useState(""),
    [focused, setFocused] = useState(false),
    [creating, setCreating] = useState<string | null>(null);
  const [creationError, setCreationError] = useState("");
  const term = useDebouncedValue(text, 300),
    search = useServerFn(searchProjectReferences);
  const enabled = ready && !disabled && (kind !== "service" || !!contractId);
  const query = useQuery({
    queryKey: ["project-reference-options", identity, parentId, kind, contractId, value, term],
    queryFn: () => search({ data: { kind, parentId, contractId, selected: value, search: term } }),
    enabled: enabled && (!!value || (focused && term.trim().length >= 2)),
    retry: false,
    staleTime: 0,
  });
  const label =
    kind === "project"
      ? "Projeto"
      : kind === "contract"
        ? "Contrato principal"
        : "Serviço do contrato";
  const canCreate =
    enabled &&
    kind === "project" &&
    p.canAny(["own", "workspace"].map((scope) => `techprojects.projects.create.${scope}`)) &&
    p.canAny(["own", "team", "workspace"].map((scope) => `techprojects.projects.view.${scope}`));
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <SearchCreateField
        label={label}
        text={
          value
            ? (query.data?.find((r) => r.id === value)?.label ??
              (query.isFetching ? "Carregando vínculo…" : "Vínculo indisponível"))
            : text
        }
        selectedId={value}
        options={value ? [] : (query.data ?? [])}
        loading={query.isFetching}
        searched={query.isSuccess}
        disabled={!enabled}
        error={
          creationError ||
          (query.isError ? "Não foi possível consultar os vínculos autorizados." : null)
        }
        onFocus={() => setFocused(true)}
        onTextChange={(next) => {
          setText(next);
          onChange(null);
          setCreationError("");
        }}
        onPick={(option) => {
          setText(option.label);
          onChange(option.id);
        }}
        onClear={() => {
          setText("");
          onChange(null);
        }}
        onRetry={() => void query.refetch()}
        onCreate={canCreate ? setCreating : undefined}
      />
      {creating && canCreate && (
        <Suspense fallback={<p role="status">Abrindo cadastro oficial de projeto…</p>}>
          <QuickCreateProjectDialog
            open
            initialName={creating}
            onOpenChange={(open) => {
              if (!open) setCreating(null);
            }}
            onCreated={async (id) => {
              setCreating(null);
              try {
                const found = await search({
                  data: { kind, parentId, selected: id, search: "", contractId },
                });
                if (!found.some((row) => row.id === id))
                  throw Error("Projeto criado, mas indisponível para este vínculo.");
                onChange(id);
              } catch (error) {
                setCreationError((error as Error).message);
              }
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
