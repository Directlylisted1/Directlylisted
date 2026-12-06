import "server-only";
import { db } from "./db";

// The inbound CRM booking API token. Stored in site settings (generated from
// the admin back office) with an optional env fallback. Used by the inbox
// agent that reads the team's mailboxes and books appointments it finds there
// via POST /api/crm/appointments.
export const CRM_API_TOKEN_KEY = "crm_api_token";

export async function getCrmApiToken(): Promise<string | null> {
  const row = await db.siteSetting
    .findUnique({ where: { key: CRM_API_TOKEN_KEY } })
    .catch(() => null);
  return row?.value || process.env.CRM_API_TOKEN || null;
}
