import { memo } from 'react';
import { Zap } from 'lucide-react';
import { getMetricStatus, getMetricColor } from '../../../../utils/helpers';

export const SvgSparkline = memo(({ data = [], color = '#60bf71', height = 36 }) => {
  if (!data || data.length < 2) {
    return (
      <div className="h-9 w-full rounded-lg bg-slate-950/30 flex items-center justify-center border border-slate-800/40 text-[10px] text-slate-500 italic">
        Awaiting live trend...
      </div>
    );
  }

  const values = data.map((d) =>
    typeof d === 'object' && d !== null ? d.value ?? 0 : Number(d) || 0
  );
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max === min ? 1 : max - min;
  const width = 220;
  const padding = 3;
  const usableHeight = height - padding * 2;

  const points = values.map((val, idx) => {
    const x = (idx / (values.length - 1)) * width;
    const y = height - padding - ((val - min) / range) * usableHeight;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const polylinePoints = points.join(' ');
  const areaPoints = `0,${height} ${polylinePoints} ${width},${height}`;
  const lastPoint = points[points.length - 1]?.split(',') || [];
  const safeColorKey = color.replace(/[^a-zA-Z0-9]/g, '');

  return (
    <div className="relative w-full overflow-hidden rounded-lg bg-slate-950/50 border border-slate-800/50 py-1 px-1">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-9 overflow-visible"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={`grad-spark-${safeColorKey}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.35" />
            <stop offset="100%" stopColor={color} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <polygon points={areaPoints} fill={`url(#grad-spark-${safeColorKey})`} />
        <polyline
          fill="none"
          stroke={color}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={polylinePoints}
        />
        {lastPoint.length === 2 && (
          <circle
            cx={lastPoint[0]}
            cy={lastPoint[1]}
            r="3"
            fill={color}
            className="animate-pulse"
          />
        )}
      </svg>
    </div>
  );
});

const BG_COLOR_MAP = {
  'text-emerald-400': 'bg-emerald-500/10 border-emerald-500/20',
  'text-yellow-400': 'bg-yellow-500/10 border-yellow-500/20',
  'text-red-400': 'bg-red-500/10 border-red-500/20',
  'text-slate-500': 'bg-slate-500/10 border-slate-500/20',
};

export const BigMetric = memo(
  (props) => {
    const { label, value, unit, icon: IconComponent, type, isOnline = true } = props;
    const numValue = value === null || value === undefined || value === '' ? null : Number(value);
    const isValValid =
      numValue !== null && Number.isFinite(numValue) && (type === 'default' ? true : numValue > 0);
    const safeValue = isValValid ? numValue : null;
    const status = isOnline && safeValue != null ? getMetricStatus(type, safeValue) : 'offline';
    const color =
      isOnline && safeValue != null && status !== 'offline'
        ? getMetricColor(status)
        : 'text-slate-400';

    return (
      <div
        className={`rounded-2xl border p-4 ${BG_COLOR_MAP[color] || 'bg-slate-900/60 border-slate-800/80'} backdrop-blur-sm transition-colors duration-200`}
      >
        <div className="flex items-center gap-2.5">
          <div className={`rounded-lg p-1.5 ${color} bg-white/5`}>
            <IconComponent className="h-4 w-4" />
          </div>
          <span className="text-sm font-medium text-slate-400">{label}</span>
        </div>
        <div className="mt-3 flex items-baseline gap-1.5">
          {safeValue != null ? (
            <>
              <span className={`text-2xl font-bold tabular-nums ${color}`}>
                {type === 'ec'
                  ? safeValue
                  : type === 'ph'
                    ? safeValue.toFixed(2)
                    : String(label || '').toLowerCase().includes('tds')
                      ? Math.round(safeValue)
                      : safeValue.toFixed(1)}
              </span>
              <span className="text-sm text-slate-500">{unit}</span>
            </>
          ) : (
            <span className="text-base font-semibold text-slate-400 font-mono tracking-wider">
              N/A
            </span>
          )}
        </div>
        <div className="mt-1.5 flex items-center gap-1.5">
          <div
            className={`h-1.5 w-1.5 rounded-full ${
              !isOnline || safeValue == null || status === 'offline'
                ? 'bg-slate-500'
                : status === 'normal'
                  ? 'bg-emerald-400'
                  : status === 'warning'
                    ? 'bg-yellow-400'
                    : status === 'critical'
                      ? 'bg-red-400'
                      : 'bg-slate-500'
            }`}
          />
          <span className="text-xs text-slate-500 capitalize">
            {isOnline && safeValue != null && status !== 'offline' ? status : 'Offline'}
          </span>
        </div>
      </div>
    );
  },
  (prev, next) =>
    prev.value === next.value &&
    prev.label === next.label &&
    prev.unit === next.unit &&
    prev.type === next.type &&
    prev.isOnline === next.isOnline
);

export const EcMetricCard = memo(
  ({ label = 'Electrical Conductivity (EC)', ecVal, unit = 'mS/cm', isOnline = true }) => {
    const numEc = ecVal === null || ecVal === undefined || ecVal === '' ? null : Number(ecVal);
    const isValValid = numEc !== null && Number.isFinite(numEc) && numEc > 0;
    const effectiveEc = isValValid ? numEc : null;
    const tdsVal = effectiveEc != null ? Math.round(effectiveEc * 500) : null;
    const ecStatus = isOnline && effectiveEc != null ? getMetricStatus('ec', effectiveEc) : 'offline';
    const ecColor =
      isOnline && effectiveEc != null && ecStatus !== 'offline'
        ? getMetricColor(ecStatus)
        : 'text-slate-400';

    return (
      <div
        className={`rounded-2xl border p-4 ${BG_COLOR_MAP[ecColor] || 'bg-slate-900/60 border-slate-800/80'} backdrop-blur-sm transition-colors duration-200`}
      >
        <div className="flex items-center gap-2.5">
          <div className={`rounded-lg p-1.5 ${ecColor} bg-white/5`}>
            <Zap className="h-4 w-4" />
          </div>
          <span className="text-sm font-medium text-slate-400">{label}</span>
        </div>
        <div className="mt-3 flex items-baseline gap-1.5 flex-wrap">
          {effectiveEc != null ? (
            <>
              <span className={`text-2xl font-bold tabular-nums ${ecColor}`}>
                {effectiveEc}
              </span>
              <span className="text-sm text-slate-500">{unit}</span>
              {tdsVal != null && (
                <span className="text-sm text-slate-400 font-semibold font-mono">
                  ({tdsVal} ppm)
                </span>
              )}
            </>
          ) : (
            <span className="text-base font-semibold text-slate-400 font-mono tracking-wider">
              N/A
            </span>
          )}
        </div>
        <div className="mt-1.5 flex items-center gap-1.5">
          <div
            className={`h-1.5 w-1.5 rounded-full ${
              !isOnline || effectiveEc == null || ecStatus === 'offline'
                ? 'bg-slate-500'
                : ecStatus === 'normal'
                  ? 'bg-emerald-400'
                  : ecStatus === 'warning'
                    ? 'bg-yellow-400'
                    : ecStatus === 'critical'
                      ? 'bg-red-400'
                      : 'bg-slate-500'
            }`}
          />
          <span className="text-xs text-slate-500 capitalize">
            {isOnline && effectiveEc != null && ecStatus !== 'offline' ? ecStatus : 'Offline'}
          </span>
        </div>
      </div>
    );
  },
  (prev, next) =>
    prev.ecVal === next.ecVal && prev.label === next.label && prev.isOnline === next.isOnline
);

export const ChartSkeletonGrid = ({ count = 4 }) => (
  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
    {[...Array(count)].map((_, i) => (
      <div key={i} className="rounded-2xl border border-slate-700/30 bg-slate-800/30 p-4">
        <div className="skeleton mb-4 h-4 w-32 rounded" />
        <div className="skeleton h-48 w-full rounded-xl" />
      </div>
    ))}
  </div>
);
