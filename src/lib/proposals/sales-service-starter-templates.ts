import {
  createDefaultMaster,
  parseVisualDesign,
  VisualBrandKitSchema,
  type VisualBrandKit,
  type VisualDesign,
  type VisualElement,
  type VisualElementStyle,
  type VisualPage,
} from "./visual-design";

type EditorialCard = { title: string; body: string };
type EditorialSection = {
  label: string;
  title: string;
  introduction: string;
  cards: readonly EditorialCard[];
  note: string;
};
type SalesServiceEditorial = {
  key: "factory" | "outsourcing";
  service: string;
  headline: string;
  summary: string;
  pillars: string;
  sections: readonly EditorialSection[];
};

// Editorial guidance only. Quantities, dates, scope and negotiated conditions are
// composed from the sale's own structured scope by composeProposalServiceScope.
// Neither starter reads a contract, supplier document, project or purchase price.
const FACTORY: SalesServiceEditorial = {
  key: "factory",
  service: "Fábrica de Software",
  headline: "Software para\nevoluir o negócio",
  summary:
    "Desenvolvimento orientado à necessidade de {{company.name}}, com funcionalidades, entregas e critérios de aceite definidos para esta proposta.",
  pillars: "SOLUÇÃO + ENTREGAS + ACEITE",
  sections: [
    {
      label: "Solução e escopo",
      title: "Do objetivo à solução",
      introduction:
        "O escopo técnico por item detalha a solução proposta para {{counterparty.name}}. Confira as funcionalidades, os limites e as dependências antes da aprovação.",
      cards: [
        {
          title: "Contexto e resultado",
          body: "Necessidade de negócio, usuários envolvidos e resultados esperados orientam a definição da solução.",
        },
        {
          title: "Funcionalidades",
          body: "Funcionalidades, integrações e entregáveis incluídos estão descritos no escopo específico deste serviço.",
        },
        {
          title: "Limites da entrega",
          body: "Exclusões e premissas deixam claro o que está contemplado e o que depende de contratação complementar.",
        },
        {
          title: "Dependências",
          body: "Acessos, informações, ambientes e decisões necessários são combinados com os responsáveis do cliente.",
        },
      ],
      note: "O detalhamento específico do projeto está nas páginas de escopo técnico desta proposta.",
    },
    {
      label: "Abordagem e execução",
      title: "Uma execução acompanhada",
      introduction:
        "A organização do trabalho acompanha a modalidade, as entregas e os pontos de validação acordados no escopo técnico.",
      cards: [
        {
          title: "Alinhar",
          body: "Conferir objetivos, premissas, participantes e critérios de aceite antes de organizar a execução.",
        },
        {
          title: "Desenvolver",
          body: "Construir as funcionalidades e integrações incluídas, considerando as dependências do projeto.",
        },
        {
          title: "Verificar",
          body: "Realizar as verificações previstas e preparar as evidências necessárias à avaliação das entregas.",
        },
        {
          title: "Apresentar",
          body: "Apresentar os resultados nos pontos de acompanhamento e registrar as decisões e os próximos passos.",
        },
      ],
      note: "A cadência de trabalho e as datas são detalhadas no escopo técnico específico deste projeto.",
    },
    {
      label: "Entregas e aceite",
      title: "Entregas verificáveis",
      introduction:
        "Cada entrega deve ser conferida pelos critérios e pelo procedimento expressamente acordados. O escopo define o conteúdo e os responsáveis pela validação.",
      cards: [
        {
          title: "Marcos identificados",
          body: "Cada marco reúne o resultado esperado, suas dependências e as informações necessárias à avaliação.",
        },
        {
          title: "Critérios de aceite",
          body: "Critérios verificáveis orientam a homologação e o registro da manifestação do responsável indicado.",
        },
        {
          title: "Evidências e materiais",
          body: "Código, documentação e evidências de testes são entregues conforme o escopo de cada item.",
        },
        {
          title: "Mudanças de escopo",
          body: "Novas necessidades são avaliadas quanto ao impacto em entregas, esforço, valores e prazos antes da aprovação.",
        },
      ],
      note: "O aceite segue a manifestação expressa e os critérios previstos para cada entrega.",
    },
    {
      label: "Cronograma e responsabilidades",
      title: "Prazos e participação",
      introduction:
        "O cronograma da venda é definido para as entregas deste cliente, considerando esforço, equipe, dependências e disponibilidade dos participantes.",
      cards: [
        {
          title: "Planejamento",
          body: "Início, duração, marcos e esforço previsto constam no escopo técnico e nas condições específicas da proposta.",
        },
        {
          title: "Equipe e execução",
          body: "A composição da equipe e as atividades previstas acompanham a modalidade e os resultados acordados.",
        },
        {
          title: "Participação do cliente",
          body: "O cliente indica os pontos focais e disponibiliza os acessos, dados e validações previstos no escopo.",
        },
        {
          title: "Acompanhamento",
          body: "Impedimentos e mudanças são registrados e avaliados com seus impactos, sem alterar compromissos automaticamente.",
        },
      ],
      note: "Datas, critérios de liberação e eventuais condições de suporte devem estar expressos na negociação.",
    },
  ],
};

const OUTSOURCING: SalesServiceEditorial = {
  key: "outsourcing",
  service: "Outsourcing de TI",
  headline: "Pessoas certas,\ncapacidade alinhada",
  summary:
    "Alocação de profissionais para apoiar {{company.name}}, com perfil, dedicação e modelo de atuação definidos conforme a necessidade da equipe.",
  pillars: "PERFIL + ALOCAÇÃO + CONTINUIDADE",
  sections: [
    {
      label: "Perfil e alocação",
      title: "Uma alocação sob medida",
      introduction:
        "O escopo técnico por item identifica os profissionais e a capacidade previstos para {{counterparty.name}}. Cada perfil mantém seus próprios parâmetros.",
      cards: [
        {
          title: "Perfil profissional",
          body: "Competências, tecnologias, responsabilidades e requisitos da função são descritos para cada perfil.",
        },
        {
          title: "Senioridade e quantidade",
          body: "Nível de experiência e quantidade de profissionais são definidos por item, sem pressupor uma composição padrão.",
        },
        {
          title: "Dedicação",
          body: "Carga horária, período e disponibilidade seguem a capacidade contratada e as condições acordadas.",
        },
        {
          title: "Modelo de atuação",
          body: "Atuação presencial, híbrida ou remota, local e participação nos ritos da equipe constam no escopo.",
        },
      ],
      note: "Perfil, quantidade, carga horária e disponibilidade constam no escopo específico de cada alocação.",
    },
    {
      label: "Preparação da alocação",
      title: "Da necessidade à integração",
      introduction:
        "O início da alocação é organizado com os responsáveis, considerando os perfis, os acessos e as condições específicas desta proposta.",
      cards: [
        {
          title: "Alinhar a demanda",
          body: "Conferir requisitos do perfil, senioridade, dedicação e modelo de atuação com o responsável indicado.",
        },
        {
          title: "Validar a composição",
          body: "Avaliar os profissionais e a aderência aos requisitos pelo procedimento combinado entre as partes.",
        },
        {
          title: "Preparar o início",
          body: "Organizar acessos, ambientes, orientações e pontos focais necessários à integração na equipe.",
        },
        {
          title: "Acompanhar a atuação",
          body: "Conferir a aderência à demanda e os pontos de acompanhamento previstos para a alocação.",
        },
      ],
      note: "Datas de apresentação, validação e início dependem do que foi expressamente combinado.",
    },
    {
      label: "Gestão e continuidade",
      title: "Continuidade com clareza",
      introduction:
        "A gestão da alocação mantém um canal de acompanhamento e utiliza as regras específicas acordadas para horas, disponibilidade e substituição.",
      cards: [
        {
          title: "Pontos focais",
          body: "Responsáveis de ambas as partes acompanham a atuação e tratam as questões previstas no escopo.",
        },
        {
          title: "Horas e acompanhamento",
          body: "Registro, conferência e eventual aprovação das horas seguem o procedimento definido na negociação.",
        },
        {
          title: "Substituição",
          body: "Critérios, perfil equivalente, transição e prazos de substituição são os expressamente acordados por item.",
        },
        {
          title: "Ajustes de capacidade",
          body: "Mudanças de dedicação, quantidade ou perfil passam por avaliação de impacto e aprovação das partes.",
        },
      ],
      note: "Prazos, critérios de substituição e condições de continuidade devem constar da negociação.",
    },
    {
      label: "Jornada e responsabilidades",
      title: "Uma rotina bem combinada",
      introduction:
        "O período de alocação e a rotina de atuação são organizados conforme a carga horária, o modelo de trabalho e as responsabilidades descritas no escopo.",
      cards: [
        {
          title: "Período e jornada",
          body: "Início, duração, carga horária e regras de disponibilidade são específicos de cada alocação.",
        },
        {
          title: "Responsabilidades",
          body: "A atuação profissional observa as atividades e os limites acordados para o perfil contratado.",
        },
        {
          title: "Participação do cliente",
          body: "O cliente organiza os acessos, o direcionamento das demandas e as validações que estiverem sob sua responsabilidade.",
        },
        {
          title: "Transparência",
          body: "Impedimentos e alterações de necessidade são tratados pelos pontos focais, com registro dos encaminhamentos.",
        },
      ],
      note: "O preço por hora ou mensal e as regras de cobrança estão nas condições comerciais da própria venda.",
    },
  ],
};

function createSalesServiceDesign(
  editorial: SalesServiceEditorial,
  brand?: Partial<VisualBrandKit>,
): VisualDesign {
  const bk = VisualBrandKitSchema.parse(brand ?? {});
  let serial = 0;
  const id = () => `sales-${editorial.key}-${++serial}`;
  const bodyStyle: VisualElementStyle = {
    fontFamily: bk.bodyFont,
    fontSize: 10.5,
    fontWeight: "400",
    textColor: bk.mutedColor,
    lineHeight: 1.5,
  };
  const text = (
    name: string,
    value: string,
    x: number,
    y: number,
    w: number,
    h: number,
    style: VisualElementStyle = {},
    heading = false,
    paginateText = false,
  ): VisualElement => ({
    id: id(),
    name,
    type: heading ? "heading" : "text",
    x,
    y,
    w,
    h,
    rotation: 0,
    z: 2,
    style: { ...bodyStyle, ...style },
    props: { text: value, ...(paginateText ? { paginateText: true } : {}) },
  });
  const rect = (
    name: string,
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
  ): VisualElement => ({
    id: id(),
    name,
    type: "rect",
    x,
    y,
    w,
    h,
    rotation: 0,
    z: 1,
    style: { bgColor: color, borderRadius: 3 },
    props: { accentStripe: "none" },
  });
  const logo = (
    bindLogo: "contracting" | "client",
    x: number,
    y: number,
    w: number,
    h: number,
  ): VisualElement => ({
    id: id(),
    name: bindLogo === "client" ? "Logo do cliente" : "Logo da empresa emissora",
    type: "image",
    x,
    y,
    w,
    h,
    rotation: 0,
    z: 3,
    style: {},
    props: {
      src: "",
      storagePath: null,
      alt: bindLogo === "client" ? "Logo do cliente" : "Logo da empresa emissora",
      fit: "contain",
      bindLogo,
    },
  });
  const eyebrow: VisualElementStyle = {
    fontFamily: bk.headingFont,
    fontSize: 9,
    fontWeight: "700",
    textColor: bk.primaryColor,
    letterSpacing: 0.5,
    uppercase: true,
  };
  const heading: VisualElementStyle = {
    fontFamily: bk.headingFont,
    fontSize: 23,
    fontWeight: "800",
    textColor: bk.textColor,
    lineHeight: 1.2,
  };
  const cover: VisualPage = {
    id: `sales-${editorial.key}-cover`,
    name: "01 / Capa",
    backgroundColor: "#FFFFFF",
    useMaster: false,
    elements: [
      logo("contracting", 16, 18, 56, 18),
      text(
        "Identificação da proposta",
        `PROPOSTA COMERCIAL / ${editorial.service.toLocaleUpperCase("pt-BR")}`,
        16,
        49,
        178,
        10,
        eyebrow,
      ),
      rect("Destaque da capa", 16, 67, 22, 1.3, bk.primaryColor),
      text(
        "Título da capa",
        editorial.headline,
        16,
        79,
        178,
        47,
        { ...heading, fontSize: 34 },
        true,
      ),
      text("Resumo do serviço", editorial.summary, 16, 135, 178, 30, { fontSize: 12 }),
      text("Rótulo do destinatário", "PREPARADO PARA", 16, 180, 120, 7, eyebrow),
      logo("client", 150, 174, 44, 15),
      text("Cliente", "{{company.name}}", 16, 194, 178, 22, { ...heading, fontSize: 18 }, true),
      text("Contato", "Aos cuidados de {{contact.name}}", 16, 219, 178, 14),
      rect("Faixa inferior da capa", 16, 238, 178, 42, bk.darkSurfaceColor),
      text("Pilares do serviço", editorial.pillars, 23, 246, 164, 7, {
        ...eyebrow,
        textColor: bk.accentColor,
      }),
      text(
        "Emissão e validade",
        "Emitida em {{date}} | Válida até {{valid_until}}\n{{contracting.name}}",
        23,
        258,
        164,
        16,
        { fontSize: 9.5, textColor: "#FFFFFF" },
      ),
    ],
  };
  const pages: VisualPage[] = [cover];
  editorial.sections.forEach((section, sectionIndex) => {
    const number = sectionIndex + 2;
    const elements: VisualElement[] = [
      text(
        "Seção",
        `${String(number).padStart(2, "0")} / ${section.label}`,
        16,
        33,
        178,
        8,
        eyebrow,
      ),
      text("Título da seção", section.title, 16, 46, 178, 22, heading, true),
      text("Introdução", section.introduction, 16, 73, 178, 24),
    ];
    section.cards.forEach((card, index) => {
      const x = index % 2 ? 108 : 16;
      const y = index < 2 ? 107 : 182;
      elements.push(
        rect(`Fundo ${index + 1}`, x, y, 86, 66, bk.lightSurfaceColor),
        text(
          `Título ${index + 1}`,
          card.title,
          x + 7,
          y + 7,
          72,
          14,
          { ...heading, fontSize: 14 },
          true,
        ),
        text(`Descrição ${index + 1}`, card.body, x + 7, y + 25, 72, 34, {
          fontSize: 10,
          textColor: bk.textColor,
        }),
      );
    });
    elements.push(text("Observação da seção", section.note, 16, 258, 178, 14, { fontSize: 9 }));
    pages.push({
      id: `sales-${editorial.key}-section-${number}`,
      name: `${String(number).padStart(2, "0")} / ${section.label}`,
      backgroundColor: "#FFFFFF",
      useMaster: true,
      elements,
    });
  });
  pages.push({
    id: `sales-${editorial.key}-investment`,
    name: "06 / Investimento",
    backgroundColor: "#FFFFFF",
    useMaster: true,
    elements: [
      text("Seção de investimento", "06 / INVESTIMENTO E CONDIÇÕES", 16, 33, 178, 8, eyebrow),
      text(
        "Título do investimento",
        "Condições da proposta",
        16,
        46,
        178,
        16,
        { ...heading, fontSize: 22 },
        true,
      ),
      text("Identificação do negócio", "{{deal.name}}", 16, 67, 178, 14, { fontSize: 11 }),
      {
        id: id(),
        name: "Tabela dinâmica de serviços da venda",
        type: "table",
        x: 16,
        y: 87,
        w: 178,
        h: 60,
        rotation: 0,
        z: 2,
        binding: "items",
        style: { fontFamily: bk.bodyFont, fontSize: 9.5, textColor: bk.textColor },
        props: {
          headers: ["Item / Serviço", "Condição de cobrança"],
          rows: [],
          headerBg: bk.darkSurfaceColor,
          headerColor: "#FFFFFF",
          stripeBg: bk.lightSurfaceColor,
          borderColor: bk.lightSurfaceColor,
          paginateItems: true,
        },
      },
      {
        id: id(),
        name: "Investimento da venda",
        type: "price_card",
        x: 16,
        y: 155,
        w: 178,
        h: 36,
        rotation: 0,
        z: 2,
        style: {
          bgColor: bk.darkSurfaceColor,
          textColor: "#FFFFFF",
          borderRadius: 3,
          paddingMm: 6,
          fontFamily: bk.headingFont,
        },
        props: {
          eyebrow: "INVESTIMENTO TOTAL",
          title: "",
          price: "{{total}}",
          subtitle: "Confira as condições de pagamento desta proposta.",
          variant: "dark",
          eyebrowColor: bk.accentColor,
          repeatGapMm: 4,
        },
      },
      rect("Condições negociadas", 16, 199, 178, 54, bk.lightSurfaceColor),
      text(
        "Meio de pagamento",
        "{{payment_method}}",
        23,
        206,
        164,
        8,
        { ...heading, fontSize: 13 },
        true,
      ),
      text(
        "Resumo das condições de pagamento",
        "{{payment_terms_summary}}",
        23,
        218,
        164,
        33,
        { fontSize: 10, textColor: bk.textColor },
        false,
        true,
      ),
      text(
        "Emissão e responsável",
        "{{contracting.name}} - CNPJ {{contracting.cnpj}}\nEmitida em {{date}} - {{agent.name}} - Válida até {{valid_until}}.",
        16,
        257,
        178,
        16,
        { fontSize: 9, lineHeight: 1.4 },
        false,
        true,
      ),
    ],
  });
  const master = createDefaultMaster(bk);
  // The issuer's complete legal name can need a second footer line. This is
  // local to these sale starters; older templates keep their saved masters.
  master.footerElements = master.footerElements.map((element) =>
    element.id === "master_footer_left" ? { ...element, h: 10 } : element,
  );
  return parseVisualDesign({
    version: 1,
    orientation: "portrait",
    brandKit: bk,
    master,
    pages,
  });
}

/** Native sale starter; customer scope is composed separately, never copied from purchasing. */
export function createFactorySalesStarterDesign(brand?: Partial<VisualBrandKit>): VisualDesign {
  return createSalesServiceDesign(FACTORY, brand);
}

/** Native sale starter; staffing quantities and commercial conditions remain deal-specific. */
export function createOutsourcingSalesStarterDesign(brand?: Partial<VisualBrandKit>): VisualDesign {
  return createSalesServiceDesign(OUTSOURCING, brand);
}
