import { validateEmailAddress } from "@/lib/email-address";
import {
  countryFromRecordField,
  sourcePhone,
  sourcePhoneExtension,
} from "@/lib/phone/phone-boundary";

export type LeadToContactSource = {
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  phone?: string | null;
  mobile_phone?: string | null;
  whatsapp_e164?: string | null;
  phone_ext?: string | null;
  linkedin_url?: string | null;
  job_title?: string | null;
  country?: string | null;
  company_id?: string | null;
  company_name?: string | null;
  photo_url?: string | null;
  photo_source?: string | null;
};

export type BuildContactFromLeadOptions = {
  workspaceId: string;
  ownerId?: string | null;
  assignedUserId?: string | null;
  companyId?: string | null;
  companyName?: string | null;
  includePhoto?: boolean;
  nowIso?: string;
};

export type ContactInsertFromLead = {
  workspace_id: string;
  owner_id?: string;
  assigned_user_id?: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  mobile_phone: string | null;
  whatsapp_e164: string | null;
  phone_ext: string | null;
  linkedin_url: string | null;
  job_title: string | null;
  company_id: string | null;
  company_name?: string | null;
  photo_url?: string | null;
  photo_source?: string | null;
  photo_updated_at?: string | null;
};

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function cleanExtension(rawExt: unknown, rawPhone: unknown, country: string | null): string | null {
  const direct = cleanText(rawExt);
  if (direct) {
    const digits = direct.replace(/\D/g, "");
    if (digits && digits.length <= 7) return digits;
  }
  const extracted = sourcePhoneExtension(rawPhone, country);
  if (extracted) {
    const digits = extracted.replace(/\D/g, "");
    if (digits && digits.length <= 7) return digits;
  }
  return null;
}

function cleanSourceEmail(raw: unknown): string | null {
  const trimmed = cleanText(raw);
  if (!trimmed) return null;
  const checked = validateEmailAddress(trimmed);
  return checked.ok ? checked.value : null;
}

/**
 * Mapeamento único Lead -> Contato para os fluxos de criação/conversão.
 * Telefones usam somente `sourcePhone` com evidência do país do próprio Lead
 * (nunca inventa país; valores inválidos viram `null` para não bloquear o cadastro).
 */
export function buildContactFromLead(
  lead: LeadToContactSource,
  opts: BuildContactFromLeadOptions & { ownerId: string },
): ContactInsertFromLead & { owner_id: string };
export function buildContactFromLead(
  lead: LeadToContactSource,
  opts: BuildContactFromLeadOptions,
): ContactInsertFromLead;
export function buildContactFromLead(
  lead: LeadToContactSource,
  opts: BuildContactFromLeadOptions,
): ContactInsertFromLead {
  const country = countryFromRecordField(lead.country);
  const resolvedCompanyId =
    opts.companyId !== undefined ? opts.companyId : cleanText(lead.company_id);
  const resolvedCompanyName =
    opts.companyName !== undefined ? cleanText(opts.companyName) : cleanText(lead.company_name);
  const photoUrl = opts.includePhoto === false ? null : cleanText(lead.photo_url);

  const payload: ContactInsertFromLead = {
    workspace_id: opts.workspaceId,
    first_name: cleanText(lead.first_name) ?? "",
    last_name: cleanText(lead.last_name),
    email: cleanSourceEmail(lead.email),
    phone: sourcePhone(lead.phone, country),
    mobile_phone: sourcePhone(lead.mobile_phone, country),
    whatsapp_e164: sourcePhone(lead.whatsapp_e164, country),
    phone_ext: cleanExtension(lead.phone_ext, lead.phone, country),
    linkedin_url: cleanText(lead.linkedin_url),
    job_title: cleanText(lead.job_title),
    company_id: resolvedCompanyId ?? null,
  };

  if (opts.ownerId) payload.owner_id = opts.ownerId;
  if (opts.assignedUserId) payload.assigned_user_id = opts.assignedUserId;
  if (opts.companyName !== undefined) {
    payload.company_name = resolvedCompanyId ? null : resolvedCompanyName;
  }
  if (opts.includePhoto !== false) {
    payload.photo_url = photoUrl;
    payload.photo_source = photoUrl ? (lead.photo_source ?? null) : null;
    payload.photo_updated_at = photoUrl ? (opts.nowIso ?? new Date().toISOString()) : null;
  }

  return payload;
}
