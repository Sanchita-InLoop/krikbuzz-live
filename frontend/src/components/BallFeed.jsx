import { Sparkles, AlertCircle } from 'lucide-react';
import { formatOverBall, getDeliveryBadge } from '../lib/format';

export function BallFeed({ balls, loading, error, onRetry }) {
  if (loading && balls.length === 0) {
    return (
      <section aria-label="Ball by ball feed loading" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <h2 className="mb-4 text-sm font-bold text-slate-900">Ball-by-ball commentary</h2>
        <div className="space-y-3 animate-pulse">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="flex gap-3 border-b border-slate-100 pb-3">
              <div className="h-9 w-9 shrink-0 rounded-full bg-slate-200" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-32 rounded bg-slate-200" />
                <div className="h-3.5 w-4/5 rounded bg-slate-200" />
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Live ball-by-ball commentary" className="rounded-2xl border border-slate-200 bg-white shadow-xs">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
        <h2 className="text-sm font-bold text-slate-900">Ball-by-ball commentary</h2>
        <span className="text-xs font-medium text-slate-400 tabular-nums">
          {balls.length} {balls.length === 1 ? 'delivery' : 'deliveries'}
        </span>
      </div>

      {error && (
        <div role="alert" className="m-4 flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="rounded-lg bg-white px-2.5 py-1 font-semibold text-red-700 border border-red-200 hover:bg-red-100"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {balls.length === 0 ? (
        <div className="px-5 py-12 text-center">
          <p className="text-sm font-medium text-slate-700">No deliveries bowled yet</p>
          <p className="mt-1 text-xs text-slate-400">
            The live simulator delivers a new ball every 3 seconds.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto clean-scroll" aria-live="polite">
          {balls.map((ball) => {
            const badge = getDeliveryBadge(ball);
            return (
              <li
                key={ball.seq}
                className="animate-ball-in flex gap-3.5 px-5 py-3.5 transition hover:bg-slate-50/70"
              >
                <div className="flex flex-col items-center shrink-0 pt-0.5 w-11">
                  <span className="text-xs font-bold text-slate-700 tabular-nums">
                    {formatOverBall(ball)}
                  </span>
                  <span className="text-[10px] font-medium text-slate-400 tabular-nums">
                    #{ball.seq}
                  </span>
                </div>

                <span
                  className={`mt-0.5 inline-flex h-8 min-w-8 shrink-0 items-center justify-center rounded-full px-2 text-xs font-bold tabular-nums ${badge.className}`}
                >
                  {badge.label}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className="font-semibold text-slate-900">
                      {ball.bowler || 'Bowler'} to {ball.batsman || 'Batter'}
                    </span>
                    <span className="text-slate-400">•</span>
                    <span className="text-[11px] font-medium text-slate-500">
                      Inn {ball.innings}
                    </span>
                    {!ball.is_legal && (
                      <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 border border-amber-100">
                        {ball.extra_type || 'EXTRA'} • re-bowl
                      </span>
                    )}
                    {ball.is_wicket === 1 && (
                      <span className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-red-700 border border-red-100">
                        OUT
                      </span>
                    )}
                  </div>

                  {ball.commentary ? (
                    <p className="mt-1 text-sm leading-snug text-slate-600">{ball.commentary}</p>
                  ) : (
                    <p className="mt-1 inline-flex items-center gap-1.5 text-xs italic text-slate-400">
                      <Sparkles className="h-3 w-3 text-emerald-500 animate-pulse" />
                      Generating commentary…
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
