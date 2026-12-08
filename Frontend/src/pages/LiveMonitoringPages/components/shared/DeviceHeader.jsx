import { ChevronDown, Clock, RefreshCw } from 'lucide-react';
import { formatTimestamp } from '../../../../utils/helpers';

const CATEGORY_LABELS = {
  office_control: 'Office Control',
  controlling: 'InHydro Controller',
  itc_polyhouse: 'ITC Polyhouse',
  cold_storage: 'Cold Storage',
  fertigation: 'Fertigation',
  banaras: 'Banaras Setup',
  rp4iot: 'Climate / RP4IoT',
  awasthi_farm: 'Awasthi Farm',
  reetika_farm: 'Reetika Farm',
  almora: 'Almora Setup',
  monit: 'Monit / Dosing',
  standard: 'Standard Sensor',
};

const DeviceHeader = ({
  allDevices,
  selectedDeviceId,
  onDeviceChange,
  deviceMeta,
  monitorCategory,
  isDeviceOnline,
  lastUpdated,
  loading,
  hasNewData,
  onRefresh,
}) => {
  const isBlocked = deviceMeta?.status === 'blocked';
  const categoryLabel = CATEGORY_LABELS[monitorCategory] || 'Live Monitor';

  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4 sm:p-5 backdrop-blur-md space-y-3.5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Left: Device Selector, Online Badge & Module Tag */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[220px] sm:min-w-[280px]">
            <select
              value={selectedDeviceId}
              onChange={(e) => onDeviceChange(e.target.value)}
              className="w-full appearance-none rounded-xl border border-slate-700/80 bg-slate-950/90 pl-3.5 pr-10 py-2 text-sm font-semibold text-white outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 cursor-pointer transition-colors"
            >
              <option value="" disabled>
                Select a device...
              </option>
              {allDevices.map((d) => (
                <option key={d._id} value={d._id}>
                  {d.name} — {d.location}
                </option>
              ))}
            </select>
            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold uppercase tracking-wider ${
              isBlocked
                ? 'border-red-500/30 bg-red-500/10 text-red-400'
                : isDeviceOnline
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-400'
            }`}
            title={`Device Status: ${isBlocked ? 'Blocked' : isDeviceOnline ? 'Online' : 'Offline'}`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isBlocked
                  ? 'bg-red-400'
                  : isDeviceOnline
                    ? 'bg-emerald-400 animate-pulse-dot'
                    : 'bg-rose-400'
              }`}
            />
            {isBlocked ? 'Blocked' : isDeviceOnline ? 'Online' : 'Offline'}
          </span>

          <span className="rounded-full border border-slate-700/80 bg-slate-800/70 px-2.5 py-1 text-[11px] font-medium text-slate-300">
            {categoryLabel}
          </span>
        </div>

        {/* Right: Last Updated & Refresh */}
        <div className="flex items-center justify-between sm:justify-end gap-3 text-xs text-slate-400">
          <div className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-slate-500" />
            <span>Updated:</span>
            <span className="text-slate-300 font-medium">
              {lastUpdated ? formatTimestamp(lastUpdated) : 'N/A'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onRefresh}
              title="Refresh Live Data"
              className="rounded-lg border border-slate-700/80 bg-slate-800/60 p-1.5 transition-all hover:bg-slate-700 hover:text-white active:scale-95 text-slate-300"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-emerald-400' : ''}`} />
            </button>
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold tracking-wide ${
                hasNewData
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-slate-800 bg-slate-800/60 text-slate-400'
              }`}
            >
              {hasNewData ? 'Live Data' : 'Cached'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DeviceHeader;
