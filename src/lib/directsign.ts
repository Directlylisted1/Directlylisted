/**
 * DirectSign client (REST v1) — the platform's eSignature + payment service.
 * Directly Listed uses only the template functionality: send a saved
 * template for signature, follow its status, and fetch the signed PDF.
 *
 * Config resolves at call time from the admin back office (Site Settings)
 * first, then environment variables, so an admin can connect or rotate the
 * key from /admin/integrations without a redeploy:
 *   - directsign_base_url       (e.g. https://directsign.io)
 *   - directsign_api_key        (an sdk_... API key)
 *   - directsign_webhook_secret (verifies /api/directsign/webhook deliveries)
 * Falls back to DIRECTSIGN_BASE_URL / DIRECTSIGN_API_KEY /
 * DIRECTSIGN_WEBHOOK_SECRET env vars.
 *
 * With no key configured the client runs in simulation mode so the full
 * invest flow stays testable end to end.
 */
import { db } from "./db";

export type DirectSignConfig = {
  baseUrl: string;
  key: string;
  webhookSecret: string;
  configured: boolean;
};

const SETTING_KEYS = [
  "directsign_base_url",
  "directsign_api_key",
  "directsign_webhook_secret",
] as const;

export async function getDirectSignConfig(): Promise<DirectSignConfig> {
  const rows = await db.siteSetting
    .findMany({ where: { key: { in: [...SETTING_KEYS] } } })
    .catch(() => [] as { key: string; value: string }[]);
  const get = (k: string) => rows.find((r) => r.key === k)?.value;

  const baseUrl = (
    get("directsign_base_url") ||
    process.env.DIRECTSIGN_BASE_URL ||
    "https://directsign.io"
  ).replace(/\/+$/, "");
  const key = get("directsign_api_key") || process.env.DIRECTSIGN_API_KEY || "";
  const webhookSecret =
    get("directsign_webhook_secret") ||
    process.env.DIRECTSIGN_WEBHOOK_SECRET ||
    "";
  return { baseUrl, key, webhookSecret, configured: key.length > 0 };
}

export async function isDirectSignConfigured(): Promise<boolean> {
  return (await getDirectSignConfig()).configured;
}

/** The platform config, with the issuer's own API key swapped in when set. */
async function withIssuerKey(apiKey?: string | null): Promise<DirectSignConfig> {
  const cfg = await getDirectSignConfig();
  return apiKey ? { ...cfg, key: apiKey, configured: true } : cfg;
}

async function api<T>(
  cfg: DirectSignConfig,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`${cfg.baseUrl}/api/v1${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${cfg.key}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`DirectSign ${res.status}: ${body.slice(0, 500)}`);
  }
  return res.json() as Promise<T>;
}

/** Lightweight connectivity probe for the admin integrations page. */
export async function pingDirectSign(): Promise<{
  ok: boolean;
  detail: string;
}> {
  const cfg = await getDirectSignConfig();
  if (!cfg.configured)
    return { ok: false, detail: "No API key configured (simulation mode)." };
  try {
    const result = await api<{ data?: unknown[] }>(cfg, "/templates?limit=1");
    const count = Array.isArray(result.data) ? result.data.length : 0;
    return {
      ok: true,
      detail: `Connected. ${count > 0 ? "Templates found." : "No templates yet."}`,
    };
  } catch (e) {
    return {
      ok: false,
      detail: e instanceof Error ? e.message : "Connection failed.",
    };
  }
}

export type DirectSignTemplate = { id: string; name: string };

/** The account's saved templates, for picking one per offering. */
export async function listTemplates(): Promise<DirectSignTemplate[]> {
  const cfg = await getDirectSignConfig();
  if (!cfg.configured) return [];
  const result = await api<{ data?: { id: string; name: string }[] }>(
    cfg,
    "/templates?limit=100",
  );
  return (result.data ?? []).map((t) => ({ id: t.id, name: t.name }));
}

export type SentEnvelope = { envelopeId: string; simulated: boolean };

/**
 * Sends a saved template for signature: one signer, CC copies to the
 * issuer and (when set) the designated advisor — DirectSign emails every
 * one of them the signed PDF when the envelope completes.
 */
export async function sendFromTemplate(opts: {
  templateId: string;
  title: string;
  signer: { email: string; name: string };
  copyRecipients?: { email: string; name: string }[];
  /** Up to 2 KB of JSON carried on the envelope (investmentId etc.). */
  metadata?: Record<string, unknown>;
  /** The issuer's own DirectSign API key. When set, the envelope is sent from
   * their account, so charges settle through their Stripe/Braintree keys. */
  apiKey?: string | null;
  /** Reusing the same key makes a retried send return the first envelope. */
  idempotencyKey?: string;
}): Promise<SentEnvelope> {
  const cfg = await withIssuerKey(opts.apiKey);
  if (!cfg.configured) {
    // Simulation mode for development without credentials.
    return {
      envelopeId: `sim_${Math.random().toString(36).slice(2, 10)}`,
      simulated: true,
    };
  }

  const copyRecipients = (opts.copyRecipients ?? []).filter(
    (r) => r.email.trim().length > 0,
  );
  const result = await api<{ id: string }>(
    cfg,
    `/templates/${encodeURIComponent(opts.templateId)}/envelopes`,
    {
      method: "POST",
      headers: { "Idempotency-Key": opts.idempotencyKey ?? crypto.randomUUID() },
      body: JSON.stringify({
        title: opts.title,
        signers: [opts.signer],
        ...(copyRecipients.length > 0 ? { copyRecipients } : {}),
        ...(opts.metadata ? { metadata: opts.metadata } : {}),
        send: { permittedUseConfirmed: true },
      }),
    },
  );
  return { envelopeId: result.id, simulated: false };
}

export type EnvelopePayment = {
  amountCents: number;
  currency: string;
  provider: string;
  status: string;
  paidAt: string | null;
};

export type EnvelopeView = {
  status: string; // draft | sent | completed | declined | voided
  payment: EnvelopePayment | null;
};

/** The envelope's status and collected charge, for refresh and reports. */
export async function getEnvelope(
  id: string,
  apiKey?: string | null,
): Promise<EnvelopeView> {
  const cfg = await withIssuerKey(apiKey);
  if (id.startsWith("sim_") || !cfg.configured) {
    return { status: "completed", payment: null };
  }
  const envelope = await api<{
    status: string;
    payments?: EnvelopePayment[];
  }>(cfg, `/envelopes/${encodeURIComponent(id)}`);
  // Only money actually collected counts as the charge.
  return {
    status: envelope.status,
    payment: envelope.payments?.find((p) => p.status === "paid") ?? null,
  };
}

/** Where the signed PDF can be fetched (with the API key) once completed. */
export async function signedPdfUrl(id: string): Promise<string | null> {
  const cfg = await getDirectSignConfig();
  if (id.startsWith("sim_") || !cfg.configured) return null;
  return `${cfg.baseUrl}/api/v1/envelopes/${encodeURIComponent(id)}/files/signed`;
}
