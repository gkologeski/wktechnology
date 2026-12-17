import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Text,
} from "@react-email/components";
import type { TemplateEntry } from "./registry";
import { CANONICAL_APP_ORIGIN } from "@/lib/platform-domains";

type Props = {
  stageLabel?: string;
  contractTitle?: string;
  link?: string;
};

function ContractApprovalPendingEmail({
  stageLabel = "Aprovação",
  contractTitle = "Contrato",
  link,
}: Props) {
  return (
    <Html lang="pt-BR" dir="ltr">
      <Head />
      <Preview>{`Aprovação pendente · ${stageLabel}`}</Preview>
      <Body style={{ backgroundColor: "#ffffff", fontFamily: "Inter, Arial, sans-serif" }}>
        <Container style={{ padding: "32px 28px", maxWidth: "560px" }}>
          <Heading style={{ fontSize: "20px", color: "#0f172a" }}>
            Contrato aguardando sua aprovação
          </Heading>
          <Text style={{ fontSize: "14px", lineHeight: "22px", color: "#334155" }}>
            A etapa <strong>{stageLabel}</strong> do contrato <strong>{contractTitle}</strong> está
            liberada para sua revisão.
          </Text>
          <Text style={{ fontSize: "14px", lineHeight: "22px", color: "#334155" }}>
            Abra a ficha no TechERP para conferir a versão atual e registrar sua decisão. Este aviso
            não representa uma aprovação e não altera suas permissões.
          </Text>
          {link ? (
            <Button
              href={link}
              style={{
                backgroundColor: "#0f172a",
                color: "#ffffff",
                borderRadius: "8px",
                padding: "10px 18px",
              }}
            >
              Revisar contrato
            </Button>
          ) : null}
          <Hr style={{ borderColor: "#e2e8f0", margin: "24px 0 12px" }} />
          <Text style={{ fontSize: "12px", color: "#64748b" }}>
            Se você não for mais o responsável por esta etapa, fale com o administrador do
            workspace.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

export const template = {
  component: ContractApprovalPendingEmail,
  subject: (data) => `Contrato para aprovação · ${data.stageLabel ?? "Etapa pendente"}`,
  displayName: "Aprovação de contrato pendente",
  previewData: {
    stageLabel: "Jurídico",
    contractTitle: "Contrato de exemplo",
    link: `${CANONICAL_APP_ORIGIN}/contracts`,
  },
} satisfies TemplateEntry;
