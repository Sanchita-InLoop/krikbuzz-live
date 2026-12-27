import { Radio, RefreshCw, Play, Loader2 } from 'lucide-react';
import { getDeliveryBadge } from '../lib/format';

export function Scoreboard({
  match,
  scoreboard,
  balls,
  wsStatus,
  lastSeq,
  isAdmin,
  simulating,
  onSimulate,
  simError,
  loading,
}) {
  const recentBalls = balls.slice(0, 8).reverse();

  const statusMeta =
    wsStatus === 'connected'
      ? { label: 'Live WS', dot: 'bg-emerald-500', text: 'text-emerald-700', bg: 'bg-emerald-50 border-emerald-200' }
      : wsStatus === 'reconnecting'
        ? { label: 'Reconnecting', dot: 'bg-amber-500 animate-pulse', text: 'text-amber-700', bg: 'bg-amber-50 border-amber-200' }
        : wsStatus === 'connecting'
          ? { label: 'Connecting', dot: 'bg-sky-500 animate-pulse', text: 'text-sky-700', bg: 'bg-sky-50 border-sky-200' }
          : { label: 'Offline', dot: 'bg-slate-400', text: 'text-slate-600', bg: 'bg-slate-100 border-slate-200' };

  if (loading && !scoreboard) {
    return (
      <section aria-label="Live scoreboard loading" className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="animate-pulse space-y-4">
          <div className="h-4 w-40 rounded bg-slate-200" />
          <div className="h-10 w-52 rounded bg-slate-200" />
          <div className="flex gap-2">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="h-8 w-8 rounded-full bg-slate-200" />
            ))}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Live scoreboard"
      className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 rounded-md bg-red-50 px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider text-red-700 border border-red-100">
            <Radio className="h-3 w-3" />
            {match?.status || 'live'}
          </span>
          <h1 className="truncate text-sm font-semibold text-slate-800">
            {match?.title || 'Demo T20: India vs Australia'}
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <span
            aria-live="polite"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusMeta.bg} ${statusMeta.text}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dot}`} />
            {statusMeta.label}
            {wsStatus === 'reconnecting' && <RefreshCw className="h-3 w-3 animate-spin" />}
          </span>
          <span className="hidden sm:inline text-[11px] font-medium text-slate-400 tabular-nums">
            seq #{lastSeq}
          </span>
        </div>
      </div>

      <div className="px-5 py-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <span>{scoreboard?.batting_team || match?.team_a || 'India'}</span>
              <span className="text-slate-300">•</span>
              <span>
                Innings {scoreboard?.innings ?? 1}
                {scoreboard?.cycle > 1 ? ` (Cycle ${scoreboard.cycle})` : ''}
              </span>
            </div>

            <div className="mt-1 flex items-baseline gap-3 tabular-nums">
              <span className="text-4xl font-extrabold tracking-tight text-slate-900 sm:text-5xl">
                {scoreboard?.runs ?? 0}/{scoreboard?.wickets ?? 0}
              </span>
              <span className="text-lg font-semibold text-slate-500">
                ({scoreboard?.overs ?? '0.0'} ov)
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums">
              <span>
                CRR <strong className="font-semibold text-slate-900">{(scoreboard?.run_rate ?? 0).toFixed(2)}</strong>
              </span>
              <span>
                Extras <strong className="font-semibold text-slate-900">{scoreboard?.extras ?? 0}</strong>
              </span>
              <span>
                vs <strong className="font-semibold text-slate-900">{scoreboard?.bowling_team || match?.team_b || 'Australia'}</strong>
              </span>
              {scoreboard?.target != null && (
                <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800">
                  Target {scoreboard.target}
                </span>
              )}
            </div>
          </div>

          {isAdmin && (
            <div className="flex flex-col items-start sm:items-end gap-1">
              <button
                type="button"
                onClick={onSimulate}
                disabled={simulating}
                aria-label="Simulate next delivery as admin"
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {simulating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
                Bowl next ball
              </button>
              {simError && (
                <p role="alert" className="text-xs font-medium text-red-600">
                  {simError}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
          <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Recent
          </span>
          {recentBalls.length === 0 ? (
            <span className="text-xs text-slate-400">Waiting for first ball…</span>
          ) : (
            recentBalls.map((ball) => {
              const badge = getDeliveryBadge(ball);
              return (
                <span
                  key={ball.seq}
                  title={`Seq #${ball.seq} • ${ball.bowler || ''} to ${ball.batsman || ''}`}
                  className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full px-2 text-xs font-bold tabular-nums ${badge.className}`}
                >
                  {badge.label}
                </span>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}
