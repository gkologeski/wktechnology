import type { TechnicalScopeEventKey } from "@/lib/workflows/technical-scope-events";

export type TechnicalScopeNotificationReadiness = {
  status: "disabled" | "configured" | "consent_required" | "unknown";
  reason: string | null;
};

export type TechnicalScopeNotificationSetup = {
  canManage: boolean;
  enabled: boolean;
  workflows: {
    id: string;
    eventKey: TechnicalScopeEventKey;
    name: string;
    status: "draft" | "published" | "archived";
    enabled: boolean;
    version: number;
    modified: boolean;
  }[];
  readiness: {
    email: TechnicalScopeNotificationReadiness;
    whatsapp: TechnicalScopeNotificationReadiness;
  };
};
