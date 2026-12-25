import { attest } from "../../restricted.server";
import { FISCAL_MAX_BYTES, sniffFiscalMime } from "./operations-types";

/** Internal only: the authenticated handler supplies the path from its successful reservation RPC, never from user input. */
export async function attestReservedFiscalFile(input: {
  workspaceId: string;
  requestId: string;
  documentId: string;
  actorId: string;
  path: string;
  sha256: string;
  size: number;
  mime: string;
  upload?: () => Promise<void>;
}): Promise<void> {
  if (!Number.isSafeInteger(input.size) || input.size < 1 || input.size > FISCAL_MAX_BYTES)
    throw Error("Invalid size");
  await attest(
    {
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      reservation: input.documentId,
      business: input.requestId,
      path: input.path,
      bucket: "hiring-fiscal-documents",
      size: input.size,
      digest: input.sha256,
      mime: input.mime,
    },
    sniffFiscalMime,
    input.upload,
  );
}
