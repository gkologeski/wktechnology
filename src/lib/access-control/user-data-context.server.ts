import { createServerOnlyFn } from "@tanstack/react-start";
import { AsyncLocalStorage } from "node:async_hooks";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  inlineProcessingAllowed,
  WriteBarrierClosedError,
} from "@/lib/migration/write-barrier.server";
import { SHARED_FIELD_COLUMNS } from "./shared-field-catalog";

// A verified request may not regain unmasked business data by importing the
// service client later. Cron/public-capability/actor-bound SQL ports retain their
// separate explicit proofs, outside this authenticated request context.
let userData: AsyncLocalStorage<SupabaseClient> | undefined;
const getUserData = createServerOnlyFn(
  () => (userData ??= new AsyncLocalStorage<SupabaseClient>()),
);
export function withUserDataClient<T>(client: SupabaseClient, run: () => T): T {
  return getUserData().run(client, run);
}
// Somente a API privilegiada do servidor. O recebimento de uma resposta do SDK
// não é um comprovante terminal do Storage nem uma prova de drenagem de Auth.
const authWrites = new Set([
  "inviteUserByEmail",
  "generateLink",
  "createUser",
  "updateUserById",
  "deleteUser",
]);
const objectWrites = new Set([
  "upload",
  "update",
  "uploadToSignedUrl",
  "createSignedUploadUrl",
  "move",
  "copy",
  "remove",
]);
function restrictMutations<T extends object>(
  service: T,
  client: SupabaseClient,
  methods: ReadonlySet<string>,
): T {
  return new Proxy(service, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      if (typeof key !== "string" || !methods.has(key)) return value.bind(target);
      return async (...args: unknown[]) => {
        // Decidir em cada chamada, mesmo que o consumidor já tenha obtido o bucket.
        if (!(await inlineProcessingAllowed(client))) {
          if (methods === authWrites)
            throw new Error(
              "Operação administrativa de autenticação temporariamente indisponível.",
            );
          throw new WriteBarrierClosedError();
        }
        return Reflect.apply(value, target, args);
      };
    },
  });
}

export function protectAdminBusinessData<T extends SupabaseClient>(client: T): T {
  return new Proxy(client, {
    get(target, key) {
      if (key === "storage") {
        return new Proxy(target.storage, {
          get(storage, prop) {
            if (prop === "from")
              return (bucket: string) =>
                restrictMutations(storage.from(bucket), target, objectWrites);
            const value = Reflect.get(storage, prop);
            return typeof value === "function" ? value.bind(storage) : value;
          },
        });
      }
      if (key === "auth") {
        return new Proxy(target.auth, {
          get(auth, prop) {
            // Leitura de sessão e revogação de segurança permanecem disponíveis.
            if (prop === "admin") return restrictMutations(auth.admin, target, authWrites);
            const value = Reflect.get(auth, prop);
            return typeof value === "function" ? value.bind(auth) : value;
          },
        });
      }
      if (key === "from")
        return (table: string) => {
          const actor = getUserData().getStore();
          return actor && Object.hasOwn(SHARED_FIELD_COLUMNS, table)
            ? actor.from(table)
            : target.from(table);
        };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as T;
}
export function requireRequestClient() {
  const client = getUserData().getStore();
  if (!client) throw Error("Missing authenticated request");
  return client;
}
