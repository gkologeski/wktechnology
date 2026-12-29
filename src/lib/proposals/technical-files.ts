import { z } from "zod";
export const maxTechnicalBytes = 6 * 1024 * 1024;
export const technicalFiles = z
  .array(
    z
      .object({
        name: z
          .string()
          .min(5)
          .max(150)
          .regex(/^[^<>:"/\\|?*\p{Cc}\u202a-\u202e\u2066-\u2069]+\.(pdf|docx|xlsx)$/iu),
        base64: z
          .string()
          .min(8)
          .max((maxTechnicalBytes * 4) / 3)
          .regex(/^[A-Za-z0-9+/]+={0,2}$/),
      })
      .strict(),
  )
  .max(8)
  .superRefine((files, ctx) => {
    const names = new Set(files.map((f) => f.name.trim().toLowerCase()));
    if (
      names.size !== files.length ||
      files.reduce((n, f) => n + f.base64.length, 0) > (maxTechnicalBytes * 4) / 3
    )
      ctx.addIssue({ code: "custom", message: "Use nomes distintos e até 6 MB no total." });
  });
export type TechnicalFile = z.infer<typeof technicalFiles>[number];
export function readTechnicalFiles(variables: unknown) {
  return technicalFiles.parse(
    (variables as { technical_files?: unknown } | null)?.technical_files ?? [],
  );
}
