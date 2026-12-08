import { useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Thermometer, Droplets, Activity, Sun, Leaf, Sliders } from 'lucide-react';
import LiveChart from '../../../components/LiveChart';
import DeviceHeader from './shared/DeviceHeader';
import { BigMetric } from './shared/MetricCards';
import { useDeviceLiveStream } from './shared/useDeviceLiveStream';
import {
  formatChartTime,
  readLiveCache,
  resolveLiveDeviceFromAnalytics,
  writeLiveCache,
} from './shared/telemetryUtils';

const POLYHOUSE_ZONES = [
  { key: 'PH-01', name: 'Polyhouse 01', ch: [1, 2, 3, 4] },
  { key: 'PH-02', name: 'Polyhouse 02', ch: [5, 6, 7, 8] },
  { key: 'PH-03', name: 'Polyhouse 03', ch: [9, 10, 11, 12] },
  { key: 'PH-04', name: 'Polyhouse 04', ch: [13, 14, 15, 16] },
  { key: 'PH-05', name: 'Polyhouse 05', ch: [17, 18, 19, 20] },
  { key: 'PH-06', name: 'PH-06 (Outside / Reference)', ch: [] },
];

const createEmptyPolyhouseHistory = () =>
  Object.fromEntries(
    POLYHOUSE_ZONES.map((z) => [z.key, { temp: [], humidity: [], co2: [], par: [], dli: [] }])
  );

const PolyhouseMonitor = ({
  allDevices,
  selectedDeviceId,
  onDeviceChange,
  deviceMeta,
  apiBase,
  token,
}) => {
  const navigate = useNavigate();
  const [initialCache] = useState(() => readLiveCache(selectedDeviceId));

  const [polyhouseData, setPolyhouseData] = useState(initialCache?.polyhouseData || null);
  const [polyhouseHistory, setPolyhouseHistory] = useState(
    initialCache?.polyhouseHistory || createEmptyPolyhouseHistory
  );
  const [activePolyhouseTab, setActivePolyhouseTab] = useState('PH-01');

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

      const rawPoly = latestFeed.telemetry || latestFeed;
      const nextPolyData = {
        ...rawPoly,
        sensor_data: latestFeed.sensor_data || rawPoly.sensor_data || latestFeed.polyhouse_data || {},
        relay_states: latestFeed.relay_states || rawPoly.relay_states || {},
        room_paused_states: latestFeed.room_paused_states || rawPoly.room_paused_states || {},
        common_pump_active: latestFeed.common_pump_active ?? rawPoly.common_pump_active,
        active_water_zone: latestFeed.active_water_zone ?? rawPoly.active_water_zone,
        dli_data: latestFeed.dli_data || rawPoly.dli_data || {},
      };

      setPolyhouseData((prev) => ({ ...(prev || {}), ...nextPolyData }));

      const initHist = createEmptyPolyhouseHistory();
      feeds.forEach((feed) => {
        const time = formatChartTime(feed.created_at || feed.timestamp, false);
        const sData = feed.sensor_data || feed.telemetry?.sensor_data || feed.polyhouse_data || {};
        const dliData = feed.dli_data || feed.telemetry?.dli_data || {};
        POLYHOUSE_ZONES.forEach(({ key }) => {
          if (sData[key]) {
            const z = sData[key];
            initHist[key].temp.push({ time, value: parseFloat(z.temp) || 0 });
            initHist[key].humidity.push({ time, value: parseFloat(z.humidity ?? z.humi) || 0 });
            initHist[key].co2.push({ time, value: parseFloat(z.co2) || 0 });
            initHist[key].par.push({ time, value: parseFloat(z.par) || 0 });
            initHist[key].dli.push({ time, value: parseFloat(dliData[key] ?? z.dli) || 0 });
          }
        });
      });

      POLYHOUSE_ZONES.forEach(({ key }) => {
        initHist[key].temp = initHist[key].temp.slice(-24);
        initHist[key].humidity = initHist[key].humidity.slice(-24);
        initHist[key].co2 = initHist[key].co2.slice(-24);
        initHist[key].par = initHist[key].par.slice(-24);
        initHist[key].dli = initHist[key].dli.slice(-24);
      });

      setPolyhouseHistory((prev) => ({ ...prev, ...initHist }));
      setHasNewData(true);
      writeLiveCache(selectedDeviceId, {
        polyhouseData: nextPolyData,
        polyhouseHistory: initHist,
      });
    },
    [deviceMeta, selectedDeviceId]
  );

  const handlePackets = useCallback((validPackets) => {
    let hasMatchingTelemetry = false;
    let hasLiveStreamPacket = false;
    let latestTelemetryTimestamp = null;

    validPackets.forEach(({ packet, payload, rawPayload, packetDate, timeStr }) => {
      const polyPayload = rawPayload.telemetry || rawPayload.sensor_data ? rawPayload : payload;
      if (
        polyPayload.sensor_data ||
        polyPayload.relay_states ||
        polyPayload.common_pump_active !== undefined
      ) {
        hasMatchingTelemetry = true;
        if (!packet.isRetain) {
          hasLiveStreamPacket = true;
          latestTelemetryTimestamp = new Date();
        } else if (packetDate && (!latestTelemetryTimestamp || packetDate > latestTelemetryTimestamp)) {
          latestTelemetryTimestamp = packetDate;
        }

        setPolyhouseData((prev) => ({
          ...(prev || {}),
          ...polyPayload,
          sensor_data: {
            ...(prev?.sensor_data || {}),
            ...(polyPayload.sensor_data || {}),
          },
          relay_states: {
            ...(prev?.relay_states || {}),
            ...(polyPayload.relay_states || {}),
          },
          room_paused_states: {
            ...(prev?.room_paused_states || {}),
            ...(polyPayload.room_paused_states || {}),
          },
          common_pump_active:
            polyPayload.common_pump_active !== undefined
              ? polyPayload.common_pump_active
              : prev?.common_pump_active,
          active_water_zone:
            polyPayload.active_water_zone !== undefined
              ? polyPayload.active_water_zone
              : prev?.active_water_zone,
          dli_data: {
            ...(prev?.dli_data || {}),
            ...(polyPayload.dli_data || {}),
          },
        }));

        if (polyPayload.sensor_data) {
          setPolyhouseHistory((prev) => {
            const nextHist = { ...prev };
            Object.keys(polyPayload.sensor_data).forEach((zoneKey) => {
              const zData = polyPayload.sensor_data[zoneKey] || {};
              const prevZone = nextHist[zoneKey] || { temp: [], humidity: [], co2: [], par: [], dli: [] };
              const dliVal = polyPayload.dli_data?.[zoneKey] ?? zData.dli ?? 0;
              nextHist[zoneKey] = {
                temp: [...(prevZone.temp || []), { time: timeStr, value: parseFloat(zData.temp) || 0 }].slice(-24),
                humidity: [...(prevZone.humidity || []), { time: timeStr, value: parseFloat(zData.humidity) || 0 }].slice(-24),
                co2: [...(prevZone.co2 || []), { time: timeStr, value: parseFloat(zData.co2) || 0 }].slice(-24),
                par: [...(prevZone.par || []), { time: timeStr, value: parseFloat(zData.par) || 0 }].slice(-24),
                dli: [...(prevZone.dli || []), { time: timeStr, value: parseFloat(dliVal) || 0 }].slice(-24),
              };
            });
            return nextHist;
          });
        }
      }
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
    initialHasSnapshot: Boolean(initialCache?.polyhouseData),
    onAnalyticsData: handleAnalyticsData,
    onPackets: handlePackets,
  });

  const activeZone = POLYHOUSE_ZONES.find((z) => z.key === activePolyhouseTab) || POLYHOUSE_ZONES[0];
  const rawSensorData = polyhouseData?.sensor_data || {};
  const activeSensor = rawSensorData[activeZone.key] || {
    temp: null,
    humidity: null,
    co2: null,
    par: null,
    dli: null,
  };
  const dliVal = polyhouseData?.dli_data?.[activeZone.key] ?? activeSensor.dli;
  const rawRelays = polyhouseData?.relay_states || {};
  const isPaused = Boolean(polyhouseData?.room_paused_states?.[activeZone.key]);
  const commonPumpOn = Boolean(
    polyhouseData?.common_pump_active || rawRelays['21'] == 1 || rawRelays[21] == 1
  );
  const waterZone = polyhouseData?.active_water_zone || null;

  const polyMetricsConfig = [
    { key: 'temp', label: 'Temperature', val: activeSensor.temp, unit: '°C', icon: Thermometer, type: 'temperature' },
    { key: 'humidity', label: 'Humidity', val: activeSensor.humidity, unit: '%', icon: Droplets, type: 'moisture' },
    { key: 'co2', label: 'CO2 Level', val: activeSensor.co2, unit: 'ppm', icon: Activity, type: 'co2' },
    { key: 'par', label: 'PAR / PPFD', val: activeSensor.par, unit: 'µmol/m²/s', icon: Sun, type: 'default' },
    { key: 'dli', label: 'Daily Light Integral (DLI)', val: dliVal, unit: 'mol/m²/d', icon: Sun, type: 'default' },
  ];

  const activeHist = polyhouseHistory[activeZone.key] || {
    temp: [],
    humidity: [],
    co2: [],
    par: [],
    dli: [],
  };

  return (
    <div className="space-y-6">
      <DeviceHeader
        allDevices={allDevices}
        selectedDeviceId={selectedDeviceId}
        onDeviceChange={onDeviceChange}
        deviceMeta={deviceMeta}
        monitorCategory="itc_polyhouse"
        isDeviceOnline={isDeviceOnline}
        lastUpdated={liveDevice?.lastUpdated}
        loading={loading}
        hasNewData={hasNewData}
        onRefresh={handleRefresh}
      />

      {/* System Master Status Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-2xl border border-emerald-500/20 bg-slate-900/60 p-4 backdrop-blur-sm shadow-xl">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="flex h-3 w-3 relative">
              <span
                className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                  commonPumpOn ? 'bg-emerald-400' : 'bg-slate-400'
                }`}
              />
              <span
                className={`relative inline-flex rounded-full h-3 w-3 ${
                  commonPumpOn ? 'bg-emerald-500' : 'bg-slate-500'
                }`}
              />
            </span>
            <span className="text-sm font-semibold text-white">Master Pump (R21):</span>
            <span
              className={`rounded-lg px-2.5 py-1 text-xs font-bold border ${
                commonPumpOn
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              {commonPumpOn ? 'RUNNING (ACTIVE)' : 'STANDBY'}
            </span>
          </div>

          <div className="h-4 w-px bg-slate-700 hidden sm:block" />

          <div className="flex items-center gap-2">
            <Droplets className="h-4 w-4 text-sky-400" />
            <span className="text-sm font-medium text-slate-400">Active Water Zone:</span>
            <span
              className={`rounded-lg px-2 py-0.5 text-xs font-semibold ${
                waterZone
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30 font-mono'
                  : 'text-slate-400'
              }`}
            >
              {waterZone ? `${waterZone} Active` : 'None (Idle)'}
            </span>
          </div>

          <div className="h-4 w-px bg-slate-700 hidden sm:block" />

          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" />
            <span className="text-xs text-slate-400">
              Hardware Relays: <strong>22 Channels</strong>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate(`/polyhouse-settings?device=${selectedDeviceId}`)}
            className="flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-emerald-900/40 transition-all hover:scale-[1.02] active:scale-[0.98]"
          >
            <Sliders className="h-3.5 w-3.5" />
            <span>Configure Polyhouse Setpoints</span>
          </button>
        </div>
      </div>

      {/* 6 Zones Quick Selection Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {POLYHOUSE_ZONES.map((zone) => {
          const isActive = activePolyhouseTab === zone.key;
          const zData = rawSensorData[zone.key] || {};
          const zDli = polyhouseData?.dli_data?.[zone.key] ?? zData.dli;
          const zPaused = Boolean(polyhouseData?.room_paused_states?.[zone.key]);
          const isWatering = waterZone === zone.key;

          return (
            <button
              key={zone.key}
              onClick={() => setActivePolyhouseTab(zone.key)}
              className={`flex flex-col text-left p-3.5 rounded-2xl border transition-all relative ${
                isActive
                  ? 'bg-slate-800/90 border-emerald-500/60 shadow-lg shadow-emerald-950/40 ring-1 ring-emerald-500/40'
                  : 'bg-slate-900/50 border-slate-800/70 hover:bg-slate-800/50 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between w-full mb-2">
                <span className="font-bold text-xs text-white flex items-center gap-1.5">
                  <Leaf className="h-3.5 w-3.5 text-emerald-400" />
                  {zone.key}
                </span>
                {zPaused ? (
                  <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30">
                    Paused
                  </span>
                ) : isWatering ? (
                  <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30 animate-pulse">
                    Watering
                  </span>
                ) : (
                  <span className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                    Active
                  </span>
                )}
              </div>

              <div className="space-y-1 my-1 w-full font-mono">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400 text-[10px]">Temp:</span>
                  <span className="text-white font-bold">{zData.temp != null ? `${zData.temp}°C` : '--'}</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400 text-[10px]">Humi:</span>
                  <span className="text-white font-bold">{zData.humidity != null ? `${zData.humidity}%` : '--'}</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400 text-[10px]">PAR:</span>
                  <span className="text-amber-300 font-bold">{zData.par != null ? `${zData.par}` : '--'}</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400 text-[10px]">DLI:</span>
                  <span className="text-emerald-400 font-bold">{zDli != null ? `${zDli}` : '--'}</span>
                </div>
              </div>

              {zone.ch.length > 0 && (
                <div className="mt-2 pt-2 border-t border-slate-800/80 grid grid-cols-4 gap-1 text-[9px] text-center w-full font-mono">
                  <div
                    title="Air Circulator Fan (ACF)"
                    className={`py-0.5 rounded ${
                      rawRelays[String(zone.ch[0])] == 1
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-slate-950/40 text-slate-500'
                    }`}
                  >
                    ACF
                  </div>
                  <div
                    title="Sprinkler"
                    className={`py-0.5 rounded ${
                      rawRelays[String(zone.ch[1])] == 1
                        ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                        : 'bg-slate-950/40 text-slate-500'
                    }`}
                  >
                    SPR
                  </div>
                  <div
                    title="Fogger"
                    className={`py-0.5 rounded ${
                      rawRelays[String(zone.ch[2])] == 1
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : 'bg-slate-950/40 text-slate-500'
                    }`}
                  >
                    FOG
                  </div>
                  <div
                    title="Zone Pump"
                    className={`py-0.5 rounded ${
                      rawRelays[String(zone.ch[3])] == 1
                        ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                        : 'bg-slate-950/40 text-slate-500'
                    }`}
                  >
                    PMP
                  </div>
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Focused Zone Header & Hardware Relays Status */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/40 p-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800/70">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
              <Leaf className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                {activeZone.name}
                {isPaused && (
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-300 border border-rose-500/30">
                    Zone Execution Paused
                  </span>
                )}
              </h3>
              <p className="text-xs text-slate-400">Live Modbus Telemetry & Irrigation Relay Loop</p>
            </div>
          </div>

          {activeZone.ch.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-400">Zone Relays:</span>
              <span
                className={`px-2 py-1 rounded-lg text-xs font-bold border ${
                  rawRelays[String(activeZone.ch[0])] == 1
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-slate-950/50 text-slate-500 border-slate-800'
                }`}
              >
                ACF Fan (Ch {activeZone.ch[0]}): {rawRelays[String(activeZone.ch[0])] == 1 ? 'ON' : 'OFF'}
              </span>
              <span
                className={`px-2 py-1 rounded-lg text-xs font-bold border ${
                  rawRelays[String(activeZone.ch[1])] == 1
                    ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                    : 'bg-slate-950/50 text-slate-500 border-slate-800'
                }`}
              >
                Sprinkler (Ch {activeZone.ch[1]}): {rawRelays[String(activeZone.ch[1])] == 1 ? 'ON' : 'OFF'}
              </span>
              <span
                className={`px-2 py-1 rounded-lg text-xs font-bold border ${
                  rawRelays[String(activeZone.ch[2])] == 1
                    ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                    : 'bg-slate-950/50 text-slate-500 border-slate-800'
                }`}
              >
                Fogger (Ch {activeZone.ch[2]}): {rawRelays[String(activeZone.ch[2])] == 1 ? 'ON' : 'OFF'}
              </span>
              <span
                className={`px-2 py-1 rounded-lg text-xs font-bold border ${
                  rawRelays[String(activeZone.ch[3])] == 1
                    ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40'
                    : 'bg-slate-950/50 text-slate-500 border-slate-800'
                }`}
              >
                Zone Pump (Ch {activeZone.ch[3]}): {rawRelays[String(activeZone.ch[3])] == 1 ? 'ON' : 'OFF'}
              </span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4 pt-4">
          {polyMetricsConfig.map((m) => (
            <BigMetric
              key={m.key}
              label={m.label}
              value={m.val}
              unit={m.unit}
              icon={m.icon}
              type={m.type}
              isOnline={isDeviceOnline}
            />
          ))}
        </div>
      </div>

      {/* Trend Charts */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <LiveChart data={activeHist.temp || []} type="temperature" title={`${activeZone.key} Temperature Trend`} unit="°C" />
        <LiveChart data={activeHist.humidity || []} type="moisture" title={`${activeZone.key} Humidity Trend`} unit="%" />
        <LiveChart data={activeHist.par || []} type="default" title={`${activeZone.key} PAR / PPFD Trend`} unit="µmol/m²/s" />
        <LiveChart data={activeHist.dli || []} type="default" title={`${activeZone.key} Daily Light Integral (DLI)`} unit="mol/m²/d" />
        <LiveChart data={activeHist.co2 || []} type="co2" title={`${activeZone.key} CO2 Trend`} unit="ppm" />
      </div>
    </div>
  );
};

export default PolyhouseMonitor;
