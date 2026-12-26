import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID, createHash } from "node:crypto";
type Binding = {
  workspaceId: string;
  actorId: string;
  reservation: string;
  business: string;
  path: string;
  bucket: string;
  size: number;
  digest: string;
  mime: string;
};
type Port = {
  binding: Readonly<Binding>;
  issue: () => Promise<unknown>;
  sql: (action: "status" | "renew" | "admit" | "close", id: string) => Promise<string>;
  read: (id: string) => Promise<{ bytes: Uint8Array; mime: string }>;
  putOnce: (
    bytes: Uint8Array,
    metadata: { sha256: string; actor_id: string; evidence_id: string },
  ) => Promise<void>;
};
const scope = new AsyncLocalStorage<Port>();
const withReservation = <T>(p: Port, run: () => Promise<T>) => scope.run(p, run);
const valid = (s: string) => /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
function requireBoundReservation(expected: Omit<Binding, "business"> & { business?: string }) {
  const port = scope.getStore();
  if (
    !port ||
    Object.entries(expected).some(([key, value]) => port.binding[key as keyof Binding] !== value)
  )
    throw Error("Reservation mismatch");
  return port;
}
export async function attest(
  expected: Omit<Binding, "business"> & { business?: string },
  sniff: (b: Uint8Array) => string | null,
  upload?: Uint8Array | (() => Promise<void>),
) {
  const port = requireBoundReservation(expected);
  const prior = await port.sql("status", randomUUID());
  let id = prior;
  if (prior === "denied") {
    const issuance = await issueReservedObject(port);
    if (issuance === "issued" && typeof upload === "function") await upload();
    else if (issuance === "issued" && upload instanceof Uint8Array)
      await port.putOnce(upload, {
        sha256: expected.digest,
        actor_id: expected.actorId,
        evidence_id: expected.reservation,
      });
    id = await port.sql("renew", randomUUID());
    if (!valid(id)) throw Error("Renewal refused");
    const { bytes, mime } = await port.read(id).catch(() => {
      throw Error("Storage unavailable");
    });
    if (
      bytes.length !== expected.size ||
      mime.split(";")[0].trim().toLowerCase() !== expected.mime ||
      sniff(bytes) !== expected.mime ||
      createHash("sha256").update(bytes).digest("hex") !== expected.digest
    )
      throw Error("Integrity mismatch");
    if ((await port.sql("admit", id)) !== "admitted") throw Error("Admission refused");
  }
  if (!valid(id) || !["closed", "replayed"].includes(await port.sql("close", id)))
    throw Error("Closure refused");
}

type Factory = (binding: Readonly<Binding>, token: string) => Omit<Port, "binding">;
const requests = new AsyncLocalStorage<Factory | null>();
type RestrictedService = {
  issue(token: string, binding: Readonly<Binding>): Promise<string>;
  recover(
    token: string,
    binding: Readonly<Binding>,
    action: Parameters<Port["sql"]>[0],
    id: string,
  ): Promise<string>;
  read(token: string, binding: Readonly<Binding>, id: string): ReturnType<Port["read"]>;
  putOnce(
    token: string,
    binding: Readonly<Binding>,
    bytes: Uint8Array,
    metadata: Parameters<Port["putOnce"]>[1],
  ): Promise<boolean>;
};
export function withServerTransport<T>(env: unknown, run: () => T): T {
  const service = (env as { RESTRICTED_RESERVATIONS?: RestrictedService } | undefined)
    ?.RESTRICTED_RESERVATIONS;
  if (
    !service ||
    ![service.issue, service.recover, service.read, service.putOnce].every(
      (fn) => typeof fn === "function",
    )
  )
    return requests.run(null, run);
  return requests.run(
    (binding, token) => ({
      issue: () => service.issue(token, binding),
      sql: (action, id) => service.recover(token, binding, action, id),
      read: (id) => service.read(token, binding, id),
      putOnce: async (bytes, metadata) => {
        if ((await service.putOnce(token, binding, bytes, metadata)) !== true)
          throw Error("Storage write refused");
      },
    }),
    run,
  );
}
export function requireRestrictedTransport() {
  const factory = requests.getStore();
  if (!factory) throw Error("Missing restricted transport");
  return factory;
}
export async function bindReservation<T>(input: Binding, run: () => Promise<T>) {
  const { requireRequestClient } = await import("./access-control/user-data-context.server");
  const { getActiveWorkspaceId } = await import("./access-control/enforce.server");
  const { getRequest } = await import("@tanstack/react-start/server");
  const client = requireRequestClient();
  const header = getRequest().headers.get("authorization");
  if (!header?.startsWith("Bearer ")) throw Error("Missing verified session");
  const { data, error } = await client.auth.getClaims(header.slice(7));
  const actorId = data?.claims.sub;
  if (error || !actorId || actorId !== input.actorId) throw Error("Invalid reservation actor");
  const workspaceId = await getActiveWorkspaceId(client, actorId);
  if (workspaceId !== input.workspaceId) throw Error("Invalid reservation workspace");
  if (!["hiring-fiscal-documents", "contract-signature-evidence"].includes(input.bucket))
    throw Error("Unknown reservation bucket");
  if (!input.path || ![workspaceId, actorId, input.business, input.reservation].every(valid))
    throw Error("Invalid reservation identity");
  const factory = requireRestrictedTransport();
  const binding = Object.freeze({ ...input, actorId, workspaceId });
  return withReservation({ ...factory(binding, header.slice(7)), binding }, run);
}

export async function putFiscal(bytes: Uint8Array) {
  const port = scope.getStore();
  if (!port || port.binding.bucket !== "hiring-fiscal-documents")
    throw Error("Invalid fiscal scope");
  const b = port.binding;
  if (b.size !== bytes.length || createHash("sha256").update(bytes).digest("hex") !== b.digest)
    throw Error("Invalid fiscal content");
  await port.putOnce(bytes, { sha256: b.digest, actor_id: b.actorId, evidence_id: b.reservation });
}

async function issueReservedObject(port: Port) {
  const b = port.binding;
  if (
    ![b.workspaceId, b.actorId, b.business, b.reservation].every(valid) ||
    !b.path ||
    !Number.isSafeInteger(b.size) ||
    b.size < 1 ||
    !/^[a-f0-9]{64}$/.test(b.digest)
  )
    throw Error("Invalid reservation");
  const result = await port.issue();
  if (result !== "issued" && result !== "resume") throw Error("Reservation issuance refused");
  return result;
}
