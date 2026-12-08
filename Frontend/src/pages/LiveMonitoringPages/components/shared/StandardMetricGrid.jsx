import LiveChart from '../../../../components/LiveChart';
import { SkeletonCard } from '../../../../components/Skeleton';
import DeviceHeader from './DeviceHeader';
import { BigMetric, ChartSkeletonGrid } from './MetricCards';

const StandardMetricGrid = ({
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
  liveDevice,
  activeFields,
  activeMetrics,
  chartData,
}) => {
  return (
    <div className="space-y-6">
      <DeviceHeader
        allDevices={allDevices}
        selectedDeviceId={selectedDeviceId}
        onDeviceChange={onDeviceChange}
        deviceMeta={deviceMeta}
        monitorCategory={monitorCategory}
        isDeviceOnline={isDeviceOnline}
        lastUpdated={lastUpdated}
        loading={loading}
        hasNewData={hasNewData}
        onRefresh={onRefresh}
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* Left: Big Metrics */}
        <div className="space-y-4 xl:col-span-1">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
            Live Readings
          </h3>
          {loading ? (
            <div className="space-y-4">
              {[...Array(activeFields.length || 4)].map((_, i) => (
                <SkeletonCard key={i} />
              ))}
            </div>
          ) : !liveDevice ? (
            <div className="rounded-2xl border border-dashed border-slate-700/50 p-6 text-sm text-slate-400">
              No live device data available.
            </div>
          ) : (
            <div className="space-y-4">
              {activeFields.map((f) => (
                <BigMetric
                  key={f.key}
                  label={f.label}
                  value={activeMetrics[f.key]}
                  unit={f.unit}
                  icon={f.icon}
                  type={f.type}
                  isOnline={isDeviceOnline}
                />
              ))}
            </div>
          )}
        </div>

        {/* Right: Charts */}
        <div className="space-y-4 xl:col-span-2">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
            Trend Charts
          </h3>
          {loading ? (
            <ChartSkeletonGrid count={activeFields.length || 4} />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {activeFields.map((f) => (
                <LiveChart
                  key={f.key}
                  data={chartData[f.key] || []}
                  type={f.type}
                  title={f.label}
                  unit={f.unit}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default StandardMetricGrid;
