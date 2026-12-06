import Link from "next/link";
import { db } from "@/lib/db";
import { CrmSubnav } from "@/components/CrmSubnav";
import { StatusBadge } from "@/components/AppShell";
import { DEAL_STAGES, DEAL_STAGE_LABELS } from "@/lib/crm-types";
import { importLeads, toggleTask } from "@/lib/crm-actions";

export const metadata = { title: "CRM — Directly Listed" };

export default async function CrmOverview() {
  const [deals, openTasks, upcoming, contacts, leadCount, contactCount] = await Promise.all([
    db.crmDeal.findMany({ select: { stage: true, valueUsd: true } }),
    db.crmTask.findMany({
      where: { done: false },
      include: { contact: { select: { id: true, name: true } } },
      orderBy: [{ dueAt: "asc" }, { createdAt: "desc" }],
      take: 6,
    }),
    db.appointment.findMany({
      where: { status: { in: ["REQUESTED", "CONFIRMED"] }, startsAt: { gte: new Date() } },
      include: { contact: true },
      orderBy: { startsAt: "asc" },
      take: 5,
    }),
    db.crmContact.findMany({ orderBy: { updatedAt: "desc" }, take: 5 }),
    db.lead.count(),
    db.crmContact.count(),
  ]);

  const openDeals = deals.filter((d) => d.stage !== "WON" && d.stage !== "LOST");
  const pipelineUsd = openDeals.reduce((sum, d) => sum + (d.valueUsd ?? 0), 0);
  const wonUsd = deals
    .filter((d) => d.stage === "WON")
    .reduce((sum, d) => sum + (d.valueUsd ?? 0), 0);
  const now = Date.now();
  const overdue = openTasks.filter((t) => t.dueAt && t.dueAt.getTime() < now).length;

  const kpis = [
    { label: "Open deals", value: String(openDeals.length), href: "/admin/crm/deals" },
    { label: "Pipeline value", value: `$${pipelineUsd.toLocaleString()}`, href: "/admin/crm/deals" },
    { label: "Won value", value: `$${wonUsd.toLocaleString()}`, href: "/admin/crm/deals" },
    {
      label: overdue > 0 ? `Open tasks (${overdue} overdue)` : "Open tasks",
      value: String(openTasks.length),
      href: "/admin/crm/tasks",
    },
    { label: "Contacts", value: String(contactCount), href: "/admin/crm/contacts" },
  ];

  return (
    <div>
      <CrmSubnav active="/admin/crm" />

      {/* KPIs */}
      <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {kpis.map((k) => (
          <Link key={k.label} href={k.href} className="card !p-4 text-center hover:border-brand-300">
            <div className="text-2xl font-bold">{k.value}</div>
            <div className="mt-1 text-xs text-navy-900/70">{k.label}</div>
          </Link>
        ))}
      </div>

      {/* Deal pipeline */}
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-xl font-bold">Pipeline</h2>
        <Link href="/admin/crm/deals" className="text-sm font-semibold text-brand-600">
          Open the board →
        </Link>
      </div>
      <div className="mb-10 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {DEAL_STAGES.map((stage) => {
          const column = deals.filter((d) => d.stage === stage);
          const usd = column.reduce((sum, d) => sum + (d.valueUsd ?? 0), 0);
          return (
            <Link key={stage} href="/admin/crm/deals" className="card !p-4 text-center hover:border-brand-300">
              <div className="text-3xl font-bold">{column.length}</div>
              <div className="mt-1 text-xs text-navy-900/70">{DEAL_STAGE_LABELS[stage]}</div>
              {usd > 0 && <div className="mt-1 text-xs text-navy-900/50">${usd.toLocaleString()}</div>}
            </Link>
          );
        })}
      </div>

      <div className="grid gap-8 lg:grid-cols-3">
        {/* Tasks due */}
        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold">Tasks</h2>
            <Link href="/admin/crm/tasks" className="text-sm font-semibold text-brand-600">View all →</Link>
          </div>
          {openTasks.length === 0 ? (
            <div className="card text-sm text-navy-900/70">No open tasks.</div>
          ) : (
            <div className="space-y-3">
              {openTasks.map((t) => (
                <div key={t.id} className="card flex items-center gap-3 !p-4">
                  <form action={toggleTask}>
                    <input type="hidden" name="taskId" value={t.id} />
                    <button
                      aria-label="Mark as done"
                      className="flex h-5 w-5 items-center justify-center rounded-full border border-navy-900/30 text-xs text-transparent hover:border-emerald-500"
                    >
                      ✓
                    </button>
                  </form>
                  <div className="min-w-0 text-sm">
                    <div className="font-medium">{t.title}</div>
                    <div className="text-xs text-navy-900/60">
                      {t.dueAt && (
                        <span className={t.dueAt.getTime() < now ? "font-semibold text-red-600" : ""}>
                          {t.dueAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                        </span>
                      )}
                      {t.contact && <> · {t.contact.name}</>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Upcoming appointments */}
        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold">Appointments</h2>
            <Link href="/admin/crm/appointments" className="text-sm font-semibold text-brand-600">View all →</Link>
          </div>
          {upcoming.length === 0 ? (
            <div className="card text-sm text-navy-900/70">No upcoming appointments.</div>
          ) : (
            <div className="space-y-3">
              {upcoming.map((a) => (
                <div key={a.id} className="card flex items-center justify-between !p-4">
                  <div>
                    <div className="text-sm font-medium">{a.contact.name}</div>
                    <div className="text-xs text-navy-900/70">
                      {a.typeLabel} ·{" "}
                      {a.startsAt.toLocaleString("en-US", {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </div>
                  </div>
                  <StatusBadge value={a.status} />
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Recent contacts + lead import */}
        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold">Contacts</h2>
            <form action={importLeads}>
              <button className="btn-outline !py-2 text-xs">
                Import {leadCount} Lead{leadCount === 1 ? "" : "s"} →
              </button>
            </form>
          </div>
          {contacts.length === 0 ? (
            <div className="card text-sm text-navy-900/70">
              No contacts yet. Click Import Leads to pull in your marketing
              leads; contacts are also created automatically when someone books
              a call.
            </div>
          ) : (
            <div className="space-y-3">
              {contacts.map((c) => (
                <Link
                  key={c.id}
                  href={`/admin/crm/contacts/${c.id}`}
                  className="card flex items-center justify-between !p-4 hover:border-brand-300"
                >
                  <div>
                    <div className="text-sm font-medium">{c.name}</div>
                    <div className="text-xs text-navy-900/70">{c.email}</div>
                  </div>
                  <StatusBadge value={c.stage} />
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
