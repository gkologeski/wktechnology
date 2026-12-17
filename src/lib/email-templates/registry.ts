import type { ComponentType } from "react";

export interface TemplateEntry {
  component: ComponentType<any>;
  subject: string | ((data: Record<string, any>) => string);
  displayName?: string;
  previewData?: Record<string, any>;
  /** Fixed recipient — overrides caller-provided recipientEmail when set. */
  to?: string;
}

/**
 * Template registry — maps template names to their React Email components.
 * Import and register new templates here after creating them in this directory.
 *
 * Example:
 *   import { template as welcomeTemplate } from './welcome'
 *   // then add to TEMPLATES: 'welcome': welcomeTemplate
 */
import { template as mentionNotification } from "./mention-notification";
import { template as workspaceInvite } from "./workspace-invite";
import { template as dunningNotice } from "./dunning-notice";
import { template as activityReminder } from "./activity-reminder";
import { template as roleProfileApproval } from "./role-profile-approval";

import { template as hiringDemandApproval } from "./hiring-demand-approval";

import { template as contractSignatureRequest } from "./contract-signature-request";
import { template as hiringDraftCode } from "./hiring-draft-code";
import { template as notificationUpdate } from "./notification-update";
import { template as contractApprovalPending } from "./contract-approval-pending";

export const TEMPLATES: Record<string, TemplateEntry> = {
  "notification-update": notificationUpdate,
  "hiring-draft-code": hiringDraftCode,
  "contract-signature-request": contractSignatureRequest,
  "mention-notification": mentionNotification,
  "workspace-invite": workspaceInvite,
  "dunning-notice": dunningNotice,
  "activity-reminder": activityReminder,
  "role-profile-approval": roleProfileApproval,
  "hiring-demand-approval": hiringDemandApproval,
  "contract-approval-pending": contractApprovalPending,
};
