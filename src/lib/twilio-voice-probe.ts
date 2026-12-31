// Mapeamento client-safe do resultado da sonda de credenciais Twilio Voice.
export type ProbeResult = { ok: boolean; reason?: string; transient: boolean };

export function mapProbeStatus(status: number): ProbeResult {
  if (status >= 200 && status < 300) return { ok: true, transient: false };
  if (status === 401)
    return { ok: false, reason: "Twilio recusou a autenticação (401)", transient: false };
  if (status === 403)
    return {
      ok: false,
      reason: "Sem permissão para consultar o aplicativo de voz (403)",
      transient: false,
    };
  if (status === 404)
    return {
      ok: false,
      reason: "Aplicativo de voz não encontrado nesta conta (404)",
      transient: false,
    };
  return { ok: false, reason: `Telefonia indisponível (${status})`, transient: true };
}
