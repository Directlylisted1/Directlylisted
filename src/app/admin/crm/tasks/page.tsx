import Link from "next/link";
import { db } from "@/lib/db";
import { CrmSubnav } from "@/components/CrmSubnav";
import { createTask, deleteTask, toggleTask } from "@/lib/crm-actions";

export const metadata = { title: "Tasks — CRM — Directly Listed" };

function dueLabel(dueAt: Date | null) {
  if (!dueAt) return null;
  const overdue = dueAt.getTime() < Date.now();
  return (
    <span className={overdue ? "font-semibold text-red-600" : "text-navy-900/60"}>
      {overdue ? "Overdue · " : "Due "}
      {dueAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}
    </span>
  );
}

export default async function CrmTasksPage() {
  const [tasks, contacts, deals] = await Promise.all([
    db.crmTask.findMany({
      include: { contact: { select: { id: true, name: true } }, deal: { select: { title: true } } },
      orderBy: [{ done: "asc" }, { dueAt: "asc" }, { createdAt: "desc" }],
    }),
    db.crmContact.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    db.crmDeal.findMany({
      where: { stage: { notIn: ["WON", "LOST"] } },
      orderBy: { title: "asc" },
      select: { id: true, title: true },
    }),
  ]);

  const open = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done);

  const row = (t: (typeof tasks)[number]) => (
    <div key={t.id} className="card flex items-center gap-4 !p-4">
      <form action={toggleTask}>
        <input type="hidden" name="taskId" value={t.id} />
        <button
          aria-label={t.done ? "Mark as not done" : "Mark as done"}
          className={`flex h-6 w-6 items-center justify-center rounded-full border text-xs ${
            t.done
              ? "border-emerald-500 bg-emerald-500 text-white"
              : "border-navy-900/30 text-transparent hover:border-emerald-500"
          }`}
        >
          ✓
        </button>
      </form>
      <div className="min-w-0 flex-1">
        <div className={`text-sm font-medium ${t.done ? "text-navy-900/50 line-through" : ""}`}>
          {t.title}
        </div>
        <div className="mt-0.5 flex flex-wrap gap-2 text-xs">
          {dueLabel(t.dueAt)}
          {t.contact && (
            <Link href={`/admin/crm/contacts/${t.contact.id}`} className="text-brand-600">
              {t.contact.name}
            </Link>
          )}
          {t.deal && <span className="text-navy-900/60">Deal: {t.deal.title}</span>}
        </div>
      </div>
      <form action={deleteTask}>
        <input type="hidden" name="taskId" value={t.id} />
        <button className="text-xs text-red-600/80 hover:text-red-700">Delete</button>
      </form>
    </div>
  );

  return (
    <div>
      <CrmSubnav active="/admin/crm/tasks" />

      <div className="mb-6 flex items-center justify-between">
        <h2 className="text-xl font-bold">Tasks</h2>
        <span className="text-sm text-navy-900/70">{open.length} open</span>
      </div>

      <details className="card mb-6 !p-5" open={tasks.length === 0}>
        <summary className="cursor-pointer text-sm font-bold">+ New task</summary>
        <form action={createTask} className="mt-4 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]">
          <div>
            <label htmlFor="t-title" className="label">Task</label>
            <input id="t-title" name="title" required className="input" placeholder="Send proposal to Acme" />
          </div>
          <div>
            <label htmlFor="t-due" className="label">Due date</label>
            <input id="t-due" name="dueAt" type="date" className="input" />
          </div>
          <div>
            <label htmlFor="t-contact" className="label">Contact</label>
            <select id="t-contact" name="contactId" className="input" defaultValue="">
              <option value="">—</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="t-deal" className="label">Deal</label>
            <select id="t-deal" name="dealId" className="input" defaultValue="">
              <option value="">—</option>
              {deals.map((d) => (
                <option key={d.id} value={d.id}>{d.title}</option>
              ))}
            </select>
          </div>
          <button className="btn-dark !py-2.5 text-xs">Add</button>
        </form>
      </details>

      {open.length === 0 ? (
        <div className="card mb-8 text-sm text-navy-900/70">No open tasks. 🎉</div>
      ) : (
        <div className="mb-8 space-y-3">{open.map(row)}</div>
      )}

      {done.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-semibold text-navy-900/60">
            Completed ({done.length})
          </summary>
          <div className="mt-3 space-y-3">{done.map(row)}</div>
        </details>
      )}
    </div>
  );
}
