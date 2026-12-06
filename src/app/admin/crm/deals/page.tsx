import Link from "next/link";
import { db } from "@/lib/db";
import { CrmSubnav } from "@/components/CrmSubnav";
import { DEAL_STAGES, DEAL_STAGE_LABELS } from "@/lib/crm-types";
import { createDeal, deleteDeal, moveDealStage } from "@/lib/crm-actions";

export const metadata = { title: "Deals — CRM — Directly Listed" };

export default async function CrmDealsPage() {
  const [deals, contacts, offerings] = await Promise.all([
    db.crmDeal.findMany({
      include: { contact: true, offering: { select: { name: true } } },
      orderBy: { updatedAt: "desc" },
    }),
    db.crmContact.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.offering.findMany({
      where: { archivedAt: null },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  const pipelineUsd = deals
    .filter((d) => d.stage !== "WON" && d.stage !== "LOST")
    .reduce((sum, d) => sum + (d.valueUsd ?? 0), 0);

  return (
    <div>
      <CrmSubnav active="/admin/crm/deals" />

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">Deals</h2>
        <div className="text-sm text-navy-900/70">
          Open pipeline: <strong>${pipelineUsd.toLocaleString()}</strong>
        </div>
      </div>

      <details className="card mb-6 !p-5">
        <summary className="cursor-pointer text-sm font-bold">+ New deal</summary>
        <form action={createDeal} className="mt-4 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]">
          <div>
            <label htmlFor="d-title" className="label">Title</label>
            <input id="d-title" name="title" required className="input" placeholder="Acme Corp — Reg D raise" />
          </div>
          <div>
            <label htmlFor="d-value" className="label">Value (USD)</label>
            <input id="d-value" name="valueUsd" type="number" min="0" className="input" placeholder="25000" />
          </div>
          <div>
            <label htmlFor="d-contact" className="label">Contact</label>
            <select id="d-contact" name="contactId" className="input" defaultValue="">
              <option value="">—</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="d-offering" className="label">Offering</label>
            <select id="d-offering" name="offeringId" className="input" defaultValue="">
              <option value="">—</option>
              {offerings.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </select>
          </div>
          <button className="btn-dark !py-2.5 text-xs">Add</button>
          <div className="sm:col-span-2 lg:col-span-5">
            <label htmlFor="d-notes" className="label">Notes</label>
            <input id="d-notes" name="notes" className="input" placeholder="Optional" />
          </div>
        </form>
      </details>

      {/* Kanban board */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {DEAL_STAGES.map((stage) => {
          const column = deals.filter((d) => d.stage === stage);
          const columnUsd = column.reduce((sum, d) => sum + (d.valueUsd ?? 0), 0);
          return (
            <section key={stage} aria-label={DEAL_STAGE_LABELS[stage]} className="rounded-2xl bg-slate-50 p-3">
              <div className="mb-3 flex items-center justify-between px-1">
                <h3 className="text-xs font-bold uppercase tracking-wide text-navy-900/70">
                  {DEAL_STAGE_LABELS[stage]} ({column.length})
                </h3>
                {columnUsd > 0 && (
                  <span className="text-xs text-navy-900/60">${columnUsd.toLocaleString()}</span>
                )}
              </div>
              <div className="space-y-3">
                {column.map((d) => {
                  const idx = DEAL_STAGES.indexOf(stage);
                  const prev = DEAL_STAGES[idx - 1];
                  const next = DEAL_STAGES[idx + 1];
                  return (
                    <div key={d.id} className="card !p-4">
                      <div className="text-sm font-semibold">{d.title}</div>
                      <div className="mt-1 text-xs text-navy-900/70">
                        {d.valueUsd ? `$${d.valueUsd.toLocaleString()}` : "No value"}
                        {d.contact && (
                          <>
                            {" · "}
                            <Link href={`/admin/crm/contacts/${d.contact.id}`} className="text-brand-600">
                              {d.contact.name}
                            </Link>
                          </>
                        )}
                        {d.offering && ` · ${d.offering.name}`}
                      </div>
                      {d.notes && <p className="mt-2 text-xs text-navy-900/60">{d.notes}</p>}
                      <div className="mt-3 flex items-center gap-2">
                        {prev && (
                          <form action={moveDealStage}>
                            <input type="hidden" name="dealId" value={d.id} />
                            <input type="hidden" name="stage" value={prev} />
                            <button className="btn-outline !px-2 !py-1 text-xs" title={`Move to ${DEAL_STAGE_LABELS[prev]}`}>
                              ← {DEAL_STAGE_LABELS[prev]}
                            </button>
                          </form>
                        )}
                        {next && (
                          <form action={moveDealStage}>
                            <input type="hidden" name="dealId" value={d.id} />
                            <input type="hidden" name="stage" value={next} />
                            <button className="btn-outline !px-2 !py-1 text-xs" title={`Move to ${DEAL_STAGE_LABELS[next]}`}>
                              {DEAL_STAGE_LABELS[next]} →
                            </button>
                          </form>
                        )}
                        <form action={deleteDeal} className="ml-auto">
                          <input type="hidden" name="dealId" value={d.id} />
                          <button className="text-xs text-red-600/80 hover:text-red-700" title="Delete deal">
                            Delete
                          </button>
                        </form>
                      </div>
                    </div>
                  );
                })}
                {column.length === 0 && (
                  <p className="px-1 py-4 text-center text-xs text-navy-900/50">Empty</p>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
