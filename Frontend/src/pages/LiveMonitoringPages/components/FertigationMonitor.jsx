import { useState, useCallback, useRef } from 'react';
import { Thermometer, Zap, FlaskConical } from 'lucide-react';
import StandardMetricGrid from './shared/StandardMetricGrid';
import { useDeviceLiveStream } from './shared/useDeviceLiveStream';
import {
  formatChartTime,
  readLiveCache,
  resolveLiveDeviceFromAnalytics,
  toFiniteNumber,
  writeLiveCache,
} from './shared/telemetryUtils';

const FERTIGATION_FIELDS = [
  { key: 'field1', label: 'Water EC', icon: Zap, unit: 'mS/cm', type: 'ec' },
  { key: 'field2', label: 'Water pH', icon: FlaskConical, unit: 'pH', type: 'ph' },
  { key: 'field3', label: 'Water Temp', icon: Thermometer, unit: '°C', type: 'temperature' },
];

const FertigationMonitor = ({
  allDevices,
  selectedDeviceId,
  onDeviceChange,
  deviceMeta,
  apiBase,
  token,
}) => {
  const [initialCache] = useState(() => readLiveCache(selectedDeviceId));

  const [activeMetrics, setActiveMetrics] = useState(initialCache?.activeMetrics || {});
  const [chartData, setChartData] = useState(initialCache?.chartData || {});

  const liveMetricsRef = useRef(initialCache?.activeMetrics || {});
  const previousMetricsRef = useRef(null);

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

      const extract = (feed, key) => {
        if (!feed) return null;
        const sData = feed.sensor_data || feed.telemetry?.sensor_data || feed.data?.sensor_data || {};
        let val = toFiniteNumber(feed[key]);
        if (val === null) {
          if (key === 'field1') val = toFiniteNumber(sData.ec ?? sData.water_ec);
          if (key === 'field2') val = toFiniteNumber(sData.ph ?? sData.water_ph);
          if (key === 'field3') val = toFiniteNumber(sData.water_temp ?? sData.temp);
        }
        return val;
      };

      const currentMetrics = {};
      FERTIGATION_FIELDS.forEach((f) => {
        let val = extract(latestFeed, f.key);
        if (val === null) {
          for (let i = feeds.length - 1; i >= 0; i--) {
            const cand = extract(feeds[i], f.key);
            if (cand !== null) {
              val = cand;
              break;
            }
          }
        }
        currentMetrics[f.key] = val;
      });

      const nextChart = {};
      FERTIGATION_FIELDS.forEach((f) => {
        const pts = [];
        feeds.forEach((feed) => {
          const val = extract(feed, f.key);
          if (val === null) return;
          pts.push({ time: formatChartTime(feed.created_at || feed.timestamp, true), value: val });
        });
        nextChart[f.key] = pts.slice(-24);
      });

      const prev = previousMetricsRef.current;
      const changed =
        !prev || Object.keys(currentMetrics).some((k) => currentMetrics[k] !== prev[k]);

      setHasNewData(changed);
      if (changed) {
        previousMetricsRef.current = currentMetrics;
        liveMetricsRef.current = currentMetrics;
        setActiveMetrics(currentMetrics);
        setChartData(nextChart);
        writeLiveCache(selectedDeviceId, {
          activeFields: FERTIGATION_FIELDS,
          activeMetrics: currentMetrics,
          chartData: nextChart,
        });
      }
    },
    [deviceMeta, selectedDeviceId]
  );

  const handlePackets = useCallback((validPackets) => {
    let hasMatchingTelemetry = false;
    let hasLiveStreamPacket = false;
    let latestTelemetryTimestamp = null;

    validPackets.forEach(({ packet, rawPayload, topic, packetDate, timeStr }) => {
      const isHeartbeatOrCmd =
        topic.includes('/heartbeat') ||
        topic.includes('/setpoints') ||
        topic.includes('/config') ||
        topic.includes('/command') ||
        (rawPayload.status === 'online' &&
          rawPayload.ec === undefined &&
          rawPayload.ph === undefined &&
          rawPayload.water_temp === undefined &&
          rawPayload.field1 === undefined);

      if (isHeartbeatOrCmd) {
        if (topic.includes('/heartbeat') || rawPayload.status === 'online') {
          hasMatchingTelemetry = true;
          if (!packet.isRetain) {
            hasLiveStreamPacket = true;
            latestTelemetryTimestamp = new Date();
          } else if (packetDate && (!latestTelemetryTimestamp || packetDate > latestTelemetryTimestamp)) {
            latestTelemetryTimestamp = packetDate;
          }
        }
        return;
      }

      const tel = rawPayload.telemetry || rawPayload.sensors || rawPayload.data || rawPayload;
      const rawEc = toFiniteNumber(tel.ec ?? tel.pv_ec ?? tel.water_ec ?? tel.field1);
      const rawPh = toFiniteNumber(tel.ph ?? tel.pv_ph ?? tel.water_ph ?? tel.field2);
      const rawTemp = toFiniteNumber(tel.water_temp ?? tel.pv_water_temp ?? tel.temp ?? tel.field3);
      const phaseStr = tel.phase || tel.fertigation?.phase || (tel.fertigation?.is_running ? 'RUNNING' : 'READY');

      if (rawEc === null && rawPh === null && rawTemp === null) return;

      const prev = liveMetricsRef.current || {};
      const currentMetrics = {
        field1: rawEc !== null && rawEc > 0 ? rawEc : prev.field1 || 0,
        field2: rawPh !== null && rawPh > 0 ? rawPh : prev.field2 || 0,
        field3: rawTemp !== null && rawTemp > 0 ? rawTemp : prev.field3 || 0,
        field4: phaseStr,
      };

      hasMatchingTelemetry = true;
      if (!packet.isRetain) {
        hasLiveStreamPacket = true;
        latestTelemetryTimestamp = new Date();
      } else if (packetDate && (!latestTelemetryTimestamp || packetDate > latestTelemetryTimestamp)) {
        latestTelemetryTimestamp = packetDate;
      }

      previousMetricsRef.current = currentMetrics;
      liveMetricsRef.current = currentMetrics;
      setActiveMetrics(currentMetrics);

      setChartData((prevChart) => {
        const nextChart = { ...prevChart };
        FERTIGATION_FIELDS.forEach((f) => {
          const val = currentMetrics[f.key];
          if (val !== null && val !== undefined && val > 0) {
            nextChart[f.key] = [...(nextChart[f.key] || []), { time: timeStr, value: val }].slice(-24);
          }
        });
        return nextChart;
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
    initialHasSnapshot: Boolean(initialCache?.activeMetrics),
    onAnalyticsData: handleAnalyticsData,
    onPackets: handlePackets,
  });

  return (
    <StandardMetricGrid
      allDevices={allDevices}
      selectedDeviceId={selectedDeviceId}
      onDeviceChange={onDeviceChange}
      deviceMeta={deviceMeta}
      monitorCategory="fertigation"
      isDeviceOnline={isDeviceOnline}
      lastUpdated={liveDevice?.lastUpdated}
      loading={loading}
      hasNewData={hasNewData}
      onRefresh={handleRefresh}
      liveDevice={liveDevice}
      activeFields={FERTIGATION_FIELDS}
      activeMetrics={activeMetrics}
      chartData={chartData}
    />
  );
};

export default FertigationMonitor;
