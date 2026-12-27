import { useState } from 'react';
import { Lock, CheckCircle2, Trophy, Loader2 } from 'lucide-react';
import { api } from '../lib/api';

const BUCKETS = [
  { value: '0-5', label: '0–5 runs', desc: 'Quiet over' },
  { value: '6-10', label: '6–10 runs', desc: 'Steady over' },
  { value: '11+', label: '11+ runs', desc: 'Big over' },
];

export function PredictionsPanel({
  matchId,
  scoreboard,
  user,
  predictions,
  loading,
  error,
  onSubmitted,
  onOpenAuth,
}) {
  const [selected, setSelected] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');

  const targetInnings = scoreboard?.innings ?? 1;
  const targetOver = scoreboard?.next_open_over ?? 1;

  const existingForTarget = predictions.find(
    (p) => p.innings === targetInnings && p.over === targetOver
  );

  async function handlePredict(bucket) {
    if (!user) {
      onOpenAuth('login');
      return;
    }
    setSelected(bucket);
    setSubmitError('');
    setSubmitSuccess('');
    setSubmitting(true);
    try {
      const result = await api.submitPrediction(matchId, {
        innings: targetInnings,
        over: targetOver,
        bucket,
      });
      setSubmitSuccess(`Locked in ${bucket} for Over ${targetOver}!`);
      onSubmitted?.(result.prediction);
    } catch (err) {
      setSubmitError(err.message || 'Could not submit prediction');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
              Next open over
            </p>
            <h3 className="text-base font-bold text-slate-900 tabular-nums">
              Innings {targetInnings} • Over {targetOver}
            </h3>
          </div>
          {existingForTarget ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-800">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Submitted
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-medium text-slate-500 border border-slate-200">
              <Lock className="h-3 w-3" />
              Locks on ball 1
            </span>
          )}
        </div>

        <p className="mt-1.5 text-xs text-slate-500">
          Predict total runs in Over {targetOver}. Exact: <strong>10 pts</strong> • Adjacent: <strong>3 pts</strong>.
        </p>

        <div className="mt-4 grid grid-cols-3 gap-2">
          {BUCKETS.map((b) => {
            const isPicked = existingForTarget?.bucket === b.value;
            const disabled = submitting || Boolean(existingForTarget);
            return (
              <button
                key={b.value}
                type="button"
                disabled={disabled}
                onClick={() => handlePredict(b.value)}
                aria-label={`Predict ${b.label} for innings ${targetInnings} over ${targetOver}`}
                className={`flex flex-col items-center rounded-xl border px-2 py-3 text-center transition ${
                  isPicked
                    ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                    : existingForTarget
                      ? 'border-slate-200 bg-white text-slate-400 cursor-not-allowed opacity-70'
                      : 'border-slate-200 bg-white text-slate-800 hover:border-emerald-500 hover:bg-emerald-50'
                }`}
              >
                {submitting && selected === b.value && !existingForTarget ? (
                  <Loader2 className="h-4 w-4 animate-spin mb-1" />
                ) : (
                  <span className="text-sm font-bold tabular-nums">{b.label}</span>
                )}
                <span className={`mt-0.5 text-[10px] ${isPicked ? 'text-emerald-100' : 'text-slate-400'}`}>
                  {isPicked ? 'Your pick' : b.desc}
                </span>
              </button>
            );
          })}
        </div>

        {!user && (
          <p className="mt-3 text-xs text-slate-500">
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="font-semibold text-emerald-700 underline underline-offset-2 hover:text-emerald-800"
            >
              Log in or sign up
            </button>{' '}
            to submit predictions and climb the leaderboard.
          </p>
        )}

        {submitError && (
          <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
            {submitError}
          </div>
        )}

        {submitSuccess && !submitError && (
          <div role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            {submitSuccess}
          </div>
        )}
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Your predictions
          </h4>
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
        </div>

        {error && (
          <div role="alert" className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        {!user ? (
          <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-400">
            Sign in to track your over picks and points.
          </p>
        ) : predictions.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-400">
            No predictions yet — pick a bucket for Over {targetOver} above!
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {predictions.slice(0, 6).map((p) => (
              <li key={p.id} className="flex items-center justify-between px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2 tabular-nums">
                  <span className="font-semibold text-slate-800">
                    Inn {p.innings} • Ov {p.over}
                  </span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 font-semibold text-slate-700">
                    {p.bucket}
                  </span>
                </div>
                {p.points == null ? (
                  <span className="text-[11px] font-medium text-amber-600">Pending</span>
                ) : (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                      p.points === 10
                        ? 'bg-emerald-100 text-emerald-800'
                        : p.points === 3
                          ? 'bg-sky-100 text-sky-800'
                          : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {p.points === 10 && <Trophy className="h-3 w-3" />}
                    +{p.points} pts
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
