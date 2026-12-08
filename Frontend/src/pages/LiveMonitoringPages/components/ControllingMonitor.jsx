import { useState, useCallback } from 'react';
import { Thermometer, Droplets, FlaskConical, Activity } from 'lucide-react';
import LiveChart from '../../../components/LiveChart';
import { SkeletonCard } from '../../../components/Skeleton';
import DeviceHeader from './shared/DeviceHeader';
import { BigMetric, EcMetricCard, ChartSkeletonGrid } from './shared/MetricCards';
import { useDeviceLiveStream } from './shared/useDeviceLiveStream';
import {
  formatChartTime,
  readLiveCache,
  resolveLiveDeviceFromAnalytics,
  toFiniteNumber,
  writeLiveCache,
} from './shared/telemetryUtils';

const CONTROLLING_METRICS = [
  { key: 'water_temp', fieldKey: 'field1', label: 'Water Temperature', unit: '°C', icon: Thermometer, type: 'temperature' },
  { key: 'moisture', fieldKey: 'field2', label: 'Moisture / Humidity', unit: '%', icon: Droplets, type: 'moisture' },
  { key: 'ph', fieldKey: 'field4', label: 'pH Level', unit: 'pH', icon: FlaskConical, type: 'ph' },
  { key: 'room_temp', fieldKey: 'field5', label: 'Room Temperature', unit: '°C', icon: Thermometer, type: 'temperature' },
  { key: 'room_humi', fieldKey: 'field6', label: 'Room Humidity', unit: '%', icon: Droplets, type: 'moisture' },
  { key: 'orp', fieldKey: 'field7', label: 'ORP Level', unit: 'mV', icon: Activity, type: 'default' },
  { key: 'co2', fieldKey: 'field8', label: 'CO2 Level', unit: 'ppm', icon: Activity, type: 'co2' },
  { key: 'vpd', fieldKey: 'field9', label: 'VPD', unit: 'kPa', icon: Activity, type: 'default' },
  { key: 'dli', fieldKey: 'field10', label: 'DLI', unit: 'mol/m²/d', icon: Activity, type: 'default' },
  { key: 'wind_speed', fieldKey: 'field11', label: 'Wind Speed', unit: 'm/s', icon: Activity, type: 'default' },
  { key: 'wind_dir', fieldKey: 'field12', label: 'Wind Direction', unit: '°', icon: Activity, type: 'default' },
  { key: 'do', fieldKey: 'field13', label: 'Dissolved Oxygen (DO)', unit: 'mg/L', icon: Activity, type: 'default' },
  { key: 'ppfd', fieldKey: 'field14', label: 'PPFD', unit: 'µmol/m²/s', icon: Activity, type: 'default' },
  { key: 'n', fieldKey: 'field15', label: 'Nitrogen (N)', unit: 'mg/kg', icon: Activity, type: 'default' },
  { key: 'p', fieldKey: 'field16', label: 'Phosphorus (P)', unit: 'mg/kg', icon: Activity, type: 'default' },
  { key: 'k', fieldKey: 'field17', label: 'Potassium (K)', unit: 'mg/kg', icon: Activity, type: 'default' },
];

const ALL_FIELD_MAP = [
  ['ec', 'field3'],
  ...CONTROLLING_METRICS.map((m) => [m.key, m.fieldKey]),
];

const EMPTY_HISTORY = Object.fromEntries(ALL_FIELD_MAP.map(([k]) => [k, []]));

const ControllingMonitor = ({
  allDevices,
  selectedDeviceId,
  onDeviceChange,
  deviceMeta,
  apiBase,
  token,
}) => {
  const [initialCache] = useState(() => readLiveCache(selectedDeviceId));

  const [controllingData, setControllingData] = useState(initialCache?.controllingData || null);
  const [controllingHistory, setControllingHistory] = useState(
    initialCache?.controllingHistory || EMPTY_HISTORY
  );

  const handleAnalyticsData = useCallback(
    (result, { isLiveStreamActive, setLiveDevice, setHasNewData }) => {
      const feeds = result?.feeds || [];
      const latestFeed = feeds[feeds.length - 1];

      setLiveDevice((prev) => resolveLiveDeviceFromAnalytics(deviceMeta, latestFeed, prev));
      if (!latestFeed) {
        setHasNewData(false);
        return;
      }
      if (isLiveStreamActive) return;

      const nextCtrl = {};
      const nextCtrlHist = {};
      ALL_FIELD_MAP.forEach(([metricKey, fKey]) => {
        nextCtrl[metricKey] = toFiniteNumber(latestFeed[fKey]);
        nextCtrlHist[metricKey] = feeds
          .map((feed) => {
            const val = toFiniteNumber(feed[fKey]);
            if (val === null) return null;
            return {
              time: formatChartTime(feed.created_at || feed.timestamp, false),
              value: val,
            };
          })
          .filter(Boolean)
          .slice(-24);
      });

      setControllingData(nextCtrl);
      setControllingHistory(nextCtrlHist);
      setHasNewData(true);
      writeLiveCache(selectedDeviceId, {
        controllingData: nextCtrl,
        controllingHistory: nextCtrlHist,
      });
    },
    [deviceMeta, selectedDeviceId]
  );

  const handlePackets = useCallback((validPackets) => {
    let hasMatchingTelemetry = false;
    let hasLiveStreamPacket = false;
    let latestTelemetryTimestamp = null;

    validPackets.forEach(({ packet, rawPayload, packetDate, timeStr }) => {
      const tel = rawPayload.telemetry || rawPayload.sensors || rawPayload || {};
      setControllingData(tel);

      hasMatchingTelemetry = true;
      if (!packet.isRetain) {
        hasLiveStreamPacket = true;
        latestTelemetryTimestamp = new Date();
      } else if (packetDate && (!latestTelemetryTimestamp || packetDate > latestTelemetryTimestamp)) {
        latestTelemetryTimestamp = packetDate;
      }

      const metrics = {
        water_temp: tel.water_temp ?? tel.temp ?? 0,
        moisture: tel.moisture ?? tel.moist ?? 0,
        ec: tel.ec ?? 0,
        ph: tel.ph ?? 0,
        room_temp: tel.room_temp ?? 0,
        room_humi: tel.room_humi ?? 0,
        orp: tel.orp ?? 0,
        co2: tel.co2 ?? 0,
        vpd: tel.vpd ?? 0,
        dli: tel.dli ?? 0,
        wind_speed: tel.wind_speed ?? 0,
        wind_dir: tel.wind_dir ?? 0,
        do: tel.do ?? 0,
        ppfd: tel.ppfd ?? 0,
        n: tel.n ?? 0,
        p: tel.p ?? 0,
        k: tel.k ?? 0,
      };

      setControllingHistory((prev) => {
        const nextHist = { ...prev };
        Object.keys(metrics).forEach((key) => {
          const val = metrics[key] !== undefined && metrics[key] !== null ? parseFloat(metrics[key]) : 0;
          nextHist[key] = [...(nextHist[key] || []), { time: timeStr, value: val }].slice(-24);
        });
        return nextHist;
      });
    });

    return { hasMatchingTelemetry, hasLiveStreamPacket, latestTelemetryTimestamp };
  }, []);

  const {
    loading,
    hasNewData,
    liveDevice,
    isDeviceOnline,
    handleRefresh,
  } = useDeviceLiveStream({
    device: deviceMeta,
    apiBase,
    token,
    initialLiveDevice: initialCache?.liveDevice || null,
    initialHasSnapshot: Boolean(initialCache?.controllingData),
    onAnalyticsData: handleAnalyticsData,
    onPackets: handlePackets,
  });

  return (
    <div className="space-y-6">
      <DeviceHeader
        allDevices={allDevices}
        selectedDeviceId={selectedDeviceId}
        onDeviceChange={onDeviceChange}
        deviceMeta={deviceMeta}
        monitorCategory="controlling"
        isDeviceOnline={isDeviceOnline}
        lastUpdated={liveDevice?.lastUpdated}
        loading={loading}
        hasNewData={hasNewData}
        onRefresh={handleRefresh}
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-1">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
            Live Readings
          </h3>

          {!controllingData && loading ? (
            <div className="space-y-4">
              {[...Array(17)].map((_, i) => (
                <SkeletonCard key={i} />
              ))}
            </div>
          ) : !controllingData ? (
            <div className="rounded-2xl border border-dashed border-slate-700/50 p-6 text-sm text-slate-400 text-center">
              <div className="animate-pulse mb-2 text-emerald-400 font-medium">
                Waiting for Live Device Stream...
              </div>
              <div className="text-xs text-slate-500">
                Please start controlling.py on your device to stream real-time data.
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-2 xl:grid-cols-1">
              <EcMetricCard
                label="Electrical Conductivity (EC)"
                ecVal={controllingData?.ec}
                isOnline={isDeviceOnline}
              />
              {CONTROLLING_METRICS.map((m) => (
                <BigMetric
                  key={m.key}
                  label={m.label}
                  value={controllingData?.[m.key]}
                  unit={m.unit}
                  icon={m.icon}
                  type={m.type}
                  isOnline={isDeviceOnline}
                />
              ))}
            </div>
          )}
        </div>

        <div className="space-y-4 xl:col-span-2">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
            Trend Charts
          </h3>
          {!controllingData && loading ? (
            <ChartSkeletonGrid count={17} />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <LiveChart
                data={controllingHistory?.ec || []}
                type="ec"
                title="EC Trend"
                unit="mS/cm"
              />
              {CONTROLLING_METRICS.map((m) => (
                <LiveChart
                  key={m.key}
                  data={controllingHistory?.[m.key] || []}
                  type={m.type}
                  title={`${m.label} Trend`}
                  unit={m.unit}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ControllingMonitor;
