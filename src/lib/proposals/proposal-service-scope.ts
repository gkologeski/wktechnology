import { z } from "zod";
import {
  GENERAL_SCOPE_FIELDS,
  SERVICE_TYPE_FIELDS,
  detectContractingModality,
  type GuidedFieldDef,
  type ProposalScopeBrief,
} from "./proposal-scope-catalog";

export const SERVICE_FAMILIES = [
  "consultoria",
  "fabrica_software",
  "outsourcing",
  "squad",
  "hunting",
  "ia_governanca",
  "suporte",
  "implantacao",
  "personalizado",
] as const;
export type ServiceFamily = (typeof SERVICE_FAMILIES)[number];
const field = (key: string, label: string, placeholder: string): GuidedFieldDef => ({
  key,
  label,
  placeholder,
  multiline: true,
});

export const SERVICE_SCOPE_META: Record<ServiceFamily, { label: string; shortDesc: string }> = {
  consultoria: {
    label: "Consultoria Técnica",
    shortDesc: "Metodologia, atividades e participação do cliente",
  },
  fabrica_software: {
    label: "Fábrica de Software",
    shortDesc: "Funcionalidades, marcos, esforço e aceite",
  },
  outsourcing: {
    label: "Outsourcing de TI",
    shortDesc: "Perfil, senioridade, quantidade, carga horária e substituição",
  },
  squad: { label: "Alocação de Squad", shortDesc: "Composição, capacidade, ritos e continuidade" },
  hunting: { label: "Hunting de TI", shortDesc: "Perfil, seleção, prazos e reposição" },
  ia_governanca: {
    label: "Engenharia de IA & Governança",
    shortDesc: "Caso de uso, dados, avaliação e segurança",
  },
  suporte: { label: "Suporte e sustentação", shortDesc: "Sistemas, cobertura, canais e SLA" },
  implantacao: {
    label: "Implantação e integração",
    shortDesc: "Ambientes, migração, treinamento e entrada em produção",
  },
  personalizado: {
    label: "Outro serviço",
    shortDesc: "Atividades, entregáveis e regras específicas",
  },
};

export const SERVICE_SCOPE_FIELDS: Record<ServiceFamily, readonly GuidedFieldDef[]> = {
  consultoria: [
    field(
      "methodology",
      "Metodologia e abordagem",
      "Diagnóstico, sessões técnicas e acompanhamento das decisões.",
    ),
    field(
      "activities",
      "Atividades e horas previstas",
      "Descreva as atividades e as horas previstas para esta venda.",
    ),
    field(
      "participation",
      "Participação do cliente",
      "Ponto focal, acessos e validação dos entregáveis.",
    ),
  ],
  fabrica_software: [
    field("features", "Funcionalidades e solução", "Funcionalidades e integrações acordadas."),
    field(
      "milestones",
      "Entregáveis e marcos",
      "Especificação, desenvolvimento, homologação e documentação.",
    ),
    field(
      "effort",
      "Estimativa de esforço e equipe",
      "Esforço e composição previstos para esta venda.",
    ),
    field(
      "acceptance",
      "Critérios de aceite",
      "Critérios verificáveis e evidências de testes por entrega.",
    ),
    field(
      "changes",
      "Mudanças de escopo",
      "Avaliação e formalização antes de incluir novas entregas.",
    ),
  ],
  outsourcing: [
    field("profile", "Perfil profissional", "Desenvolvedor Full Stack."),
    field("seniority", "Senioridade", "Nível de experiência necessário."),
    field(
      "headcount",
      "Quantidade de profissionais",
      "Quantidade de profissionais para este item.",
    ),
    field("workload", "Carga horária", "Horas e período de dedicação."),
    field("workmodel", "Modelo de atuação", "Presencial, híbrido ou remoto e ritos da equipe."),
    field(
      "replacement",
      "Regras de substituição",
      "Perfil equivalente e prazo acordado entre as partes.",
    ),
  ],
  squad: [
    field("composition", "Composição e papéis", "Desenvolvimento, qualidade e liderança técnica."),
    field("capacity", "Dedicação e capacidade", "Dedicação e capacidade acordadas por ciclo."),
    field(
      "rituals",
      "Ritos e acompanhamento",
      "Planejamento, acompanhamento e demonstração de resultados.",
    ),
    field(
      "replacement",
      "Continuidade e substituição",
      "Transição documentada e manutenção dos perfis acordados.",
    ),
  ],
  hunting: [
    field("profile", "Perfil e requisitos", "Perfil, senioridade e requisitos da posição."),
    field(
      "selection",
      "Critérios e etapas de seleção",
      "Triagem, entrevistas e apresentação de candidatos.",
    ),
    field(
      "deadlines",
      "Prazos e participação do cliente",
      "Prazos por etapa e devolutivas do responsável.",
    ),
    field(
      "replacement",
      "Condições de reposição",
      "Condições específicas da proposta e do contrato.",
    ),
  ],
  ia_governanca: [
    field("goal", "Objetivo e caso de uso", "Resultado esperado e problema a resolver."),
    field("data", "Dados, acessos e limites", "Fontes autorizadas, qualidade e restrições de uso."),
    field(
      "evaluation",
      "Avaliação e critérios de sucesso",
      "Métricas, conjunto de avaliação e critérios de aceite.",
    ),
    field("security", "Segurança e governança", "Acesso, rastreabilidade e revisão humana."),
    field(
      "deliverables",
      "Entregáveis e sustentação",
      "Solução, avaliação, documentação e acompanhamento.",
    ),
  ],
  suporte: SERVICE_TYPE_FIELDS.suporte,
  implantacao: SERVICE_TYPE_FIELDS.implantacao,
  personalizado: SERVICE_TYPE_FIELDS.personalizado,
};

export const GENERAL_SERVICE_SCOPE_FIELDS: readonly GuidedFieldDef[] = [
  GENERAL_SCOPE_FIELDS[0]!,
  GENERAL_SCOPE_FIELDS[1]!,
  field(
    "deliverables",
    "Entregáveis gerais",
    "Resultados e documentos que fazem parte da proposta.",
  ),
  field(
    "acceptance",
    "Critérios gerais de aceite",
    "Como o cliente verificará a conclusão do escopo.",
  ),
  ...GENERAL_SCOPE_FIELDS.slice(2),
];
const text = z.string().max(4000).default("");
const generalSchema = z
  .object({
    objective: text,
    expected_result: text,
    deliverables: text,
    acceptance: text,
    timeline: text,
    client_responsibilities: text,
    general_exclusions: text,
  })
  .strict();

export const scopeServiceItemSchema = z
  .object({
    id: z.string().uuid(),
    origin: z.enum(["item", "manual"]),
    service_catalog_id: z.string().uuid().nullable(),
    name: z.string().min(1).max(240),
    serviceType: z.enum(SERVICE_FAMILIES),
    modality: z.enum(["fixed_price", "hourly", "monthly"]),
    answers: z.record(z.string().max(64), z.string().max(4000)),
    freeNotes: z.string().max(6000).default(""),
    modalityNotes: text,
  })
  .strict()
  .superRefine((item, ctx) => {
    const allowed = new Set(SERVICE_SCOPE_FIELDS[item.serviceType].map((f) => f.key));
    for (const key of Object.keys(item.answers)) {
      if (!allowed.has(key))
        ctx.addIssue({
          code: "custom",
          path: ["answers", key],
          message: "Campo não pertence ao serviço selecionado.",
        });
    }
    if (item.origin === "manual" && item.service_catalog_id !== null)
      ctx.addIssue({
        code: "custom",
        path: ["service_catalog_id"],
        message: "Escopo manual não cria vínculo de catálogo.",
      });
  });
export type ScopeServiceItem = z.infer<typeof scopeServiceItemSchema>;
export const proposalServiceScopeSchema = z
  .object({
    version: z.literal(2),
    general: generalSchema,
    services: z.array(scopeServiceItemSchema).max(100),
    archivedServices: z.array(scopeServiceItemSchema).max(1000),
  })
  .strict()
  .superRefine((scope, ctx) => {
    const ids = [...scope.services, ...scope.archivedServices].map((item) => item.id);
    if (new Set(ids).size !== ids.length)
      ctx.addIssue({
        code: "custom",
        path: ["services"],
        message: "Cada item deve ter um único escopo.",
      });
    const active = JSON.stringify({ general: scope.general, services: scope.services });
    const characters =
      Object.values(scope.general).reduce((sum, value) => sum + value.length, 0) +
      scope.services.reduce(
        (sum, item) =>
          sum +
          item.name.length +
          item.freeNotes.length +
          item.modalityNotes.length +
          Object.values(item.answers).reduce((count, value) => count + value.length, 0),
        0,
      );
    if (new TextEncoder().encode(active).length > 131072 || characters > 80000)
      ctx.addIssue({
        code: "custom",
        path: ["services"],
        message: "Escopo ativo excede o limite de conteúdo.",
      });
    if (new TextEncoder().encode(JSON.stringify(scope)).length > 1048576)
      ctx.addIssue({ code: "custom", message: "Histórico do escopo excede o limite de 1 MB." });
  });
export type ProposalServiceScope = z.infer<typeof proposalServiceScopeSchema>;

export function parseProposalServiceScope(raw: unknown): ProposalServiceScope | null {
  const parsed = proposalServiceScopeSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Explicit projection: archived items and commercial metadata never enter the document. */
export function toPublicServiceScope(scope: ProposalServiceScope): ProposalServiceScope {
  return proposalServiceScopeSchema.parse({ ...scope, archivedServices: [] });
}

export function detectServiceFamily(name: string, code = ""): ServiceFamily {
  const hay = `${name} ${code}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[_-]/g, " ");
  if (/\bsquad\b/.test(hay)) return "squad";
  if (/\bhunting\b|recrutamento|selecao/.test(hay)) return "hunting";
  if (/\bia\b|inteligencia artificial|governanca|machine learning/.test(hay))
    return "ia_governanca";
  if (/outsourcing|alocacao|body\s?shop/.test(hay)) return "outsourcing";
  if (/fabrica|software|desenvolvimento|aplicativo/.test(hay)) return "fabrica_software";
  if (/suporte|sustentacao|help\s?desk|manutencao/.test(hay)) return "suporte";
  if (/implantacao|integracao|migracao|onboarding/.test(hay)) return "implantacao";
  if (/consultoria|assessoria|diagnostico|auditoria|pacote.*horas/.test(hay)) return "consultoria";
  return "personalizado";
}

export type ServiceScopeSourceItem = {
  id: string;
  name: string;
  billing?: string;
  service_catalog_id?: string | null;
  service_catalog_name?: string | null;
  service_catalog_code?: string | null;
};

/** Matches line identity, never a catalogue ID or a label (both may repeat). */
export function buildInitialServiceScope(
  items: readonly ServiceScopeSourceItem[],
  saved?: ProposalServiceScope | null,
  legacy?: ProposalScopeBrief | null,
): ProposalServiceScope {
  const general = generalSchema.parse(
    saved?.general ??
      Object.fromEntries(
        GENERAL_SERVICE_SCOPE_FIELDS.map((f) => [f.key, legacy?.general[f.key] ?? ""]),
      ),
  );
  const previous = [...(saved?.services ?? []), ...(saved?.archivedServices ?? [])];
  const ids = new Set(items.map((item) => item.id));
  const services = items.length
    ? items.map((item) => {
        const prior = previous.find((service) => service.id === item.id);
        if (prior)
          return {
            ...prior,
            origin: "item" as const,
            name: item.name,
            service_catalog_id: item.service_catalog_id ?? null,
          };
        const old = legacy?.services.find((service) => service.id === item.id);
        const family = detectServiceFamily(
          item.service_catalog_name ?? item.name,
          item.service_catalog_code ?? "",
        );
        const aliases: Record<string, string> =
          family === "consultoria"
            ? {
                methodology: "methodology",
                activities: "activities_hours",
                participation: "client_participation",
              }
            : family === "fabrica_software"
              ? {
                  features: "features",
                  milestones: "deliverables",
                  effort: "effort_estimate",
                  acceptance: "acceptance_criteria",
                  changes: "change_management",
                }
              : family === "outsourcing"
                ? {
                    profile: "profile_seniority",
                    headcount: "headcount_hours",
                    workmodel: "work_model",
                    replacement: "replacement_rules",
                  }
                : {};
        const answers = Object.fromEntries(
          SERVICE_SCOPE_FIELDS[family].map((f) => [
            f.key,
            old?.answers[aliases[f.key] ?? f.key] ?? "",
          ]),
        );
        // Legacy billing and rate_and_timesheet are deliberately never copied to technical fields.
        return {
          id: item.id,
          origin: "item" as const,
          service_catalog_id: item.service_catalog_id ?? null,
          name: item.name,
          serviceType: family,
          modality: old?.modality ?? detectContractingModality(item.name, item.billing),
          answers,
          freeNotes: old?.freeNotes ?? "",
          modalityNotes: "",
        };
      })
    : (saved?.services.filter((service) => service.origin === "manual") ?? []);
  const active = new Set(services.map((service) => service.id));
  const archivedServices = previous.filter(
    (service) => !active.has(service.id) && !ids.has(service.id),
  );
  return proposalServiceScopeSchema.parse({ version: 2, general, services, archivedServices });
}

export function hasServiceScopeInput(scope: ProposalServiceScope): boolean {
  return (
    Object.values(scope.general).some((value) => value.trim()) ||
    scope.services.some(
      (service) =>
        Object.values(service.answers).some((value) => value.trim()) ||
        service.freeNotes.trim() ||
        service.modalityNotes.trim(),
    )
  );
}

export function serviceScopeSections(
  scope: ProposalServiceScope,
): Array<{ title: string; content: string }> {
  const sections: Array<{ title: string; content: string }> = [];
  for (const f of GENERAL_SERVICE_SCOPE_FIELDS) {
    const value = scope.general[f.key as keyof ProposalServiceScope["general"]];
    if (value.trim()) sections.push({ title: f.label, content: value });
  }
  for (const service of scope.services) {
    const fields = SERVICE_SCOPE_FIELDS[service.serviceType]
      .filter((f) => service.answers[f.key]?.trim())
      .map((f) => `${f.label}\n${service.answers[f.key]}`);
    if (service.freeNotes.trim()) fields.push(`Informações complementares\n${service.freeNotes}`);
    if (service.modalityNotes.trim()) fields.push(`Regras de execução\n${service.modalityNotes}`);
    if (fields.length) sections.push({ title: service.name, content: fields.join("\n\n") });
  }
  return sections;
}

/** Read-only access to prior technical answers that have no exact v2 equivalent. */
export function legacyScopeTechnicalSections(
  brief: ProposalScopeBrief,
): Array<{ title: string; content: string }> {
  const sections: Array<{ title: string; content: string }> = [];
  for (const field of GENERAL_SERVICE_SCOPE_FIELDS) {
    const value = brief.general[field.key]?.trim();
    if (value) sections.push({ title: field.label, content: value });
  }
  for (const service of brief.services) {
    const parts = SERVICE_TYPE_FIELDS[service.serviceType]
      .filter((field) => field.key !== "rate_and_timesheet" && service.answers[field.key]?.trim())
      .map((field) => `${field.label}\n${service.answers[field.key]}`);
    if (service.freeNotes.trim()) parts.push(service.freeNotes);
    if (parts.length) sections.push({ title: service.name, content: parts.join("\n\n") });
  }
  return sections;
}
