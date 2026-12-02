import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PreviewAuthStorage } from "@/lib/auth/preview-session-storage";

const sdk = vi.hoisted(() => ({
  createClient: vi.fn(() => ({ auth: {} })),
  protectClient: vi.fn((client: unknown) => client),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: sdk.createClient }));
vi.mock("@/lib/access-control/sales-client-projection", () => ({
  protectSalesClient: sdk.protectClient,
}));
// Model the platform replacing its generated adapter. The actual client must
// keep using the application-maintained transport, never this generated path.
vi.mock("./previewAuthStorage", () => ({
  brokeredPreviewStorage: () => {
    throw new Error("The generated adapter cannot own the application session boundary");
  },
}));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.stubEnv("VITE_SUPABASE_URL", "https://fixture.supabase.co");
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "fixture-publishable-key");
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function configuredStorage() {
  const { supabase } = await import("./client");
  expect(supabase.auth).toEqual({});
  expect(sdk.createClient).toHaveBeenCalledOnce();
  expect(sdk.protectClient).toHaveBeenCalledOnce();
  return sdk.createClient.mock.calls[0] as unknown as [
    string,
    string,
    {
      auth: {
        storage: PreviewAuthStorage | undefined;
        persistSession: boolean;
        autoRefreshToken: boolean;
      };
    },
  ];
}

it("keeps the real user client on same-origin storage after the generated adapter changes", async () => {
  const storage = {
    getItem: vi.fn(() => null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
  };
  const windowFixture = { parent: undefined as unknown };
  windowFixture.parent = windowFixture;
  vi.stubGlobal("window", windowFixture);
  vi.stubGlobal("location", { hostname: "app.wktechnology.com.br" });
  vi.stubGlobal("localStorage", storage);
  const [url, key, options] = await configuredStorage();
  expect(url).toBe("https://fixture.supabase.co");
  expect(key).toBe("fixture-publishable-key");
  expect(options.auth).toEqual({ storage, persistSession: true, autoRefreshToken: true });
  expect(storage.setItem).not.toHaveBeenCalled();
});

it("keeps preview logout authoritative through the actual SDK configuration when persistence fails", async () => {
  type ReplyListener = (event: { origin: string; data: unknown }) => void;
  const listeners = new Set<ReplyListener>();
  const values = new Map([["session", "fixture-revoked-session"]]);
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: () => {
      throw new Error("Fixture quota");
    },
    removeItem: () => {
      throw new Error("Fixture removal blocked");
    },
  };
  let brokerAvailable = true;
  const postMessage = vi.fn((request: { type: string; requestId: string }, origin: string) => {
    if (!brokerAvailable) return;
    void Promise.resolve().then(() => {
      for (const listener of listeners)
        listener({
          origin,
          data: {
            type: "lovable-preview-auth:result",
            requestId: request.requestId,
            ok: true,
            value: "",
          },
        });
    });
  });
  vi.stubGlobal("window", {
    parent: { postMessage },
    addEventListener: (_type: string, listener: ReplyListener) => listeners.add(listener),
    removeEventListener: (_type: string, listener: ReplyListener) => listeners.delete(listener),
  });
  vi.stubGlobal("location", {
    hostname: "id-preview--68dcfa85-b6da-4030-a825-b896ca621e0c.lovableproject.com",
    ancestorOrigins: ["https://lovable.dev"],
  });
  vi.stubGlobal("document", { referrer: "https://lovable.dev/" });
  vi.stubGlobal("localStorage", storage);
  const [, , options] = await configuredStorage();
  const adapter = options.auth.storage!;
  expect(await adapter.getItem("session")).toBeNull();
  brokerAvailable = false;
  const pending = adapter.getItem("session");
  await vi.runAllTimersAsync();
  expect(await pending).toBeNull();
  expect(values.get("session")).toBe("fixture-revoked-session");
  expect(postMessage.mock.calls.every(([, origin]) => origin === "https://lovable.dev")).toBe(true);
  expect(listeners.size).toBe(0);
});
