import { db } from "@/lib/db";
import { StatusBadge } from "@/components/AppShell";
import { getMailConfig } from "@/lib/mailer";
import { getBlogApiToken } from "@/lib/blog-api";
import { getCrmApiToken } from "@/lib/crm-api";
import { getDirectSignConfig, pingDirectSign } from "@/lib/directsign";
import {
  refreshAgreement,
  saveSmtpConfig,
  disconnectSmtp,
  sendSmtpTest,
  generateBlogApiToken,
  revokeBlogApiToken,
  generateCrmApiToken,
  revokeCrmApiToken,
  saveDirectSignConfig,
  disconnectDirectSign,
} from "@/lib/integration-actions";
import {
  setIssuerDirectSignInfo,
  setOfferingDirectSignTemplate,
} from "@/lib/admin-actions";

export default async function AdminIntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; test?: string; to?: string; msg?: string }>;
}) {
  const { saved, test, to, msg } = await searchParams;
  const [mailCfg, blogToken, crmToken, dsConfig, agreements, issuers] = await Promise.all([
    getMailConfig(),
    getBlogApiToken(),
    getCrmApiToken(),
    getDirectSignConfig(),
    db.agreement.findMany({
      include: {
        investment: {
          include: { offering: { include: { issuer: true } }, investor: true },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
    db.issuerProfile.findMany({
      include: {
        user: true,
        offerings: {
          select: { id: true, name: true, directsignTemplateId: true },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { companyName: "asc" },
    }),
  ]);
  const mailReady = mailCfg.configured;
  const notifyEmail = mailCfg.notifyTo;
  const dsPing = dsConfig.configured ? await pingDirectSign() : null;

  // Per-issuer totals for the signed-templates report.
  const issuerTotals = new Map<
    string,
    { charged: number; company: string; signed: number; total: number }
  >();
  for (const a of agreements) {
    const issuer = a.investment.offering.issuer;
    const entry = issuerTotals.get(issuer.id) ?? {
      charged: 0,
      company: issuer.companyName,
      signed: 0,
      total: 0,
    };
    entry.total += 1;
    if (a.status === "SIGNED") entry.signed += 1;
    entry.charged += a.chargeAmountCents ?? 0;
    issuerTotals.set(issuer.id, entry);
  }

  return (
    <div className="space-y-10">
      {saved === "smtp" && (
        <p role="status" className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Email (SMTP) connection saved.
        </p>
      )}
      {saved === "directsign" && (
        <p role="status" className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          DirectSign connection saved.
        </p>
      )}
      {test === "ok" && (
        <p role="status" className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          Test email sent to {to}. Check that inbox.
        </p>
      )}
      {test === "fail" && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">
          Test email failed: {msg}
        </p>
      )}
      {/* Connection status */}
      <div className="grid gap-6 md:grid-cols-3">
        <div className="card">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-bold">DirectSign</h2>
            <StatusBadge value={dsConfig.configured ? "CONFIRMED" : "NOT_STARTED"} />
          </div>
          <p className="text-sm text-navy-900/70">
            {dsConfig.configured
              ? dsPing?.ok
                ? `Connected to ${dsConfig.baseUrl}.`
                : `Configured, but the live check failed: ${dsPing?.detail ?? "unknown"}`
              : "Not connected — agreements run in simulation mode."}
          </p>
          <p className="mt-1 text-xs text-navy-900/60">
            Templates, signatures, and investor payments run through DirectSign.
          </p>
        </div>
        <div className="card">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-bold">Email Notifications</h2>
            <StatusBadge value={mailReady ? "CONFIRMED" : "NOT_STARTED"} />
          </div>
          <p className="text-sm text-navy-900/70">
            {mailReady
              ? `Connected — platform messages email ${notifyEmail}.`
              : "Not configured — inquiries save to Leads/CRM but no email is sent."}
          </p>
          <p className="mt-1 text-xs text-navy-900/60">
            {mailReady
              ? `Sending via ${mailCfg.host}:${mailCfg.port} as ${mailCfg.user}.`
              : "Connect your GoDaddy / Microsoft 365 mailbox below to receive an inbox copy of every platform message."}
          </p>
        </div>
      </div>

      {/* DirectSign connection form */}
      <section className="card !p-8">
        <h2 className="mb-1 text-xl font-bold">Connect DirectSign</h2>
        <p className="mb-5 text-sm text-navy-900/70">
          Directly Listed sends subscription agreements through{" "}
          <a
            href={dsConfig.baseUrl || "https://directsign.io"}
            className="font-semibold text-brand-600"
            target="_blank"
            rel="noreferrer"
          >
            DirectSign
          </a>{" "}
          templates. Create an API key in DirectSign under Settings, API, and a
          webhook (pointed at{" "}
          <code className="rounded bg-brand-50 px-1 text-xs">
            https://www.directlylisted.com/api/directsign/webhook
          </code>
          ) under Settings, Webhooks, then paste both here. Keys are stored in
          the back office, never in source code. Issuers connect their own
          Stripe or Braintree keys inside DirectSign; each charge settles to
          the issuer&apos;s own account.
        </p>
        <form action={saveDirectSignConfig} className="grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="ds-base" className="label">Base URL</label>
            <input
              id="ds-base"
              name="baseUrl"
              defaultValue={dsConfig.baseUrl}
              className="input"
              placeholder="https://directsign.io"
              autoComplete="off"
            />
          </div>
          <div>
            <label htmlFor="ds-key" className="label">API key</label>
            <input
              id="ds-key"
              name="apiKey"
              type="password"
              className="input"
              placeholder={dsConfig.configured ? "•••••••• (leave blank to keep current)" : "sdk_..."}
              autoComplete="off"
            />
          </div>
          <div>
            <label htmlFor="ds-secret" className="label">Webhook secret</label>
            <input
              id="ds-secret"
              name="webhookSecret"
              type="password"
              className="input"
              placeholder={dsConfig.webhookSecret ? "•••••••• (leave blank to keep current)" : "whsec_..."}
              autoComplete="off"
            />
          </div>
          <div className="flex flex-wrap gap-3 sm:col-span-3">
            <button className="btn-dark">Save DirectSign Connection</button>
            {dsConfig.configured && (
              <button formAction={disconnectDirectSign} className="btn-outline">
                Disconnect
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Email (SMTP) connection form */}
      <section className="card !p-8">
        <h2 className="mb-1 text-xl font-bold">Email Inbox Delivery (SMTP)</h2>
        <p className="mb-5 text-sm text-navy-900/70">
          Connect the mailbox that should <strong>receive an inbox copy of every
          message from the platform</strong> — contact forms, quote requests, guide
          downloads, and bookings all email the notify address below. Credentials
          are stored securely in the back office, never in the source code. For a
          GoDaddy Microsoft&nbsp;365 mailbox use host{" "}
          <code className="rounded bg-brand-50 px-1">smtp.office365.com</code>, port{" "}
          <code className="rounded bg-brand-50 px-1">587</code>, TLS{" "}
          <code className="rounded bg-brand-50 px-1">STARTTLS</code>, and the full
          email address as the username. (Microsoft&nbsp;365 may require
          &ldquo;Authenticated SMTP&rdquo; to be enabled for the mailbox, or an app
          password if security defaults / MFA are on.)
        </p>
        <form action={saveSmtpConfig} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="smtp-host" className="label">SMTP Host</label>
            <input id="smtp-host" name="smtp_host" defaultValue={mailCfg.host} className="input" placeholder="smtp.office365.com" autoComplete="off" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="smtp-port" className="label">Port</label>
              <input id="smtp-port" name="smtp_port" defaultValue={String(mailCfg.port)} className="input" placeholder="587" autoComplete="off" />
            </div>
            <div>
              <label htmlFor="smtp-secure" className="label">TLS Mode</label>
              <select id="smtp-secure" name="smtp_secure" defaultValue={mailCfg.secure ? "true" : "false"} className="input">
                <option value="false">STARTTLS (587)</option>
                <option value="true">SSL/TLS (465)</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="smtp-user" className="label">Username (full email)</label>
            <input id="smtp-user" name="smtp_user" defaultValue={mailCfg.user} className="input" placeholder="info@directlylisted.com" autoComplete="off" />
          </div>
          <div>
            <label htmlFor="smtp-pass" className="label">Password</label>
            <input
              id="smtp-pass"
              name="smtp_pass"
              type="password"
              className="input"
              placeholder={mailReady ? "•••••••• (leave blank to keep current)" : "Mailbox or app password"}
              autoComplete="off"
            />
          </div>
          <div>
            <label htmlFor="smtp-from" className="label">From address</label>
            <input id="smtp-from" name="mail_from" defaultValue={mailCfg.from} className="input" placeholder="Directly Listed <info@directlylisted.com>" autoComplete="off" />
            <p className="mt-1 text-xs text-navy-900/60">Microsoft 365 requires this to match the username — it&apos;s auto-aligned for office365 hosts.</p>
          </div>
          <div>
            <label htmlFor="smtp-notify" className="label">Inbox 1 — Primary</label>
            <input id="smtp-notify" name="notify_email" defaultValue={mailCfg.notify1} className="input" placeholder="info@directlylisted.com" autoComplete="off" />
            <p className="mt-1 text-xs text-navy-900/60">Leads &amp; general inquiries. Comma-separate for more.</p>
          </div>
          <div>
            <label htmlFor="smtp-notify2" className="label">Inbox 2 — Support</label>
            <input id="smtp-notify2" name="notify_email_2" defaultValue={mailCfg.notify2} className="input" placeholder="support@directlylisted.com" autoComplete="off" />
            <p className="mt-1 text-xs text-navy-900/60">Second inbox — every platform message is also delivered here.</p>
          </div>
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            <button className="btn-dark">Save Email Connection</button>
            {mailReady && (
              <button formAction={sendSmtpTest} className="btn-outline">Send test email</button>
            )}
            {mailReady && (
              <button formAction={disconnectSmtp} className="btn-outline">Disconnect</button>
            )}
          </div>
        </form>
      </section>

      {/* Blog publishing API — for RankChat & other SEO auto-posting tools */}
      <section className="card !p-8">
        <div className="mb-1 flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold">Blog Publishing API</h2>
          <StatusBadge value={blogToken ? "CONFIRMED" : "NOT_STARTED"} />
        </div>
        <p className="mb-5 text-sm text-navy-900/70">
          Let an external SEO tool (e.g. RankChat) publish posts straight to{" "}
          <a href="/blog" className="font-semibold text-brand-600">/blog</a> via a
          secure token. Point the tool at a <strong>custom / webhook / REST</strong>{" "}
          integration with the endpoint and token below.
        </p>

        <dl className="mb-5 space-y-3 text-sm">
          <div className="rounded-lg border border-navy-900/10 bg-brand-50/40 p-3">
            <dt className="text-xs font-semibold uppercase text-navy-900/60">Endpoint (POST)</dt>
            <dd className="mt-1 font-mono text-xs break-all">https://www.directlylisted.com/api/blog/ingest</dd>
          </div>
          <div className="rounded-lg border border-navy-900/10 bg-brand-50/40 p-3">
            <dt className="text-xs font-semibold uppercase text-navy-900/60">Auth header</dt>
            <dd className="mt-1 font-mono text-xs break-all">Authorization: Bearer &lt;token&gt;</dd>
          </div>
          <div className="rounded-lg border border-navy-900/10 bg-brand-50/40 p-3">
            <dt className="text-xs font-semibold uppercase text-navy-900/60">API token</dt>
            <dd className="mt-1">
              {blogToken ? (
                <input
                  readOnly
                  value={blogToken}
                  className="input !py-2 font-mono text-xs"
                  aria-label="Blog API token"
                />
              ) : (
                <span className="text-navy-900/60">No token yet — generate one to enable the API.</span>
              )}
            </dd>
          </div>
        </dl>

        <div className="mb-5 flex flex-wrap gap-3">
          <form action={generateBlogApiToken}>
            <button className="btn-dark !py-2.5 text-xs">
              {blogToken ? "Regenerate Token" : "Generate Token"}
            </button>
          </form>
          {blogToken && (
            <form action={revokeBlogApiToken}>
              <button className="btn-outline !py-2.5 text-xs">Revoke</button>
            </form>
          )}
        </div>

        <details className="text-sm text-navy-900/70">
          <summary className="cursor-pointer font-semibold">JSON fields the endpoint accepts</summary>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-navy-950 p-4 text-[11px] leading-relaxed text-white">{`POST /api/blog/ingest
Authorization: Bearer <token>
Content-Type: application/json

{
  "title": "Post title",                 // required
  "content": "<p>Full HTML body…</p>",   // HTML or plain text
  "excerpt": "Short summary",            // optional
  "coverImage": "https://…/image.jpg",   // optional
  "tags": "Reg A+, Direct Listing",      // optional (string or array)
  "author": "Directly Listed",           // optional
  "slug": "custom-slug",                 // optional (auto from title)
  "published": true                       // optional (default true)
}`}</pre>
          <p className="mt-2 text-xs text-navy-900/60">
            Re-posting the same slug updates that post. Send <code>&quot;published&quot;: false</code> to
            create a draft. Test the connection with a GET to the same endpoint using the token.
          </p>
        </details>
      </section>

      {/* CRM booking API — the inbox agent books appointment emails into the CRM */}
      <section className="card !p-8">
        <div className="mb-1 flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold">CRM Booking API</h2>
          <StatusBadge value={crmToken ? "CONFIRMED" : "NOT_STARTED"} />
        </div>
        <p className="mb-5 text-sm text-navy-900/70">
          Lets the inbox agent turn appointment emails from the team mailboxes
          (Andy@directlylisted.com and the Adamson Brothers inbox) into CRM
          bookings — day, time, and video or phone call — on{" "}
          <a href="/admin/crm/appointments" className="font-semibold text-brand-600">
            the appointments board
          </a>.
        </p>

        <dl className="mb-5 space-y-3 text-sm">
          <div className="rounded-lg border border-navy-900/10 bg-brand-50/40 p-3">
            <dt className="text-xs font-semibold uppercase text-navy-900/60">Endpoint (POST)</dt>
            <dd className="mt-1 font-mono text-xs break-all">https://www.directlylisted.com/api/crm/appointments</dd>
          </div>
          <div className="rounded-lg border border-navy-900/10 bg-brand-50/40 p-3">
            <dt className="text-xs font-semibold uppercase text-navy-900/60">Auth header</dt>
            <dd className="mt-1 font-mono text-xs break-all">Authorization: Bearer &lt;token&gt;</dd>
          </div>
          <div className="rounded-lg border border-navy-900/10 bg-brand-50/40 p-3">
            <dt className="text-xs font-semibold uppercase text-navy-900/60">API token</dt>
            <dd className="mt-1">
              {crmToken ? (
                <input
                  readOnly
                  value={crmToken}
                  className="input !py-2 font-mono text-xs"
                  aria-label="CRM API token"
                />
              ) : (
                <span className="text-navy-900/60">No token yet — generate one to enable the API.</span>
              )}
            </dd>
          </div>
        </dl>

        <div className="mb-5 flex flex-wrap gap-3">
          <form action={generateCrmApiToken}>
            <button className="btn-dark !py-2.5 text-xs">
              {crmToken ? "Regenerate Token" : "Generate Token"}
            </button>
          </form>
          {crmToken && (
            <form action={revokeCrmApiToken}>
              <button className="btn-outline !py-2.5 text-xs">Revoke</button>
            </form>
          )}
        </div>

        <details className="text-sm text-navy-900/70">
          <summary className="cursor-pointer font-semibold">JSON fields the endpoint accepts</summary>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-navy-950 p-4 text-[11px] leading-relaxed text-white">{`POST /api/crm/appointments
Authorization: Bearer <token>
Content-Type: application/json

{
  "email": "prospect@example.com",      // required
  "name": "Jane Prospect",              // optional
  "startsAt": "2026-12-10T15:00:00Z",   // required (ISO date-time)
  "method": "VIDEO",                    // "VIDEO" or "PHONE"
  "durationMin": 30,                     // optional (default 30)
  "subject": "Listing consultation",    // optional label
  "phone": "+1 555 0100",               // optional
  "company": "Acme Corp",               // optional
  "meetingUrl": "https://…",            // optional (video link)
  "notes": "From their email…",         // optional
  "mailbox": "andy@directlylisted.com"  // optional, for the activity log
}`}</pre>
          <p className="mt-2 text-xs text-navy-900/60">
            The contact is created or matched by email. Re-sending the same
            contact and start time returns the existing booking instead of a
            duplicate. Test the connection with a GET to the same endpoint.
          </p>
        </details>
      </section>

      {/* Per-issuer instances: payment provider + DirectSign link */}
      <section>
        <h2 className="mb-1 text-xl font-bold">Issuer Groups — Payments &amp; DirectSign ({issuers.length})</h2>
        <p className="mb-4 text-sm text-navy-900/70">
          Each issuer is their own DirectSign instance: they connect their own
          Stripe and/or Braintree keys inside DirectSign, so funds settle
          directly to the issuer — no platform custody. Link each issuer&apos;s
          DirectSign account email, designated advisor, and DirectSign API key
          here (with the key set, their envelopes send from their own account
          and charges settle through their keys; without it, envelopes send
          from the platform account and its payment keys). Set the DirectSign
          template each offering&apos;s subscription agreement uses.
        </p>
        <div className="card overflow-x-auto !p-0">
          <table className="w-full text-sm">
            <thead className="border-b border-navy-900/10 text-left text-xs uppercase text-navy-900/70">
              <tr>
                <th scope="col" className="px-5 py-3">Issuer</th>
                <th scope="col" className="px-5 py-3">Provider</th>
                <th scope="col" className="px-5 py-3">DirectSign account &amp; advisor</th>
                <th scope="col" className="px-5 py-3">Offering templates</th>
              </tr>
            </thead>
            <tbody>
              {issuers.map((iss) => {
                const btReady = Boolean(
                  iss.braintreeMerchantId && iss.braintreePublicKey && iss.braintreePrivateKey,
                );
                const provider =
                  iss.paymentProvider ?? (btReady ? "braintree" : null);
                return (
                  <tr key={iss.id} className="border-b border-navy-900/5 align-top">
                    <td className="px-5 py-3">
                      <div className="font-medium">{iss.companyName}</div>
                      <div className="text-xs text-navy-900/60">{iss.user.email}</div>
                      <div className="mt-1 text-xs text-navy-900/60">
                        {iss.offerings.length} offering{iss.offerings.length === 1 ? "" : "s"}
                      </div>
                    </td>
                    <td className="px-5 py-3">
                      {provider ? (
                        <span className="inline-block rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold capitalize text-brand-700">
                          {provider}
                        </span>
                      ) : (
                        <StatusBadge value="NOT_STARTED" />
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <form action={setIssuerDirectSignInfo} className="flex flex-col gap-2">
                        <input type="hidden" name="issuerId" value={iss.id} />
                        <input
                          name="directsignEmail"
                          defaultValue={iss.directsignEmail ?? ""}
                          aria-label={`DirectSign account email for ${iss.companyName}`}
                          className="input !w-52 !py-2 text-xs"
                          placeholder="DirectSign account email"
                          type="email"
                        />
                        <input
                          name="advisorEmail"
                          defaultValue={iss.advisorEmail ?? ""}
                          aria-label={`Advisor email for ${iss.companyName}`}
                          className="input !w-52 !py-2 text-xs"
                          placeholder="Advisor email (gets signed PDFs)"
                          type="email"
                        />
                        <input
                          name="directsignApiKey"
                          aria-label={`DirectSign API key for ${iss.companyName}`}
                          className="input !w-52 !py-2 text-xs"
                          placeholder={
                            iss.directsignApiKey
                              ? "API key set — blank keeps it, \"clear\" removes"
                              : "DirectSign API key (sdk_…)"
                          }
                          type="password"
                          autoComplete="off"
                        />
                        <button className="btn-outline self-start !px-4 !py-2 text-[11px]">Save</button>
                      </form>
                    </td>
                    <td className="px-5 py-3">
                      {iss.offerings.length === 0 ? (
                        <span className="text-xs text-navy-900/60">No offerings.</span>
                      ) : (
                        <div className="space-y-2">
                          {iss.offerings.map((off) => (
                            <form
                              key={off.id}
                              action={setOfferingDirectSignTemplate}
                              className="flex items-center gap-2"
                            >
                              <input type="hidden" name="offeringId" value={off.id} />
                              <span className="w-28 truncate text-xs" title={off.name}>{off.name}</span>
                              <input
                                name="directsignTemplateId"
                                defaultValue={off.directsignTemplateId ?? ""}
                                aria-label={`DirectSign template id for ${off.name}`}
                                className="input !w-40 !py-2 text-xs"
                                placeholder="template id"
                              />
                              <button className="btn-outline !px-3 !py-2 text-[11px]">Save</button>
                            </form>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {issuers.length === 0 && (
                <tr><td colSpan={4} className="px-5 py-8 text-center text-navy-900/70">No issuers yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Full report: every signed template and charge, with per-issuer totals */}
      <section>
        <h2 className="mb-4 text-xl font-bold">Signed Templates &amp; Charges ({agreements.length})</h2>
        {issuerTotals.size > 0 && (
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[...issuerTotals.values()].map((t) => (
              <div key={t.company} className="card !p-4">
                <div className="text-sm font-semibold">{t.company}</div>
                <div className="mt-1 text-xs text-navy-900/70">
                  {t.signed} of {t.total} signed
                  {" · "}
                  {(t.charged / 100).toLocaleString("en-US", {
                    style: "currency",
                    currency: "USD",
                  })}{" "}
                  charged
                </div>
              </div>
            ))}
          </div>
        )}
        <div className="card overflow-x-auto !p-0">
          <table className="w-full text-sm">
            <thead className="border-b border-navy-900/10 text-left text-xs uppercase text-navy-900/70">
              <tr>
                <th scope="col" className="px-5 py-3">Template / Agreement</th>
                <th scope="col" className="px-5 py-3">Offering</th>
                <th scope="col" className="px-5 py-3">Issuer</th>
                <th scope="col" className="px-5 py-3">Signer</th>
                <th scope="col" className="px-5 py-3">Status</th>
                <th scope="col" className="px-5 py-3">Signed</th>
                <th scope="col" className="px-5 py-3">Charge</th>
                <th scope="col" className="px-5 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {agreements.map((a) => (
                <tr key={a.id} className="border-b border-navy-900/5">
                  <td className="px-5 py-3">
                    <div>{a.name}</div>
                    <div className="text-xs text-navy-900/60">
                      {a.envelopeId ?? a.acrobatAgreementId ?? "—"}
                    </div>
                  </td>
                  <td className="px-5 py-3">{a.investment.offering.name}</td>
                  <td className="px-5 py-3">{a.investment.offering.issuer.companyName}</td>
                  <td className="px-5 py-3">
                    <div>{a.investment.investor.firstName} {a.investment.investor.lastName}</div>
                    <div className="text-xs text-navy-900/60">{a.investment.investor.email}</div>
                  </td>
                  <td className="px-5 py-3"><StatusBadge value={a.status} /></td>
                  <td className="px-5 py-3 text-xs">
                    {a.signedAt ? a.signedAt.toLocaleDateString("en-US") : "—"}
                  </td>
                  <td className="px-5 py-3 text-xs">
                    {a.chargeAmountCents != null
                      ? (a.chargeAmountCents / 100).toLocaleString("en-US", {
                          style: "currency",
                          currency: "USD",
                        })
                      : "—"}
                  </td>
                  <td className="px-5 py-3">
                    <form action={refreshAgreement}>
                      <input type="hidden" name="agreementId" value={a.id} />
                      <button className="btn-outline !px-4 !py-2 text-[11px]">Refresh</button>
                    </form>
                  </td>
                </tr>
              ))}
              {agreements.length === 0 && (
                <tr><td colSpan={8} className="px-5 py-8 text-center text-navy-900/70">No agreements yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
