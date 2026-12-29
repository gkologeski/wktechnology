import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { readTechnicalFiles } from "./technical-files";

export function verifyTechnicalFiles(variables: unknown, sealed?: unknown) {
  const files = readTechnicalFiles(variables);
  const manifest = files.map(({ name, base64 }) => {
    const bytes = Buffer.from(base64, "base64");
    const invalid = () => {
      throw new Error("Documento técnico inválido ou incompatível com a extensão.");
    };
    if (bytes.toString("base64") !== base64) invalid();
    if (/\.pdf$/i.test(name)) {
      if (bytes.subarray(0, 5).toString() !== "%PDF-" || !bytes.subarray(-1024).includes("%%EOF"))
        invalid();
    } else {
      const required = /\.docx$/i.test(name) ? "word/document.xml" : "xl/workbook.xml";
      const entries = new Set<string>();
      let expanded = 0;
      if (bytes.readUInt32LE(0) !== 0x04034b50) invalid();
      unzipSync(bytes, {
        filter: (file) => {
          expanded += file.originalSize;
          if (
            entries.has(file.name) ||
            entries.size >= 5000 ||
            expanded > 100 * 1024 * 1024 ||
            /vbaProject\.bin$|(^|\/)\.\.(\/|$)/i.test(file.name)
          )
            invalid();
          entries.add(file.name);
          return false;
        },
      });
      if (!entries.has(required) || !entries.has("[Content_Types].xml")) invalid();
    }
    return { name, sha256: createHash("sha256").update(bytes).digest("hex") };
  });
  if (
    sealed !== undefined &&
    (!Array.isArray(sealed) ||
      sealed.length !== manifest.length ||
      manifest.some((m, i) => sealed[i]?.name !== m.name || sealed[i]?.sha256 !== m.sha256))
  )
    throw new Error("Anexos divergentes da versão preservada.");
  return { files, manifest };
}
