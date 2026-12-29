import { useState } from "react";
import { toast } from "sonner";
import {
  technicalFiles,
  maxTechnicalBytes,
  type TechnicalFile,
} from "@/lib/proposals/technical-files";
export function TechnicalFiles({
  files,
  change,
  busy = false,
  setBusy,
}: {
  files?: TechnicalFile[];
  change?: (files: TechnicalFile[]) => void;
  busy?: boolean;
  setBusy?: (value: boolean) => void;
}) {
  const [error, setError] = useState("");
  if (!change && !files?.length) return null;
  return (
    <section className="rounded-lg border bg-card p-4 space-y-2 text-sm">
      <h3 className="font-semibold">Documentos técnicos da proposta</h3>
      {change && (
        <>
          <p>
            Opcional. Anexe somente documentos destinados ao cliente. Eles integram a versão enviada
            e o mesmo aceite. Até 8 arquivos e 6 MB no total.
          </p>
          <input
            type="file"
            multiple
            disabled={busy}
            accept=".docx,.xlsx,.pdf"
            aria-label="Anexar proposta técnica"
            onChange={async (e) => {
              const selected = Array.from(e.target.files ?? []);
              e.target.value = "";
              setBusy?.(true);
              try {
                if (
                  selected.length + (files?.length ?? 0) > 8 ||
                  selected.reduce((n, f) => n + f.size, 0) > maxTechnicalBytes
                )
                  throw Error();
                const added = await Promise.all(
                  selected.map(async (file) => {
                    const bytes = new Uint8Array(await file.arrayBuffer());
                    let binary = "";
                    for (let i = 0; i < bytes.length; i += 16384)
                      binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
                    return { name: file.name, base64: btoa(binary) };
                  }),
                );
                change(technicalFiles.parse([...(files ?? []), ...added]));
                setError("");
              } catch {
                setError(
                  "Confira o formato (DOCX, XLSX ou PDF), os nomes duplicados e os limites de tamanho.",
                );
              } finally {
                setBusy?.(false);
              }
            }}
          />
          {error && <p role="alert">{error}</p>}
        </>
      )}
      {files?.map((f) => (
        <div key={f.name} className="flex gap-3 justify-between break-all">
          <button
            type="button"
            className="underline"
            onClick={() => {
              try {
                const url = URL.createObjectURL(
                  new Blob([Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0))], {
                    type: "application/octet-stream",
                  }),
                );
                const a = document.createElement("a");
                a.href = url;
                a.download = f.name;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 60000);
              } catch {
                toast.error("Falha ao baixar documento técnico.");
              }
            }}
          >
            {f.name}
          </button>
          {change && (
            <button
              type="button"
              disabled={busy}
              onClick={() => change(files.filter((x) => x !== f))}
            >
              Remover
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
