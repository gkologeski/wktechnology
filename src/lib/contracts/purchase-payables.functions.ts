import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireWorkPermission } from "@/lib/access-control/work-permission.middleware";
import { assertWorkRecord, workRpc } from "@/lib/access-control/work-core.server";

// Contas a pagar de um contrato de compra assinado: proposta + títulos já gerados (RLS do usuário).
export const getPurchasePayables = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "view")])
  .inputValidator((d) => z.object({ contractId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertWorkRecord(context.supabase, "techcontracts.contracts", data.contractId, "view");
    const { proposePurchasePayables } = await import("./purchase-payables");
    const { data: c, error } = await context.supabase
      .from("contracts")
      .select(
        "id,number,role,status,total_value,currency,payment_terms,signed_at,starts_at,counterparty_kind,counterparty_company_id,counterparty_contact_id",
      )
      .eq("id", data.contractId)
      .maybeSingle();
    if (error || !c) throw new Error("Contrato indisponível.");
    let supplierName: string | null = null;
    if (c.counterparty_kind === "person" && c.counterparty_contact_id) {
      const { data: ct } = await context.supabase
        .from("contacts")
        .select("first_name,last_name")
        .eq("id", c.counterparty_contact_id)
        .maybeSingle();
      if (ct) supplierName = [ct.first_name, ct.last_name].filter(Boolean).join(" ").trim() || null;
    } else if (c.counterparty_company_id) {
      const { data: co } = await context.supabase
        .from("companies")
        .select("name")
        .eq("id", c.counterparty_company_id)
        .maybeSingle();
      if (co?.name) supplierName = co.name.trim() || null;
    }
    const contractNumber = c.number?.trim() || null;
    const signed =
      !!c.signed_at || ["active", "renewing", "ended"].includes(String(c.status ?? ""));
    const entries = await context.supabase
      .from("financial_entries")
      .select("id,description,amount,currency,due_date,status,installment_number")
      .eq("contract_id", data.contractId)
      .eq("direction", "payable")
      .or(
        `external_ref.like.purchase-payables:${data.contractId}:%,external_ref.like.payment-terms:${data.contractId}:%`,
      )
      .order("installment_number", { ascending: true });
    const today = new Date().toISOString().slice(0, 10);
    return {
      isPurchase: c.role === "client",
      signed,
      total: c.total_value === null ? null : Number(c.total_value),
      currency: c.currency ?? "BRL",
      supplierName,
      contractNumber,
      financeVisible: !entries.error,
      entries: (entries.data ?? []).map((e) => ({ ...e, amount: Number(e.amount) })),
      proposal: proposePurchasePayables(
        {
          total_value: c.total_value === null ? null : Number(c.total_value),
          payment_terms: c.payment_terms,
          signed_at: c.signed_at,
          starts_at: c.starts_at,
          supplier_name: supplierName,
          contract_number: contractNumber,
        },
        today,
      ),
    };
  });

// Financeiro confirma: o banco revalida permissão, assinatura, soma e duplicidade.
export const generatePurchasePayables = createServerFn({ method: "POST" })
  .middleware([requireWorkPermission("techcontracts.contracts", "view")])
  .inputValidator((d) =>
    z
      .object({
        contractId: z.string().uuid(),
        installments: z
          .array(
            z.object({
              label: z.string().trim().max(120),
              amount: z.number().positive().multipleOf(0.01),
              due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            }),
          )
          .min(1)
          .max(60),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    return workRpc<{ generated: number; duplicate: boolean }>(
      context.supabase,
      "contract_purchase_payables_generate",
      { p_contract: data.contractId, p_installments: data.installments },
    );
  });
