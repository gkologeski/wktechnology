import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { brokeredPreviewStorage } from "@/lib/auth/preview-session-storage";

type Request = { type: string; requestId: string; projectId: string; key: string; value?: string };
type Listener = (event: { origin: string; data: unknown }) => void;
const PROJECT = "68dcfa85-b6da-4030-a825-b896ca621e0c";
const PREVIEW_HOST = `id-preview--${PROJECT}.lovableproject.com`;
const EDITOR = "https://lovable.dev";

function fixture(
  options: {
    host?: string;
    framed?: boolean;
    blocked?: boolean;
    quota?: boolean;
    removeBlocked?: boolean;
  } = {},
) {
  const values = new Map<string, string>();
  const listeners = new Set<Listener>();
  const requests: { message: Request; origin: string }[] = [];
  let automatic = true;
  let getValue: string | null = "fixture-editor-session";
  const storage: Storage = {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    clear: () => values.clear(),
    getItem: vi.fn((key) => {
      if (options.blocked) throw new Error("Fixture read denied");
      return values.get(key) ?? null;
    }),
    setItem: vi.fn((key, value) => {
      if (options.blocked || options.quota) throw new Error("Fixture write denied");
      values.set(key, value);
    }),
    removeItem: vi.fn((key) => {
      if (options.blocked || options.removeBlocked) throw new Error("Fixture removal denied");
      values.delete(key);
    }),
  };
  const reply = (message: Request, value: string | null, origin = EDITOR, ok = true) => {
    for (const listener of [...listeners])
      listener({
        origin,
        data: { type: "lovable-preview-auth:result", requestId: message.requestId, ok, value },
      });
  };
  const parent = {
    postMessage: vi.fn((message: Request, origin: string) => {
      requests.push({ message, origin });
      if (automatic)
        void Promise.resolve().then(() =>
          reply(
            message,
            message.type.endsWith(":get")
              ? getValue
              : message.type.endsWith(":remove")
                ? ""
                : (message.value ?? null),
          ),
        );
    }),
  };
  const windowFixture = {
    parent: parent as unknown,
    addEventListener: (_type: string, listener: Listener) => listeners.add(listener),
    removeEventListener: (_type: string, listener: Listener) => listeners.delete(listener),
  };
  if (options.framed === false) windowFixture.parent = windowFixture;
  vi.stubGlobal("window", windowFixture);
  vi.stubGlobal("location", { hostname: options.host ?? PREVIEW_HOST, ancestorOrigins: [EDITOR] });
  vi.stubGlobal("document", { referrer: `${EDITOR}/` });
  vi.stubGlobal("localStorage", storage);
  return {
    storage,
    values,
    requests,
    listeners,
    reply,
    silence: () => {
      automatic = false;
    },
    setGetReply: (value: string | null) => {
      getValue = value;
    },
    adapter: () => brokeredPreviewStorage()!,
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function finishTimeout<T>(promise: T | Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return promise;
}

it("keeps the standard production origin on its own storage and never posts a session", () => {
  const f = fixture({ host: "app.wktechnology.com.br", framed: false });
  expect(f.adapter()).toBe(f.storage);
  expect(f.storage.setItem).not.toHaveBeenCalled();
  expect(f.requests).toEqual([]);
});

it("returns undefined for blocked standard storage and SSR without touching another origin", () => {
  const f = fixture({ host: "app.wktechnology.com.br", blocked: true });
  expect(brokeredPreviewStorage()).toBeUndefined();
  vi.stubGlobal("window", undefined);
  expect(brokeredPreviewStorage()).toBeUndefined();
  expect(f.requests).toEqual([]);
});

it("does not start a broker for an untrusted embedder host or an unframed preview", () => {
  const f = fixture({ host: "untrusted.invalid" });
  expect(f.adapter()).toBe(f.storage);
  expect(f.requests).toEqual([]);
  const unframed = fixture({ framed: false });
  expect(unframed.adapter()).toBe(unframed.storage);
  expect(unframed.requests).toEqual([]);
});

it("uses only the trusted editor and host-bound project for a normal broker session", async () => {
  const f = fixture();
  const adapter = f.adapter();
  expect(await adapter.getItem("session")).toBe("fixture-editor-session");
  expect(f.values.get("session")).toBe("fixture-editor-session");
  await adapter.setItem("session", "fixture-next-session");
  expect(f.values.get("session")).toBe("fixture-next-session");
  await adapter.removeItem("session");
  expect(f.values.has("session")).toBe(false);
  expect(f.requests.every((r) => r.origin === EDITOR && r.message.projectId === PROJECT)).toBe(
    true,
  );
  expect(f.listeners.size).toBe(0);
});

it("does not resurrect a readable old session when logout deletion fails and the broker goes silent", async () => {
  const f = fixture({ removeBlocked: true });
  f.values.set("session", "fixture-old-session");
  f.setGetReply("");
  const adapter = f.adapter();
  expect(await adapter.getItem("session")).toBeNull();
  expect(f.values.get("session")).toBe("fixture-old-session");
  f.silence();
  expect(await finishTimeout(adapter.getItem("session"))).toBeNull();
  expect(f.listeners.size).toBe(0);
});

it("keeps an explicit remove as a tombstone even when storage and broker are unavailable", async () => {
  const f = fixture({ removeBlocked: true });
  f.values.set("session", "fixture-old-session");
  f.silence();
  const adapter = f.adapter();
  await finishTimeout(adapter.removeItem("session"));
  expect(f.requests[0].message.value).toBe("fixture-old-session");
  expect(await finishTimeout(adapter.getItem("session"))).toBeNull();
});

it("retains a legitimate new session when quota prevents replacing the old local value", async () => {
  const f = fixture({ quota: true });
  f.values.set("session", "fixture-old-session");
  const adapter = f.adapter();
  await adapter.setItem("session", "fixture-new-session");
  f.silence();
  expect(await finishTimeout(adapter.getItem("session"))).toBe("fixture-new-session");
  expect(f.values.get("session")).toBe("fixture-old-session");
});

it("retains the broker's authoritative replacement if local persistence fails", async () => {
  const f = fixture({ quota: true });
  f.values.set("session", "fixture-old-session");
  f.setGetReply("fixture-authoritative-session");
  const adapter = f.adapter();
  expect(await adapter.getItem("session")).toBe("fixture-authoritative-session");
  f.silence();
  expect(await finishTimeout(adapter.getItem("session"))).toBe("fixture-authoritative-session");
});

it("persists a trusted broker refresh when the older readable local session has not changed", async () => {
  const f = fixture();
  f.values.set("session", "fixture-old-session");
  f.setGetReply("fixture-refreshed-session");
  const adapter = f.adapter();
  expect(await adapter.getItem("session")).toBe("fixture-refreshed-session");
  expect(f.values.get("session")).toBe("fixture-refreshed-session");
  f.silence();
  // A new tab/adapter must restore the refreshed value, not the stale local one.
  expect(await finishTimeout(f.adapter().getItem("session"))).toBe("fixture-refreshed-session");
});

it("preserves a new-tab broker seed in memory when empty local storage is at quota", async () => {
  const f = fixture({ quota: true });
  const adapter = f.adapter();
  expect(await adapter.getItem("session")).toBe("fixture-editor-session");
  expect(f.storage.setItem).toHaveBeenCalledWith("session", "fixture-editor-session");
  expect(f.values.has("session")).toBe(false);
  f.silence();
  expect(await finishTimeout(adapter.getItem("session"))).toBe("fixture-editor-session");
});

it("keeps a blocked-storage session only inside its adapter and does not read unrelated keys", async () => {
  const f = fixture({ blocked: true });
  const adapter = f.adapter();
  expect(await adapter.getItem("one")).toBe("fixture-editor-session");
  f.silence();
  expect(await finishTimeout(adapter.getItem("one"))).toBe("fixture-editor-session");
  expect(await finishTimeout(adapter.getItem("two"))).toBeNull();
  expect(await finishTimeout(f.adapter().getItem("one"))).toBeNull();
});

it("does not mistake an old session becoming readable again for an authorized new write", async () => {
  const options = { blocked: true };
  const f = fixture(options);
  f.values.set("session", "fixture-old-session");
  f.setGetReply("");
  const adapter = f.adapter();
  expect(await adapter.getItem("session")).toBeNull();
  options.blocked = false;
  f.silence();
  expect(await finishTimeout(adapter.getItem("session"))).toBeNull();
  expect(f.values.get("session")).toBe("fixture-old-session");
});

it("isolates logout tombstones per key and allows a later legitimate set", async () => {
  const f = fixture({ removeBlocked: true, quota: true });
  f.values.set("one", "fixture-old-one");
  f.values.set("two", "fixture-two");
  f.setGetReply("");
  const adapter = f.adapter();
  expect(await adapter.getItem("one")).toBeNull();
  await adapter.setItem("one", "fixture-new-one");
  f.silence();
  expect(await finishTimeout(adapter.getItem("one"))).toBe("fixture-new-one");
  expect(await finishTimeout(adapter.getItem("two"))).toBe("fixture-two");
});

it("does not let an older get reply erase a newer explicit set", async () => {
  const f = fixture({ quota: true, removeBlocked: true });
  f.values.set("session", "fixture-old-session");
  f.silence();
  const adapter = f.adapter();
  const oldGet = adapter.getItem("session");
  const newSet = adapter.setItem("session", "fixture-new-session");
  f.reply(f.requests[1].message, "fixture-new-session");
  await newSet;
  f.reply(f.requests[0].message, "");
  expect(await oldGet).toBe("fixture-new-session");
  expect(await finishTimeout(adapter.getItem("session"))).toBe("fixture-new-session");
});

it("does not let an older set acknowledgement restore a session after an explicit remove", async () => {
  const f = fixture({ quota: true, removeBlocked: true });
  f.silence();
  const adapter = f.adapter();
  const pendingSet = adapter.setItem("session", "fixture-old-session");
  const remove = adapter.removeItem("session");
  f.reply(f.requests[1].message, "");
  await remove;
  f.reply(f.requests[0].message, "fixture-old-session");
  await pendingSet;
  expect(await finishTimeout(adapter.getItem("session"))).toBeNull();
});

it("preserves a newer local write from another browser context while an old get is pending", async () => {
  const f = fixture();
  f.values.set("session", "fixture-old-session");
  f.silence();
  const adapter = f.adapter();
  const pending = adapter.getItem("session");
  f.values.set("session", "fixture-other-context-session");
  f.reply(f.requests[0].message, "");
  expect(await pending).toBe("fixture-other-context-session");
  expect(f.values.get("session")).toBe("fixture-other-context-session");
});

it("clears an obsolete in-memory fallback when another context persists a new value", async () => {
  const f = fixture({ removeBlocked: true });
  f.values.set("session", "fixture-old-session");
  f.setGetReply("");
  const adapter = f.adapter();
  expect(await adapter.getItem("session")).toBeNull();
  f.values.set("session", "fixture-other-context-session");
  f.silence();
  expect(await finishTimeout(adapter.getItem("session"))).toBe("fixture-other-context-session");
});

it("does not trust an unapproved origin, wrong request id or unsuccessful broker reply", async () => {
  const f = fixture();
  f.values.set("session", "fixture-local-session");
  f.silence();
  const adapter = f.adapter();
  const pending = adapter.getItem("session");
  const request = f.requests[0].message;
  f.reply(request, "fixture-forged-session", "https://untrusted.invalid");
  f.reply({ ...request, requestId: "different-request" }, "fixture-forged-session");
  f.reply(request, "", EDITOR, false);
  expect(await pending).toBe("fixture-local-session");
  expect(f.values.get("session")).toBe("fixture-local-session");
});
