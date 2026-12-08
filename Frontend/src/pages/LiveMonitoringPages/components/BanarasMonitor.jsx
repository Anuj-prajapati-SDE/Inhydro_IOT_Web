import { useState, useCallback, useRef } from 'react';
import { Thermometer, Droplets, Zap, FlaskConical } from 'lucide-react';
import StandardMetricGrid from './shared/StandardMetricGrid';
import { useDeviceLiveStream } from './shared/useDeviceLiveStream';
import {
  formatChartTime,
  readLiveCache,
  resolveLiveDeviceFromAnalytics,
  toFiniteNumber,
  writeLiveCache,
} from './shared/telemetryUtils';

const BASE_BANARAS_FIELDS = [
  { key: 'field1', label: 'Room Temp', icon: Thermometer, unit: '°C', type: 'temperature' },
  { key: 'field2', label: 'Room Humidity', icon: Droplets, unit: '%', type: 'moisture' },
  { key: 'field3', label: 'Water EC', icon: Zap, unit: 'mS/cm', type: 'ec' },
  { key: 'field4', label: 'Water pH', icon: FlaskConical, unit: 'pH', type: 'ph' },
];

const WATER_TEMP_FIELD = {
  key: 'field6',
  label: 'Water Temp',
  icon: Thermometer,
  unit: '°C',
  type: 'temperature',
};

const getValidBanarasCache = (deviceId) => {
  const cached = readLiveCache(deviceId);
  if (!cached || !Array.isArray(cached.activeFields)) return cached;
  const hasWrongFertCache =
    cached.activeFields.some((f) => String(f.label || '').toLowerCase() === 'water temp') &&
    !cached.activeFields.some((f) => String(f.label || '').toLowerCase().includes('room hum'));
  return hasWrongFertCache ? null : cached;
};

const BanarasMonitor = ({
  allDevices,
  selectedDeviceId,
  onDeviceChange,
  deviceMeta,
  apiBase,
  token,
}) => {
  const [initialCache] = useState(() => getValidBanarasCache(selectedDeviceId));

  const [activeFields, setActiveFields] = useState(
    initialCache?.activeFields || BASE_BANARAS_FIELDS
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

      const extract = (feedItem, fieldKey) => {
        if (!feedItem) return null;
        const feedSData =
          feedItem.sensor_data || feedItem.telemetry?.sensor_data || feedItem.data?.sensor_data || {};
        const rawD = feedItem.data || {};
        let val = toFiniteNumber(feedItem[fieldKey]);
        if (val === null) {
          if (fieldKey === 'field1') val = toFiniteNumber(feedSData.room_temp ?? feedSData.temp ?? rawD.temp);
          else if (fieldKey === 'field2') val = toFiniteNumber(feedSData.room_humi ?? feedSData.humi ?? rawD.humi);
          else if (fieldKey === 'field3') val = toFiniteNumber(feedSData.ec ?? feedSData.water_ec ?? rawD.ec);
          else if (fieldKey === 'field4') val = toFiniteNumber(feedSData.ph ?? feedSData.water_ph ?? rawD.ph);
          else if (fieldKey === 'field6') val = toFiniteNumber(feedSData.water_temp ?? rawD.water_temp);
        }
        if (val === 0) {
          if ((fieldKey === 'field1' || fieldKey === 'field2') && rawD.climate_online === false) return null;
          if ((fieldKey === 'field3' || fieldKey === 'field4') && rawD.sensor_online === false) return null;
        }
        return val;
      };

      const hasWaterTemp = feeds.some((f) => extract(f, 'field6') !== null);
      const fields = hasWaterTemp ? [...BASE_BANARAS_FIELDS, WATER_TEMP_FIELD] : BASE_BANARAS_FIELDS;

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

      const bTemp = toFiniteNumber(tel.temp ?? tel.room_temp ?? sData.temp ?? tel.field1);
      const bHumi = toFiniteNumber(tel.humi ?? tel.room_humi ?? sData.humi ?? tel.field2);
      const bEc = toFiniteNumber(tel.ec ?? sData.ec ?? tel.field3);
      const bPh = toFiniteNumber(tel.ph ?? sData.ph ?? tel.field4);
      const waterTempVal = toFiniteNumber(tel.water_temp ?? sData.water_temp ?? tel.field6);

      const hasFinite = [bTemp, bHumi, bEc, bPh, waterTempVal].some((v) => v !== null);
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
      const waterOnline = rawPayload.sensor_online !== false;
      const climateOnline = rawPayload.climate_online !== false;

      const currentMetrics = {
        field1: climateOnline && bTemp !== null ? bTemp : prevLive.field1 ?? null,
        field2: climateOnline && bHumi !== null ? bHumi : prevLive.field2 ?? null,
        field3: waterOnline && bEc !== null ? bEc : prevLive.field3 ?? null,
        field4: waterOnline && bPh !== null ? bPh : prevLive.field4 ?? null,
      };

      const fields = [...BASE_BANARAS_FIELDS];
      if (waterTempVal !== null && waterOnline) {
        currentMetrics.field6 = waterTempVal;
        fields.push(WATER_TEMP_FIELD);
      } else if (prevLive.field6 !== undefined && prevLive.field6 !== null) {
        currentMetrics.field6 = prevLive.field6;
        fields.push(WATER_TEMP_FIELD);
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
      monitorCategory="banaras"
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

export default BanarasMonitor;
