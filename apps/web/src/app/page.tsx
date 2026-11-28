export default function Home() {
  return (
    <main className="min-h-screen bg-slate-950 px-6 py-10 text-slate-100 sm:px-10 lg:px-16">
      <div className="mx-auto flex max-w-6xl flex-col gap-16">
        <header className="flex items-center justify-between">
          <span className="text-sm font-semibold tracking-[0.2em] text-cyan-300">
            INVOICE INTELLIGENCE AI
          </span>
          <span className="rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-300">
            Enterprise AP automation
          </span>
        </header>

        <section className="grid gap-12 lg:grid-cols-[1fr_1.1fr] lg:items-center">
          <div>
            <p className="mb-4 text-sm font-medium text-cyan-300">Accounts payable, made visible</p>
            <h1 className="max-w-xl text-4xl font-semibold tracking-tight text-white sm:text-5xl">
              Trusted control over every invoice decision.
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-slate-300">
              Invoice Intelligence AI brings invoices, purchase orders, and goods receipts together to help finance teams identify exceptions before they become costly.
            </p>
          </div>

          <section
            aria-label="Dashboard preview placeholder"
            className="rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl shadow-cyan-950/40"
          >
            <div className="mb-6 flex items-center justify-between">
              <div>
                <p className="text-sm text-slate-400">Operations overview</p>
                <h2 className="mt-1 text-xl font-semibold text-white">Dashboard preview</h2>
              </div>
              <span className="h-3 w-3 rounded-full bg-emerald-400" aria-label="System status available" />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <PreviewMetric label="Invoices reviewed" value="—" />
              <PreviewMetric label="Matched" value="—" />
              <PreviewMetric label="Needs attention" value="—" />
            </div>
            <div className="mt-5 h-36 rounded-xl border border-dashed border-slate-600 bg-slate-950/60 p-4">
              <div className="h-2 w-24 rounded bg-slate-700" />
              <div className="mt-5 grid h-20 grid-cols-6 items-end gap-2">
                {[34, 56, 43, 72, 50, 84].map((height) => (
                  <div key={height} className="rounded-t bg-cyan-500/70" style={{ height: `${height}%` }} />
                ))}
              </div>
            </div>
          </section>
        </section>
      </div>
    </main>
  );
}

function PreviewMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-700 bg-slate-800/70 p-3">
      <p className="text-xs text-slate-400">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-slate-200">{value}</p>
    </div>
  );
}
