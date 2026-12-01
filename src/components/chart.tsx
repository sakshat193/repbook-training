'use client';
import { formatDate } from '@/lib/domain';
export default function Chart({ points, unit, label }: { points: { date: string; value: number }[]; unit: string; label: string }) {
  if (!points.length) return <div className="chart-empty"><span className="empty-spark">↗</span><p>Your first entry starts the story.</p><small>Your trend will appear here as you log.</small></div>;
  const values = points.map(p => p.value);
  const min = Math.min(...values), max = Math.max(...values), padding = Math.max((max - min) * .25, unit === 'kg' ? .5 : 1);
  const bottom = Math.max(0, min - padding), top = max + padding;
  const dates = points.map(p => new Date(`${p.date}T12:00:00Z`).valueOf());
  const start = Math.min(...dates), span = Math.max(86400000, Math.max(...dates) - start);
  const xy = points.map((p, i) => [42 + (dates[i] - start) / span * 448, 148 - (p.value - bottom) / (top - bottom) * 120]);
  const path = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x},${y}`).join(' ');
  return <div className="chart"><svg viewBox="0 0 510 195" role="img" aria-label={`${label}: ${points.map(p => `${formatDate(p.date, true)}, ${p.value} ${unit}`).join('; ')}`}>
    {[0, .5, 1].map((f, i) => <g key={i}><line x1="42" y1={28 + f * 120} x2="490" y2={28 + f * 120} stroke="#e7edf5" strokeDasharray="4 5"/><text x="0" y={32 + f * 120} fill="#62738a" fontSize="11">{(top - f * (top - bottom)).toFixed(unit === 'kg' ? 1 : 0)}</text></g>)}
    <path d={`${path} L${xy.at(-1)![0]},148 L42,148 Z`} fill="#225ad5" opacity=".06"/>
    <path d={path} fill="none" stroke="#225ad5" strokeWidth="2.5" strokeLinejoin="round"/>
    {xy.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={i === xy.length - 1 ? 4.5 : 2.5} fill="#225ad5"><title>{formatDate(points[i].date, true)}: {points[i].value} {unit}</title></circle>)}
    <text x="42" y="181" fill="#62738a" fontSize="11">{formatDate(points[0].date, true)}</text>
    <text x="490" y="181" textAnchor="end" fill="#62738a" fontSize="11">{points.length > 1 ? formatDate(points.at(-1)!.date, true) : ''}</text>
  </svg></div>;
}
