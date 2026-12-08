import { useState, useCallback } from 'react';
import { motion } from 'framer-motion';

const MotionDiv = motion.div;
import { Thermometer, Droplets, Activity } from 'lucide-react';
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

const DEFAULT_ROOM_NAMES = {
  S1: 'Cold Room 1',
  S2: 'Cold Room 2',
  S3: 'Cold Room 3',
  S4: 'Cold Room 4',
  S5: 'Cold Room 5',
  S6: 'Cold Room 6',
  S7: 'Greenhouse',
};

const DEFAULT_PROBE_PORTS = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7'];

const getProbeName = (sensorId, deviceMeta, customNames = {}) => {
  if (!sensorId) return 'Cold Room';
  const upper = String(sensorId).toUpperCase();
  const custom =
    customNames?.[upper] ||
    customNames?.[sensorId] ||
    deviceMeta?.config?.sensor_names?.[upper] ||
    deviceMeta?.system_config?.sensor_names?.[upper] ||
    deviceMeta?.sensor_names?.[sensorId] ||
    deviceMeta?.sensor_names?.[upper] ||
    deviceMeta?.sensorNames?.[sensorId] ||
    deviceMeta?.sensorNames?.[upper];
  if (custom) return custom;
  return DEFAULT_ROOM_NAMES[upper] || `Cold Room ${upper.replace('S', '')}`;
};

const ColdStorageMonitor = ({
  allDevices,
  selectedDeviceId,
  onDeviceChange,
  deviceMeta,
  apiBase,
  token,
}) => {
  const [initialCache] = useState(() => readLiveCache(selectedDeviceId));

  const [multiSensorData, setMultiSensorData] = useState(initialCache?.multiSensorData || {});
  const [sensorHistory, setSensorHistory] = useState(initialCache?.sensorHistory || {});
  const [customSensorNames, setCustomSensorNames] = useState(
    initialCache?.customSensorNames || {}
  );
  const [activeMultiTab, setActiveMultiTab] = useState('S1');

  const handleAnalyticsData = useCallback(
    (result, { isLiveStreamActive, setLiveDevice, setHasNewData }) => {
      const feeds = result?.feeds || [];
      const latestFeed = feeds[feeds.length - 1];

      const resolvedLive = resolveLiveDeviceFromAnalytics(deviceMeta, latestFeed, null);
      setLiveDevice((prev) => resolveLiveDeviceFromAnalytics(deviceMeta, latestFeed, prev));

      if (!latestFeed) {
        setHasNewData(false);
        return;
      }
      if (isLiveStreamActive) return;

      const isOnline = resolvedLive.status === 'online';
      const initMulti = {};
      const multiSource = latestFeed.multi_sensor_data || {};

      for (let i = 1; i <= 7; i++) {
        const sKey = `S${i}`;
        const probe = multiSource[sKey];
        if (probe && (Number(probe.t) > 0 || Number(probe.h) > 0)) {
          initMulti[sKey] = {
            t: Number(probe.t) || 0,
            h: Number(probe.h) || 0,
            co2: probe.co2 != null ? Number(probe.co2) : null,
            status: isOnline ? probe.status || 'OK' : 'OFFLINE',
          };
        } else {
          const fVal = latestFeed[`field${i}`];
          if (fVal !== undefined && fVal !== null && fVal !== '') {
            const t = parseFloat(fVal) || 0;
            if (t > 0) {
              initMulti[sKey] = { t, h: 60.0, status: isOnline ? 'OK' : 'OFFLINE' };
            }
          }
        }
      }

      if (Object.keys(initMulti).length > 0) {
        setMultiSensorData((prev) => ({ ...prev, ...initMulti }));
      }

      const initHist = {};
      for (let i = 1; i <= 7; i++) {
        const sKey = `S${i}`;
        const fKey = `field${i}`;
        const tPoints = [];
        const hPoints = [];
        const co2Points = [];

        feeds.forEach((feed) => {
          const time = formatChartTime(feed.created_at, false);
          let t = null;
          let h = null;
          let co2 = null;

          if (feed.multi_sensor_data && feed.multi_sensor_data[sKey]) {
            const p = feed.multi_sensor_data[sKey];
            if (p.t != null && Number(p.t) > 0) t = Number(p.t);
            if (p.h != null && Number(p.h) > 0) h = Number(p.h);
            if (p.co2 != null && Number(p.co2) > 0) co2 = Number(p.co2);
          } else if (feed[fKey] !== undefined && feed[fKey] !== null && feed[fKey] !== '') {
            const val = parseFloat(feed[fKey]);
            if (val > 0) {
              t = val;
              h = 60.0;
            }
          }

          if (t !== null) tPoints.push({ time, value: t });
          if (h !== null) hPoints.push({ time, value: h });
          if (co2 !== null) co2Points.push({ time, value: co2 });
        });

        if (tPoints.length > 0 || hPoints.length > 0) {
          initHist[sKey] = {
            t: tPoints.slice(-24),
            h: hPoints.slice(-24),
            co2: co2Points.slice(-24),
          };
        }
      }

      if (Object.keys(initHist).length > 0) {
        setSensorHistory((prev) => ({ ...prev, ...initHist }));
      }

      if (latestFeed.system_config?.sensor_names) {
        setCustomSensorNames(latestFeed.system_config.sensor_names);
      }

      setHasNewData(true);
      writeLiveCache(selectedDeviceId, {
        multiSensorData: initMulti,
        sensorHistory: initHist,
        customSensorNames: latestFeed.system_config?.sensor_names || {},
      });
    },
    [deviceMeta, selectedDeviceId]
  );

  const handlePackets = useCallback((validPackets) => {
    let hasMatchingTelemetry = false;
    let hasLiveStreamPacket = false;
    let latestTelemetryTimestamp = null;

    validPackets.forEach(({ packet, rawPayload, packetDate, timeStr }) => {
      if (rawPayload.system_config?.sensor_names) {
        setCustomSensorNames(rawPayload.system_config.sensor_names);
      }

      const normalizedSensors = {};
      const rawSensors =
        rawPayload.sensor_data ||
        rawPayload.rooms ||
        (rawPayload.S1 || rawPayload.s1 || rawPayload.S2 || rawPayload.s2 ? rawPayload : null);

      if (rawSensors && typeof rawSensors === 'object') {
        Object.entries(rawSensors).forEach(([key, probe]) => {
          if (!probe || typeof probe !== 'object') return;
          let sKey = null;
          if (probe.id !== undefined && probe.id !== null) {
            sKey = `S${probe.id}`;
          } else if (key.toUpperCase().startsWith('S') && key.length <= 3) {
            sKey = key.toUpperCase();
          } else {
            const m = key.match(/S(\d+)/i) || key.match(/port(\d+)/i);
            if (m) sKey = `S${m[1]}`;
          }

          if (sKey) {
            const tVal = parseFloat(probe.t ?? probe.temp ?? 0);
            const hVal = parseFloat(probe.h ?? probe.hum ?? probe.humi ?? probe.humidity ?? 0);
            const isProbeOk = probe.status === 'OK' || tVal > 0;
            normalizedSensors[sKey] = {
              t: Number.isNaN(tVal) ? 0 : tVal,
              h: Number.isNaN(hVal) ? 0 : hVal,
              co2: probe.co2 != null ? parseFloat(probe.co2) : null,
              status: isProbeOk ? 'OK' : 'OFFLINE',
            };
          }
        });
      } else if (
        rawPayload.temp !== undefined ||
        rawPayload.hum !== undefined ||
        rawPayload.humi !== undefined
      ) {
        normalizedSensors.S1 = {
          t: parseFloat(rawPayload.temp ?? rawPayload.t ?? 0) || 0,
          h: parseFloat(rawPayload.hum ?? rawPayload.humi ?? rawPayload.h ?? 0) || 0,
          status: 'OK',
        };
      } else {
        Object.keys(rawPayload).forEach((k) => {
          const upperKey = k.toUpperCase();
          if (upperKey.startsWith('S') && upperKey.length <= 3) {
            const probe = rawPayload[k] || {};
            const tVal = parseFloat(probe.t ?? probe.temp ?? 0);
            const hVal = parseFloat(probe.h ?? probe.hum ?? probe.humidity ?? probe.humi ?? 0);
            const isProbeOk = probe.status === 'OK' || tVal > 0;
            normalizedSensors[upperKey] = {
              t: Number.isNaN(tVal) ? 0 : tVal,
              h: Number.isNaN(hVal) ? 0 : hVal,
              co2: probe.co2 != null ? parseFloat(probe.co2) : null,
              status: isProbeOk ? 'OK' : 'OFFLINE',
            };
          }
        });
      }

      if (Object.keys(normalizedSensors).length > 0) {
        hasMatchingTelemetry = true;
        if (!packet.isRetain) {
          hasLiveStreamPacket = true;
          latestTelemetryTimestamp = new Date();
        } else if (packetDate && (!latestTelemetryTimestamp || packetDate > latestTelemetryTimestamp)) {
          latestTelemetryTimestamp = packetDate;
        }

        setMultiSensorData((prev) => ({ ...prev, ...normalizedSensors }));
        setSensorHistory((prev) => {
          const newHist = { ...prev };
          Object.keys(normalizedSensors).forEach((sId) => {
            const sensor = normalizedSensors[sId];
            if (sensor && (sensor.t !== undefined || sensor.h !== undefined)) {
              const prevState =
                newHist[sId] && typeof newHist[sId] === 'object'
                  ? newHist[sId]
                  : { t: [], h: [], co2: [] };
              const prevT = Array.isArray(prevState.t) ? prevState.t : [];
              const prevH = Array.isArray(prevState.h) ? prevState.h : [];
              const prevCo2 = Array.isArray(prevState.co2) ? prevState.co2 : [];

              const tVal = Number(sensor.t);
              const hVal = Number(sensor.h);
              const co2Val = sensor.co2 != null ? Number(sensor.co2) : null;

              newHist[sId] = {
                t: !Number.isNaN(tVal) && sensor.t !== null ? [...prevT, { time: timeStr, value: tVal }].slice(-30) : prevT,
                h: !Number.isNaN(hVal) && sensor.h !== null ? [...prevH, { time: timeStr, value: hVal }].slice(-30) : prevH,
                co2: co2Val !== null && !Number.isNaN(co2Val) && co2Val > 0 ? [...prevCo2, { time: timeStr, value: co2Val }].slice(-30) : prevCo2,
              };
            }
          });
          return newHist;
        });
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
    initialHasSnapshot: Boolean(initialCache?.multiSensorData),
    onAnalyticsData: handleAnalyticsData,
    onPackets: handlePackets,
  });

  const activeRoom = !activeMultiTab || activeMultiTab === 'all' ? 'S1' : activeMultiTab;
  const currentData = multiSensorData[activeRoom] || { t: null, h: null, co2: null };
  const roomName = getProbeName(activeRoom, deviceMeta, customSensorNames);
  const history = sensorHistory[activeRoom] || { t: [], h: [], co2: [] };

  const hasValidData =
    (currentData?.t != null && Number(currentData.t) > 0) ||
    (currentData?.h != null && Number(currentData.h) > 0);
  const isProbeOnline =
    isDeviceOnline &&
    (currentData?.status === 'OK' || currentData?.status === 'online' || hasValidData);

  const tChartData =
    history.t && history.t.length > 0
      ? history.t
      : currentData.t != null && !Number.isNaN(currentData.t)
        ? [{ time: 'Live', value: Number(currentData.t) }]
        : [];

  const hChartData =
    history.h && history.h.length > 0
      ? history.h
      : currentData.h != null && !Number.isNaN(currentData.h)
        ? [{ time: 'Live', value: Number(currentData.h) }]
        : [];

  const co2ChartData =
    history.co2 && history.co2.length > 0
      ? history.co2
      : currentData.co2 != null && !Number.isNaN(currentData.co2) && Number(currentData.co2) > 0
        ? [{ time: 'Live', value: Number(currentData.co2) }]
        : [];

  return (
    <div className="space-y-6">
      <DeviceHeader
        allDevices={allDevices}
        selectedDeviceId={selectedDeviceId}
        onDeviceChange={onDeviceChange}
        deviceMeta={deviceMeta}
        monitorCategory="cold_storage"
        isDeviceOnline={isDeviceOnline}
        lastUpdated={liveDevice?.lastUpdated}
        loading={loading}
        hasNewData={hasNewData}
        onRefresh={handleRefresh}
      />

      {/* Room Selection Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-700/60 pb-px overflow-x-auto scrollbar-none gap-3">
        <div className="flex items-center">
          {DEFAULT_PROBE_PORTS.map((port) => {
            const isActive = activeRoom === port;
            const pName = getProbeName(port, deviceMeta, customSensorNames);
            const pData = multiSensorData[port];

            return (
              <button
                key={port}
                onClick={() => setActiveMultiTab(port)}
                className={`relative px-4 sm:px-5 py-3.5 text-sm font-semibold transition-all hover:text-white whitespace-nowrap flex items-center gap-2 ${
                  isActive ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                <span className="font-mono text-xs opacity-75">{port}</span>
                <span>{pName}</span>
                {pData?.t != null && pData.t > 0 && (
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                      isActive ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {Number(pData.t).toFixed(1)}°C
                  </span>
                )}
                {isActive && (
                  <MotionDiv
                    layoutId="activeColdRoomTabIndicator"
                    className="absolute bottom-0 left-0 right-0 h-0.5 bg-emerald-500"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-1">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
            Live Readings
          </h3>
          <BigMetric label="Temperature" value={currentData.t} unit="°C" icon={Thermometer} type="temperature" isOnline={isProbeOnline} />
          <BigMetric label="Humidity" value={currentData.h} unit="%" icon={Droplets} type="moisture" isOnline={isProbeOnline} />
          <BigMetric label="CO2 Concentration" value={currentData.co2} unit="ppm" icon={Activity} type="co2" isOnline={isProbeOnline && currentData.co2 != null} />
        </div>

        <div className="space-y-4 xl:col-span-2">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
            Trend Charts
          </h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <LiveChart data={tChartData} type="temperature" title={`${roomName} Temperature Trend`} unit="°C" />
            <LiveChart data={hChartData} type="moisture" title={`${roomName} Humidity Trend`} unit="%" />
            <LiveChart data={co2ChartData} type="co2" title={`${roomName} CO2 Trend`} unit="ppm" />
          </div>
        </div>
      </div>
    </div>
  );
};

export default ColdStorageMonitor;
