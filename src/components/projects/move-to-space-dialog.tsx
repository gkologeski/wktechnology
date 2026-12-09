import { createContext, useContext, useState, type ReactNode } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { WorkAction } from "@/components/work-action";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

export type SpaceOption = { id: string; name: string; archived_at?: string | null };

const SpaceOptionsContext = createContext<SpaceOption[]>([]);

/** Espaços ativos visíveis, oferecidos como destino ao mover projetos (só estado de tela). */
export function SpaceOptionsProvider({
  spaces,
  children,
}: {
  spaces: SpaceOption[];
  children: ReactNode;
}) {
  return <SpaceOptionsContext.Provider value={spaces}>{children}</SpaceOptionsContext.Provider>;
}

export function MoveToSpaceDialog({
  open,
  onOpenChange,
  count,
  currentSpaceId,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  count: number;
  currentSpaceId?: string;
  onConfirm: (spaceId: string) => void;
}) {
  const spaces = useContext(SpaceOptionsContext).filter((s) => !s.archived_at);
  const [target, setTarget] = useState("");
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) setTarget("");
        onOpenChange(v);
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Mover para espaço</DialogTitle>
          <DialogDescription>
            {count === 1 ? "O projeto e suas listas vão" : `Os ${count} projetos e suas listas vão`}{" "}
            para o espaço escolhido e saem da pasta atual. Quem tinha acesso só pelo espaço de
            origem pode deixar de ver; quem tem acesso ao destino passa a ver. Convites diretos no
            projeto continuam valendo.
          </DialogDescription>
        </DialogHeader>
        {spaces.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum espaço ativo disponível.</p>
        ) : (
          <RadioGroup
            value={target}
            onValueChange={setTarget}
            aria-label="Espaço de destino"
            className="max-h-72 overflow-y-auto"
          >
            {spaces.map((s) => {
              const current = s.id === currentSpaceId;
              return (
                <div key={s.id} className="flex items-center gap-2">
                  <RadioGroupItem value={s.id} id={`move-${s.id}`} disabled={current} />
                  <Label
                    htmlFor={`move-${s.id}`}
                    className={current ? "text-muted-foreground" : ""}
                  >
                    {s.name}
                    {current ? " (atual)" : ""}
                  </Label>
                </div>
              );
            })}
          </RadioGroup>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <WorkAction resource="techprojects.projects" action="update">
            <Button
              disabled={!target}
              onClick={() => {
                onConfirm(target);
                setTarget("");
                onOpenChange(false);
              }}
            >
              Mover
            </Button>
          </WorkAction>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
