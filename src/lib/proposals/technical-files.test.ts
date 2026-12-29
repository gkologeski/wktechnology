import { expect, it } from "vitest";
import { zipSync } from "fflate";
import { verifyTechnicalFiles } from "./technical-files.server";
const pdf = { name: "Escopo.pdf", base64: Buffer.from("%PDF-1.5\n%%EOF").toString("base64") };
const office = (name: string, path: string) => ({
  name,
  base64: Buffer.from(
    zipSync({ "[Content_Types].xml": new Uint8Array(4), [path]: new Uint8Array(10) }),
  ).toString("base64"),
});
it("preserves the accepted order, name and bytes of all formats", () => {
  const vars = {
    technical_files: [
      pdf,
      office("Escopo.docx", "word/document.xml"),
      office("Marcos.xlsx", "xl/workbook.xml"),
    ],
  };
  const { manifest } = verifyTechnicalFiles(vars);
  expect(verifyTechnicalFiles(vars, manifest).files).toEqual(vars.technical_files);
  for (const mutation of [
    [],
    [...vars.technical_files].reverse(),
    [{ ...pdf, name: "outro.pdf" }, ...vars.technical_files.slice(1)],
    [
      { ...pdf, base64: Buffer.from("%PDF-1.4\n%%EOF").toString("base64") },
      ...vars.technical_files.slice(1),
    ],
  ])
    expect(() => verifyTechnicalFiles({ technical_files: mutation }, manifest)).toThrow();
});
it("rejects duplicates, path names, wrong content, macros and legacy binary files", () => {
  for (const technical_files of [
    [pdf, pdf],
    [{ ...pdf, name: "../x.pdf" }],
    [{ ...pdf, name: "x.xlsx" }],
    [office("x.docx", "word/vbaProject.bin")],
    [{ ...pdf, name: "x.xls" }],
  ])
    expect(() => verifyTechnicalFiles({ technical_files })).toThrow();
  expect(verifyTechnicalFiles(null, []).files).toEqual([]);
});
