import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { protectAdminBusinessData } from "./user-data-context.server";

// Cliente do SDK real, com transporte em memória e origem reservada para teste.
function fixture() {
  let open: boolean | null = true;
  const calls: string[] = [];
  const transport = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(input instanceof Request ? input.url : input.toString()).pathname;
    const method = init?.method ?? "GET";
    if (path === "/rest/v1/rpc/migration_p2_gate") {
      calls.push("gate");
      return Response.json(open, { status: open === null ? 503 : 200 });
    }
    calls.push(method + " " + path);
    if (path === "/storage/v1/object/isolated/example.txt") {
      return Response.json({ Key: "isolated/example.txt", Id: "synthetic" });
    }
    if (path === "/auth/v1/admin/users")
      return Response.json({ id: "synthetic", aud: "authenticated" });
    return Response.json({ error: "unexpected" }, { status: 400 });
  });
  const client = createClient("https://offline.invalid", "fixture", {
    global: { fetch: transport },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return {
    service: protectAdminBusinessData(client),
    calls,
    set: (next: boolean | null) => {
      open = next;
    },
  };
}

describe("server maintenance at final dispatch", () => {
  it("retains normal SDK writes, checks again on a cached bucket, and permits reopening", async () => {
    const f = fixture(),
      bucket = f.service.storage.from("isolated");
    f.set(false);
    await expect(bucket.upload("example.txt", "fake")).rejects.toThrow(/manuten/);
    expect(f.calls).toEqual(["gate"]);
    f.set(true);
    const result = await bucket.upload("example.txt", "fake");
    expect(result.error).toBeNull();
    expect(f.calls).toEqual(["gate", "gate", "POST /storage/v1/object/isolated/example.txt"]);
    f.set(false);
    await expect(bucket.remove(["example.txt"])).rejects.toThrow(/manuten/);
    expect(f.calls.at(-1)).toBe("gate");
  });
  it("blocks alternate upload and copy operations when the gate is unavailable", async () => {
    const f = fixture(),
      bucket = f.service.storage.from("isolated");
    f.set(null);
    await expect(bucket.createSignedUploadUrl("example.txt")).rejects.toThrow(/manuten/);
    await expect(bucket.uploadToSignedUrl("example.txt", "dummy", "fake")).rejects.toThrow(
      /manuten/,
    );
    await expect(bucket.update("example.txt", "fake")).rejects.toThrow(/manuten/);
    await expect(bucket.copy("example.txt", "other")).rejects.toThrow(/manuten/);
    await expect(bucket.move("example.txt", "other")).rejects.toThrow(/manuten/);
    expect(f.calls).toEqual(Array(5).fill("gate"));
  });
  it("does not intercept read links or revoke a user's ability to end a session", async () => {
    const f = fixture();
    f.set(false);
    await f.service.storage.from("isolated").createSignedUrl("example.txt", 30);
    await f.service.auth.admin.signOut("not-a-token", "local");
    expect(f.calls).toEqual([
      "POST /storage/v1/object/sign/isolated/example.txt",
      "POST /auth/v1/logout",
    ]);
  });
  it("rejects administrative mutations before the SDK can send a request", async () => {
    const f = fixture(),
      a = f.service.auth.admin;
    f.set(false);
    await expect(a.createUser({ email: "nobody@example.invalid" })).rejects.toThrow(/indispon/);
    await expect(a.updateUserById("fake", {})).rejects.toThrow(/indispon/);
    await expect(a.deleteUser("fake")).rejects.toThrow(/indispon/);
    await expect(a.inviteUserByEmail("nobody@example.invalid")).rejects.toThrow(/indispon/);
    await expect(
      a.generateLink({ type: "magiclink", email: "nobody@example.invalid" }),
    ).rejects.toThrow(/indispon/);
    expect(f.calls).toEqual(Array(5).fill("gate"));
    f.set(true);
    const result = await a.createUser({ email: "nobody@example.invalid" });
    expect(result.error).toBeNull();
    expect(f.calls.slice(-2)).toEqual(["gate", "POST /auth/v1/admin/users"]);
  });
});
