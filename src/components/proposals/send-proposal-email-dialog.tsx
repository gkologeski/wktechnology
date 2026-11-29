import { useEmailSendAttempt } from "@/hooks/use-message-send-attempt";
// Janela "Enviar ao cliente aprovar por e-mail": envia pela conta Gmail do
// usuário logado após o servidor selar a versão (status Enviada).
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { Loader2, Mail } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EmailInput } from "@/components/ui/email-input";
import { SalesAction } from "@/components/sales-access";
import { useCurrentUserId } from "@/hooks/use-current-user-id";
import { listEmailAccounts } from "@/lib/email-accounts.functions";
import { sendGmailEmail } from "@/lib/email-send.functions";
import { getSalesPublicToken } from "@/lib/access-control/sales-sharing.functions";
import { prepareProposalEmail } from "@/lib/proposals/proposal-technical-scope.functions";
import { getPublicAppUrl } from "@/lib/app-url";
import { parseEmailList } from "@/lib/email-address";
import {
  buildProposalEmail,
  defaultProposalMessage,
  defaultProposalSubject,
} from "@/lib/proposals/proposal-email";

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  proposalId: string;
  title: string;
  dealId: string | null;
  company: string | null;
  contact: string | null;
  contactEmail: string | null;
  onSent: () => void;
  technicalReviewBlocked: boolean;
  sealed: boolean;
};

export function SendProposalEmailDialog(props: Props) {
  const listAccounts = useServerFn(listEmailAccounts);
  const sendMail = useServerFn(sendGmailEmail);
  const emailAttempt = useEmailSendAttempt();
  const share = useServerFn(getSalesPublicToken);
  const prepare = useServerFn(prepareProposalEmail);
  const userId = useCurrentUserId();
  const accountsQ = useQuery({
    queryKey: ["email-accounts", "mine"],
    queryFn: () => listAccounts(),
    enabled: props.open,
  });
  const accounts = (accountsQ.data?.items ?? []).filter(
    // O envio só aceita contas do próprio usuário logado.
    (a) => a.provider === "gmail" && a.status !== "disconnected" && a.owner_id === userId,
  );
  const [accountId, setAccountId] = useState("");
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sealedProposalId, setSealedProposalId] = useState<string | null>(null);

  useEffect(() => {
    if (!props.open) return;
    setTo(props.contactEmail ?? "");
    setCc("");
    setSubject(defaultProposalSubject(props.title, props.company));
    setMessage(defaultProposalMessage(props.contact));
  }, [props.open, props.contactEmail, props.title, props.company, props.contact]);

  useEffect(() => {
    if (!accountId && accounts[0]) setAccountId(accounts[0].id);
  }, [accounts, accountId]);

  const submit = async () => {
    if (props.technicalReviewBlocked)
      return void toast.error("Confira e conclua a revisão do escopo antes de enviar a proposta.");
    let toList: string[];
    let ccList: string[] = [];
    try {
      toList = parseEmailList(to);
      if (cc.trim()) ccList = parseEmailList(cc);
    } catch {
      toast.error("Verifique os e-mails informados.");
      return;
    }
    if (!toList.length) return toast.error("Informe ao menos um destinatário.");
    setBusy(true);
    let sealedForAttempt = props.sealed || sealedProposalId === props.proposalId;
    try {
      // This is the permission-checked atomic boundary, not a stale UI preflight.
      // A retry checks an existing seal without changing the published version.
      await prepare({ data: { id: props.proposalId } });
      sealedForAttempt = true;
      setSealedProposalId(props.proposalId);
      const token = await share({ data: { table: "proposals", id: props.proposalId } });
      const link = `${getPublicAppUrl()}/proposal/${token}`;
      const body = buildProposalEmail({
        title: props.title,
        company: props.company,
        contact: props.contact,
        link,
        message,
      });
      await sendMail({
        data: emailAttempt.prepare({
          account_id: accountId || undefined,
          to: toList,
          cc: ccList.length ? ccList : undefined,
          subject,
          body_html: body.html,
          body_text: body.text,
          deal_id: props.dealId ?? undefined,
        }),
      });
      emailAttempt.complete();
      toast.success("Proposta selada e e-mail enviado ao cliente.");
      props.onSent();
      props.onOpenChange(false);
    } catch (e) {
      if (sealedForAttempt) {
        toast.error(
          `Proposta selada; e-mail não confirmado. ${(e as Error).message}. A versão permanece preservada; confira a tentativa antes de reenviar.`,
        );
        props.onSent();
      } else {
        toast.error((e as Error).message);
      }
    } finally {
      setBusy(false);
    }
  };

  const noAccount = accountsQ.isSuccess && accounts.length === 0;

  return (
    <Dialog open={props.open} onOpenChange={(v) => !busy && props.onOpenChange(v)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {props.sealed ? "Reenviar convite por e-mail" : "Enviar ao cliente aprovar por e-mail"}
          </DialogTitle>
          <DialogDescription>
            A versão é selada antes do envio pela sua conta conectada. Se o e-mail falhar, o
            documento permanece preservado e o convite pode ser reenviado, conforme sua permissão.
          </DialogDescription>
        </DialogHeader>
        {props.technicalReviewBlocked && (
          <p role="status" className="text-sm text-muted-foreground">
            O envio está indisponível enquanto a revisão do escopo estiver pendente ou não puder ser
            conferida. Sua mensagem permanece neste formulário.
          </p>
        )}
        {accountsQ.isLoading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Carregando sua conta de
            e-mail…
          </div>
        ) : accountsQ.isError ? (
          <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm">
            Não foi possível carregar suas contas de e-mail.{" "}
            <button className="underline" onClick={() => void accountsQ.refetch()}>
              Tentar novamente
            </button>
          </div>
        ) : noAccount ? (
          <div className="rounded-md border p-3 text-sm">
            Você não tem uma conta de e-mail conectada.{" "}
            <Link to="/settings/email" className="font-medium underline">
              Conectar e-mail
            </Link>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="pe-from">Remetente</Label>
              {accounts.length > 1 ? (
                <select
                  id="pe-from"
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.email}
                    </option>
                  ))}
                </select>
              ) : (
                <Input id="pe-from" value={accounts[0]?.email ?? ""} disabled />
              )}
            </div>
            <div className="space-y-1">
              <Label htmlFor="pe-to">Para</Label>
              <EmailInput id="pe-to" value={to} onChange={setTo} multiple />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pe-cc">Cc (opcional)</Label>
              <EmailInput id="pe-cc" value={cc} onChange={setCc} multiple />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pe-subject">Assunto</Label>
              <Input id="pe-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pe-msg">Mensagem</Label>
              <Textarea
                id="pe-msg"
                rows={7}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                O botão “Ver e aprovar proposta” é adicionado automaticamente ao final.
              </p>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)} disabled={busy}>
            Cancelar
          </Button>
          <SalesAction
            table="proposals"
            id={props.proposalId}
            action="manage"
            resource="techsales.proposal_send"
          >
            <Button
              onClick={() => void submit()}
              disabled={
                !emailAttempt.canSend ||
                props.technicalReviewBlocked ||
                busy ||
                noAccount ||
                !accounts.length ||
                !subject.trim() ||
                !to.trim()
              }
            >
              {busy ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Mail className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              Enviar
            </Button>
          </SalesAction>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
