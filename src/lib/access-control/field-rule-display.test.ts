import { describe, expect, it } from "vitest";
import {
  effectiveFieldMode,
  HIDDEN_BY_PERMISSION_LABEL,
  isFieldHiddenByPermission,
} from "./field-rule-display";

describe("field-rule-display", () => {
  it("identifica campo mascarado ou oculto diretamente", () => {
    const rules = { "techsales.contacts": { email: "masked" as const, phone: "hidden" as const } };
    expect(effectiveFieldMode("contacts", "email", rules, false)).toBe("masked");
    expect(isFieldHiddenByPermission(effectiveFieldMode("contacts", "email", rules, false))).toBe(
      true,
    );
    expect(effectiveFieldMode("contacts", "phone", rules, false)).toBe("hidden");
    expect(HIDDEN_BY_PERMISSION_LABEL).toBe("Oculto pela sua permissão");
  });

  it("propaga restrição de phone/mobile_phone para whatsapp_e164 igual à visão do banco", () => {
    const rules = { "techsales.contacts": { phone: "masked" as const } };
    expect(effectiveFieldMode("contacts", "whatsapp_e164", rules, false)).toBe("masked");
    expect(
      isFieldHiddenByPermission(effectiveFieldMode("contacts", "whatsapp_e164", rules, false)),
    ).toBe(true);
  });

  it("não oculta nada para contas privilegiadas (owner/admin)", () => {
    const rules = { "techsales.contacts": { email: "masked" as const, phone: "hidden" as const } };
    expect(effectiveFieldMode("contacts", "email", rules, true)).toBeNull();
    expect(effectiveFieldMode("contacts", "whatsapp_e164", rules, true)).toBeNull();
  });
});
