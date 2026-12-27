export function getDeliveryBadge(ball) {
  if (!ball) return { label: '·', className: 'bg-slate-100 text-slate-600' };
  if (ball.is_wicket) {
    return { label: 'W', className: 'bg-red-600 text-white shadow-sm shadow-red-200' };
  }
  if (ball.extra_type === 'WD') {
    const total = (ball.runs || 0) + (ball.extras || 1);
    return { label: total > 1 ? `${total}WD` : 'WD', className: 'bg-amber-100 text-amber-800 border border-amber-200' };
  }
  if (ball.extra_type === 'NB') {
    const total = (ball.runs || 0) + (ball.extras || 1);
    return { label: total > 1 ? `${total}NB` : 'NB', className: 'bg-amber-100 text-amber-800 border border-amber-200' };
  }
  if (ball.extra_type === 'LB') {
    return { label: 'LB', className: 'bg-slate-200 text-slate-700' };
  }
  if (ball.runs === 6) {
    return { label: '6', className: 'bg-emerald-600 text-white shadow-sm shadow-emerald-200' };
  }
  if (ball.runs === 4) {
    return { label: '4', className: 'bg-sky-600 text-white shadow-sm shadow-sky-200' };
  }
  if (ball.runs === 0) {
    return { label: '0', className: 'bg-slate-100 text-slate-600 border border-slate-200' };
  }
  return { label: String(ball.runs), className: 'bg-slate-800 text-white' };
}

export function formatOverBall(ball) {
  if (!ball) return '0.0';
  return `${Math.max(0, ball.over - 1)}.${ball.ball}`;
}

export function formatTime(iso) {
  if (!iso) return '';
  const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
