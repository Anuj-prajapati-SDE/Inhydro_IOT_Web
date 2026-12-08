import { useState, useCallback, useRef } from 'react';
import { Thermometer, Droplets, Activity } from 'lucide-react';
import StandardMetricGrid from './shared/StandardMetricGrid';
import { useDeviceLiveStream } from './shared/useDeviceLiveStream';
import {
  formatChartTime,
  readLiveCache,
  resolveLiveDeviceFromAnalytics,
  toFiniteNumber,
  writeLiveCache,
} from './shared/telemetryUtils';

const BASE_CLIMATE_FIELDS = [
  { key: 'field5', label: 'Room Temp', icon: Thermometer, unit: '°C', type: 'temperature' },
  { key: 'field6', label: 'Room Humidity', icon: Droplets, unit: '%', type: 'moisture' },
];

const CO2_FIELD = {
  key: 'field8',
  label: 'CO2 Level',
  icon: Activity,
  unit: 'ppm',
  type: 'co2',
};

const getCleanClimateCache = (deviceId) => {
  const cached = readLiveCache(deviceId);
  if (!cached) return null;
  const cleaned = { ...cached };
  if (Array.isArray(cleaned.activeFields)) {
    cleaned.activeFields = cleaned.activeFields.filter(
      (f) =>
        f.key !== 'field3' &&
        f.key !== 'field4' &&
        !String(f.label || '').toLowerCase().includes('ec') &&
        !String(f.label || '').toLowerCase().includes('ph')
    );
  }
  if (cleaned.chartData) {
    delete cleaned.chartData.field3;
    delete cleaned.chartData.field4;
  }
  if (cleaned.activeMetrics) {
    delete cleaned.activeMetrics.field3;
    delete cleaned.activeMetrics.field4;
  }
  return cleaned;
};

/**
 * Dedicated monitor for MD02 Climate / RP4IoT / RajapawRia / Awasthi Farm controllers.
 * Strictly displays Room Temp, Room Humidity, and optional CO2 (never leaks EC/pH).
 */
const Rp4iotMonitor = ({
  allDevices,
  selectedDeviceId,
  onDeviceChange,
  deviceMeta,
  apiBase,
  token,
}) => {
  const [initialCache] = useState(() => getCleanClimateCache(selectedDeviceId));

  const [activeFields, setActiveFields] = useState(
    initialCache?.activeFields || BASE_CLIMATE_FIELDS
  );
  const [activeMetrics, setActiveMetrics] = useState(initialCache?.activeMetrics || {});
  const [chartData, setChartData] = useState(initialCache?.chartData || {});

  const liveMetricsRef = useRef(initialCache?.activeMetrics || {});
  const previousMetricsRef = useRef(null);
  const lastPacketOrderTsRef = useRef(0);
  const lastChartSigRef = useRef('');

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

      const extract = (feedItem, key) => {
        if (!feedItem) return null;
        const sData =
          feedItem.sensor_data || feedItem.telemetry?.sensor_data || feedItem.data?.sensor_data || {};
        const rawD = feedItem.data || {};
        if (key === 'field5') {
          return (
            toFiniteNumber(feedItem.field5) ??
            toFiniteNumber(feedItem.field1) ??
            toFiniteNumber(sData.room_temp ?? sData.temp ?? sData.temperature ?? rawD.room_temp ?? rawD.temp)
          );
        }
        if (key === 'field6') {
          return (
            toFiniteNumber(feedItem.field6) ??
            toFiniteNumber(feedItem.field2) ??
            toFiniteNumber(sData.room_humi ?? sData.humi ?? sData.humidity ?? rawD.room_humi ?? rawD.humi)
          );
        }
        if (key === 'field8') {
          return toFiniteNumber(feedItem.field8) ?? toFiniteNumber(sData.co2 ?? rawD.co2);
        }
        return null;
      };

      const hasCo2 = feeds.some((f) => {
        const v = extract(f, 'field8');
        return v !== null && v > 0;
      });
      const fields = hasCo2 ? [...BASE_CLIMATE_FIELDS, CO2_FIELD] : BASE_CLIMATE_FIELDS;

      const currentMetrics = {};
      fields.forEach((f) => {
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
      fields.forEach((f) => {
        const pts = [];
        feeds.forEach((feed) => {
          const val = extract(feed, f.key);
          if (val === null) return;
          pts.push({ time: formatChartTime(feed.created_at || feed.timestamp, true), value: val });
        });
        nextChart[f.key] = pts.slice(-24);
      });

      setActiveFields(fields);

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
          activeFields: fields,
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

    validPackets.forEach(({ packet, payload, rawPayload, topic, explicitPayloadDate, packetDate, timeStr }) => {
      const tel = rawPayload.telemetry || rawPayload.sensors || rawPayload.data || rawPayload || {};
      const sData = rawPayload.sensor_data || payload.sensor_data || rawPayload.sensors || payload.sensors || {};

      const roomTempVal = toFiniteNumber(
        tel.field5 ?? sData.room_temp ?? tel.room_temp ?? sData.temp ?? tel.temp ?? tel.field1
      );
      const roomHumiVal = toFiniteNumber(
        tel.field6 ?? sData.room_humi ?? tel.room_humi ?? sData.humi ?? tel.humi ?? sData.humidity ?? tel.humidity ?? tel.field2
      );
      const co2Val = toFiniteNumber(tel.field8 ?? sData.co2 ?? tel.co2);

      const hasFinite = [roomTempVal, roomHumiVal, co2Val].some((v) => v !== null);
      const isHeartbeatOrCmd =
        topic.includes('/heartbeat') ||
        topic.endsWith('/status') ||
        topic.includes('/setpoints') ||
        topic.includes('/config') ||
        topic.includes('/command') ||
        topic.includes('/request_sync') ||
        (topic.includes('/state') && !hasFinite) ||
        !hasFinite;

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

      const nowMs = Date.now();
      const pktEpochMs = explicitPayloadDate ? explicitPayloadDate.getTime() : 0;
      const isReasonableTs = pktEpochMs > 0 && Math.abs(nowMs - pktEpochMs) < 24 * 60 * 60 * 1000;
      if (!packet.isRetain && isReasonableTs && lastPacketOrderTsRef.current > 0 && pktEpochMs < lastPacketOrderTsRef.current) {
        return;
      }

      const prevLive = liveMetricsRef.current || {};
      const climateOnline = rawPayload.climate_online !== false;

      const currentMetrics = {
        field5: climateOnline && roomTempVal !== null ? roomTempVal : prevLive.field5 ?? null,
        field6: climateOnline && roomHumiVal !== null ? roomHumiVal : prevLive.field6 ?? null,
        field8: co2Val !== null ? co2Val : prevLive.field8 ?? null,
      };

      const fields = [...BASE_CLIMATE_FIELDS];
      if ((co2Val ?? prevLive.field8 ?? 0) > 0) {
        fields.push(CO2_FIELD);
      }

      hasMatchingTelemetry = true;
      if (!packet.isRetain && isReasonableTs && pktEpochMs > lastPacketOrderTsRef.current) {
        lastPacketOrderTsRef.current = pktEpochMs;
      }
      if (!packet.isRetain) {
        hasLiveStreamPacket = true;
        latestTelemetryTimestamp = new Date();
      } else if (packetDate && (!latestTelemetryTimestamp || packetDate > latestTelemetryTimestamp)) {
        latestTelemetryTimestamp = packetDate;
      }

      previousMetricsRef.current = currentMetrics;
      liveMetricsRef.current = currentMetrics;
      setActiveFields(fields);
      setActiveMetrics(currentMetrics);

      const chartSig = `${timeStr}|${fields.map((f) => `${f.key}:${currentMetrics[f.key] ?? 'n'}`).join(',')}`;
      if (chartSig !== lastChartSigRef.current) {
        lastChartSigRef.current = chartSig;
        setChartData((prevChart) => {
          const nextChart = { ...prevChart };
          fields.forEach((f) => {
            const v = currentMetrics[f.key];
            if (v !== null && v !== undefined && Number.isFinite(v)) {
              nextChart[f.key] = [...(nextChart[f.key] || []), { time: timeStr, value: v }].slice(-24);
            }
          });
          return nextChart;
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
      monitorCategory="rp4iot"
      isDeviceOnline={isDeviceOnline}
      lastUpdated={liveDevice?.lastUpdated}
      loading={loading}
      hasNewData={hasNewData}
      onRefresh={handleRefresh}
      liveDevice={liveDevice}
      activeFields={activeFields}
      activeMetrics={activeMetrics}
      chartData={chartData}
    />
  );
};

export default Rp4iotMonitor;
