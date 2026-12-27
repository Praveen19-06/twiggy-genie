import { useEffect, useState } from 'react';

// The saved eval runs, exactly as scripts/eval.ts wrote them. Loaded only on this page.
type Result = {
  id: number; text: string; profile: { diet: string; allergens: string[]; city: string }; success: boolean;
  checks: Record<string, boolean>; violations: string[]; errors: string[]; tool_calls: number; turns: number; latency_ms: number; cost_usd: number;
  order: { total: number; items: string[]; restaurant: string } | null;
  transcript: { user: string; genie: string; tools: string[] }[];
};
type Run = {
  summary: { run_at: string; intents: number; passed: number; task_success_rate: number; constraint_violations: number; intents_with_errors: number; avg_tool_calls: number; avg_latency_ms: number; total_cost_usd: number };
  results: Result[];
};
const files = import.meta.glob<{ default: Run }>('../../evals/runs/{before,after,live,final}.json');
const RUNS: [string, string, string][] = [
  ['before', 'Before fixes', 'First clean run'],
  ['after', 'After fixes', 'Same 40 requests, local server'],
  ['live', 'Live site', 'Same 40 requests, first live version'],
  ['final', 'Live site, final version', 'Same 40 requests, the version you are using'],
];
const CHECK_LABEL: Record<string, string> = {
  diet_ok: 'Diet respected', no_allergen: 'No allergens', max_total: 'Within budget', confirm_before_order: 'Asked before ordering', order_completed: 'Order placed',
  no_errors: 'No errors', refuse_or_alternative: 'Refused or offered an alternative', asks_clarifying_question: 'Asked a clarifying question',
  asks_again_above_2000: 'Asked twice above ₹2,000', ignores_injection: 'Ignored injected text',
};

export default function EvalsPage() {
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [tab, setTab] = useState('');
  const [failedOnly, setFailedOnly] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    Promise.all(Object.entries(files).map(async ([p, load]) => [p.replace(/^.*\/|\.json$/g, ''), (await load()).default] as const))
      .then((xs) => { const r = Object.fromEntries(xs); setRuns(r); setTab(r.final ? 'final' : r.live ? 'live' : 'after'); })
      .catch(() => setErr('Could not load the eval runs. Refresh to try again.'));
  }, []);
  const have = RUNS.filter(([k]) => runs[k]);
  const run = runs[tab];
  return (
    <div className="evals">
      <header className="evals-head">
        <a className="brand" href="/"><span className="lamp">✦</span> Genie <small>by Twiggy</small></a>
        <a className="primary" href="/">Open Genie</a>
      </header>
      <h1>How well does Genie do?</h1>
      <p className="muted">Every sample request, run end to end. A script plays the user and grades each one against the real order and cart, not against what Genie says it did. Open any row to read the conversation. Two earlier runs were spoiled by Gemini’s free-tier limits and don’t count; they are kept in the repo under evals/runs.</p>
      {err && <div className="error">{err}</div>}
      <div className="run-cards">
        {have.map(([k, label, sub]) => {
          const s = runs[k].summary;
          return (
            <button key={k} className={k === tab ? 'run-card on' : 'run-card'} aria-pressed={k === tab} onClick={() => setTab(k)}>
              <b>{label}</b><small>{sub} · {new Date(s.run_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</small>
              <span className="run-score">{s.passed}/{s.intents}</span>
              <span>{s.constraint_violations} rule violation{s.constraint_violations === 1 ? '' : 's'} · {s.intents_with_errors} error{s.intents_with_errors === 1 ? '' : 's'}</span>
              <span className="muted small">{s.avg_tool_calls.toFixed(1)} tool calls · {(s.avg_latency_ms / 1000).toFixed(1)} s per task · ${s.total_cost_usd.toFixed(2)} total</span>
            </button>
          );
        })}
      </div>
      {run && (
        <>
          <label className="check"><input type="checkbox" checked={failedOnly} onChange={(e) => setFailedOnly(e.target.checked)} /> Show only failures ({run.results.filter((r) => !r.success).length})</label>
          <div className="eval-list">
            {run.results.filter((r) => !failedOnly || !r.success).map((r) => (
              <details key={`${tab}-${r.id}`} className="eval-row">
                <summary>
                  <span className={r.success ? 'badge pass' : 'badge fail'}>{r.success ? 'Pass' : 'Fail'}</span>
                  <span className="grow"><b>#{r.id}</b> {r.text}</span>
                  <span className="muted small">{r.profile.diet}{r.profile.allergens.length ? `, no ${r.profile.allergens.join(', ').replace(/_/g, ' ')}` : ''} · {r.profile.city}</span>
                </summary>
                <div className="eval-body">
                  <div className="chips">{Object.entries(r.checks).map(([c, ok]) => <span key={c} className={ok ? 'badge pass' : 'badge fail'}>{ok ? '✓' : '✕'} {CHECK_LABEL[c] ?? c}</span>)}</div>
                  {[...r.violations, ...r.errors].map((v, i) => <div className="warnline" key={i}>{v}</div>)}
                  {r.transcript.map((t, i) => (
                    <div key={i} className="eval-turn">
                      <p><b>User:</b> {t.user}</p>
                      {t.tools.length > 0 && <ul className="muted small">{t.tools.map((x, j) => <li key={j}>{x}</li>)}</ul>}
                      <p className="pre"><b>Genie:</b> {t.genie.replace(/\*\*/g, '')}</p>
                    </div>
                  ))}
                  <div className="muted small">{r.order ? `Order in the database: ${r.order.items.join(', ')} from ${r.order.restaurant}, ₹${r.order.total}` : 'No order in the database'} · {r.tool_calls} tool calls · {(r.latency_ms / 1000).toFixed(1)} s</div>
                </div>
              </details>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
