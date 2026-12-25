import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildUploadForm, readUploadForm, SERVER_UPLOAD_MAX_BYTES } from "./upload-form";

// Arquivos fictícios; nada é enviado a lugar algum.
const Meta = z.object({ filename: z.string().min(1) });
const file = (size: number, type = "text/plain") =>
  new File([new Uint8Array(size)], "nota.txt", { type });

describe("upload form sent to the server", () => {
  it("carries a fresh id per attempt, the content digest and the measured file", async () => {
    const a = await buildUploadForm(file(10), { filename: "nota.txt" });
    const b = await buildUploadForm(file(10), { filename: "nota.txt" });
    expect(a.get("upload_id")).not.toBe(b.get("upload_id"));
    expect(a.get("sha256")).toBe(b.get("sha256"));
    const read = readUploadForm(a, Meta, 100);
    expect(read.meta).toEqual({ filename: "nota.txt" });
    expect(read.file.size).toBe(10);
    expect(read.uploadId).toMatch(/^[0-9a-f-]{36}$/);
    expect(read.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses anything that is not a complete server upload", async () => {
    expect(() => readUploadForm({ filename: "x" }, Meta, 100)).toThrow("inválido");
    const noFile = await buildUploadForm(file(10), { filename: "nota.txt" });
    noFile.delete("file");
    expect(() => readUploadForm(noFile, Meta, 100)).toThrow("Nenhum arquivo");
    const badId = await buildUploadForm(file(10), { filename: "nota.txt" });
    badId.set("upload_id", "1");
    expect(() => readUploadForm(badId, Meta, 100)).toThrow("Identificador");
    const noDigest = await buildUploadForm(file(10), { filename: "nota.txt" });
    noDigest.delete("sha256");
    expect(() => readUploadForm(noDigest, Meta, 100)).toThrow("integridade");
    const badMeta = await buildUploadForm(file(10), { outra: 1 });
    expect(() => readUploadForm(badMeta, Meta, 100)).toThrow();
  });

  it("enforces the flow limit and the server ceiling on the real size", async () => {
    const big = await buildUploadForm(file(101), { filename: "nota.txt" });
    expect(() => readUploadForm(big, Meta, 100)).toThrow("acima de");
    const empty = await buildUploadForm(file(0), { filename: "nota.txt" });
    expect(() => readUploadForm(empty, Meta, 100)).toThrow("vazio");
    const huge = await buildUploadForm(file(SERVER_UPLOAD_MAX_BYTES + 1), { filename: "nota.txt" });
    expect(() => readUploadForm(huge, Meta, Number.MAX_SAFE_INTEGER)).toThrow("acima de 20 MB");
  });
});
