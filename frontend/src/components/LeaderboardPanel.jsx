import { Trophy, RefreshCw } from 'lucide-react';

export function LeaderboardPanel({ leaderboard, currentUserId, loading, error, onRefresh }) {
  if (loading && leaderboard.length === 0) {
    return (
      <div className="space-y-2 animate-pulse" aria-label="Leaderboard loading">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-11 rounded-xl bg-slate-100" />
        ))}
      </div>
    );
  }

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Trophy className="h-4 w-4 text-amber-500" />
          <h3 className="text-sm font-bold text-slate-900">Prediction leaderboard</h3>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh leaderboard"
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {leaderboard.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 px-4 py-10 text-center">
          <p className="text-sm font-medium text-slate-600">No scores on the board yet</p>
          <p className="mt-1 text-xs text-slate-400">
            Submit an over prediction — points update automatically when each over ends.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-100">
              <tr>
                <th className="py-2.5 pl-3 pr-2 font-semibold">#</th>
                <th className="py-2.5 px-2 font-semibold">Fan</th>
                <th className="py-2.5 px-2 text-right font-semibold">Exact</th>
                <th className="py-2.5 pl-2 pr-3 text-right font-semibold">Pts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {leaderboard.map((row) => {
                const isMe = currentUserId && row.user_id === currentUserId;
                return (
                  <tr
                    key={row.user_id}
                    className={isMe ? 'bg-emerald-50/70' : 'hover:bg-slate-50'}
                  >
                    <td className="py-2.5 pl-3 pr-2 tabular-nums">
                      <span
                        className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                          row.rank === 1
                            ? 'bg-amber-100 text-amber-800'
                            : row.rank === 2
                              ? 'bg-slate-200 text-slate-700'
                              : row.rank === 3
                                ? 'bg-orange-100 text-orange-800'
                                : 'text-slate-500'
                        }`}
                      >
                        {row.rank}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-medium text-slate-900">
                      <span className="truncate">{row.name}</span>
                      {isMe && (
                        <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                          You
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-500 tabular-nums">
                      {row.exact_hits}/{row.predictions_count}
                    </td>
                    <td className="py-2.5 pl-2 pr-3 text-right font-bold text-slate-900 tabular-nums">
                      {row.total_points}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
