import { useState, useCallback, useRef } from 'react';
import { Thermometer, Droplets, Zap, FlaskConical, Activity } from 'lucide-react';
import StandardMetricGrid from './shared/StandardMetricGrid';
import { useDeviceLiveStream } from './shared/useDeviceLiveStream';
import {
  formatChartTime,
  getFieldDisplayInfo,
  readLiveCache,
  resolveLiveDeviceFromAnalytics,
  toFiniteNumber,
  writeLiveCache,
} from './shared/telemetryUtils';

const BASE_MONIT_FIELDS = [
  { key: 'field3', label: 'Water EC', icon: Zap, unit: 'mS/cm', type: 'ec' },
  { key: 'field4', label: 'Water pH', icon: FlaskConical, unit: 'pH', type: 'ph' },
  { key: 'field5', label: 'Room Temp', icon: Thermometer, unit: '°C', type: 'temperature' },
  { key: 'field6', label: 'Room Humidity', icon: Droplets, unit: '%', type: 'moisture' },
];

const MonitMonitor = ({
  allDevices,
  selectedDeviceId,
  onDeviceChange,
  deviceMeta,
  apiBase,
  token,
}) => {
  const [initialCache] = useState(() => readLiveCache(selectedDeviceId));

  const [activeFields, setActiveFields] = useState(
    initialCache?.activeFields || BASE_MONIT_FIELDS
  );
  const [activeMetrics, setActiveMetrics] = useState(initialCache?.activeMetrics || {});
  const [chartData, setChartData] = useState(initialCache?.chartData || {});

  const liveMetricsRef = useRef(initialCache?.activeMetrics || {});
  const previousMetricsRef = useRef(null);
  const lastPacketOrderTsRef = useRef(0);
  const lastChartSigRef = useRef('');

  const handleAnalyticsData = useCallback(
    (result, { isLiveStreamActive, setLiveDevice, setHasNewData }) => {
      const channel = result?.channel || {};
      const feeds = result?.feeds || [];
      const latestFeed = feeds[feeds.length - 1];

      setLiveDevice((prev) => resolveLiveDeviceFromAnalytics(deviceMeta, latestFeed, prev));
      if (!latestFeed) {
        setHasNewData(false);
        return;
      }
      if (isLiveStreamActive) return;

      let fields = Object.keys(channel)
        .filter((k) => k.startsWith('field') && channel[k] && !channel[k].startsWith('Field '))
        .map((k) => ({
          key: k,
          label: channel[k],
          ...getFieldDisplayInfo(channel[k]),
        }));

      if (fields.length === 0) {
        fields = BASE_MONIT_FIELDS;
      }

      const extract = (feedItem, fieldKey) => {
        if (!feedItem) return null;
        const feedSData =
          feedItem.sensor_data || feedItem.telemetry?.sensor_data || feedItem.data?.sensor_data || {};
        const rawD = feedItem.data || {};
        let val = toFiniteNumber(feedItem[fieldKey]);
        if (val === null) {
          if (fieldKey === 'field5') val = toFiniteNumber(feedSData.room_temp ?? feedSData.temp ?? rawD.room_temp);
          else if (fieldKey === 'field6') val = toFiniteNumber(feedSData.room_humi ?? feedSData.humi ?? rawD.room_humi);
          else if (fieldKey === 'field3') val = toFiniteNumber(feedSData.ec ?? feedSData.water_ec ?? rawD.ec);
          else if (fieldKey === 'field4') val = toFiniteNumber(feedSData.ph ?? feedSData.water_ph ?? rawD.ph);
          else if (fieldKey === 'field8') val = toFiniteNumber(feedSData.co2 ?? rawD.co2);
        }
        return val;
      };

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

      const ecVal = toFiniteNumber(sData.ec ?? sData.water_ec ?? tel.ec ?? tel.water_ec ?? tel.field3);
      const phVal = toFiniteNumber(sData.ph ?? sData.water_ph ?? tel.ph ?? tel.water_ph ?? tel.field4);
      const roomTempVal = toFiniteNumber(
        tel.field5 ?? sData.room_temp ?? tel.room_temp ?? sData.temp ?? tel.temp ?? tel.field1
      );
      const roomHumiVal = toFiniteNumber(
        tel.field6 ?? sData.room_humi ?? tel.room_humi ?? sData.humi ?? tel.humi ?? tel.field2
      );
      const monitWaterTemp = toFiniteNumber(tel.water_temp ?? sData.water_temp);
      const monitMoist = toFiniteNumber(tel.moist ?? tel.moisture ?? sData.moist ?? sData.moisture);
      const co2Val = toFiniteNumber(tel.field8 ?? sData.co2 ?? tel.co2);

      const hasFinite = [ecVal, phVal, roomTempVal, roomHumiVal, monitWaterTemp, monitMoist, co2Val].some(
        (v) => v !== null
      );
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
      const currentMetrics = {
        field3: ecVal !== null ? ecVal : prevLive.field3 ?? null,
        field4: phVal !== null ? phVal : prevLive.field4 ?? null,
        field5: roomTempVal !== null ? roomTempVal : prevLive.field5 ?? null,
        field6: roomHumiVal !== null ? roomHumiVal : prevLive.field6 ?? null,
        field8: co2Val !== null ? co2Val : prevLive.field8 ?? null,
      };

      const fields = [
        { key: 'field3', label: 'Water EC', icon: Zap, unit: 'mS/cm', type: 'ec' },
        { key: 'field4', label: 'Water pH', icon: FlaskConical, unit: 'pH', type: 'ph' },
        { key: 'field5', label: 'Temp', icon: Thermometer, unit: '°C', type: 'temperature' },
        { key: 'field6', label: 'Humidity', icon: Droplets, unit: '%', type: 'moisture' },
      ];

      if (monitWaterTemp !== null && monitWaterTemp !== roomTempVal) {
        currentMetrics.field1 = monitWaterTemp;
        fields.unshift({ key: 'field1', label: 'Water Temp', icon: Thermometer, unit: '°C', type: 'temperature' });
      }
      if (monitMoist !== null && monitMoist !== roomHumiVal) {
        currentMetrics.field2 = monitMoist;
        fields.splice(1, 0, { key: 'field2', label: 'Soil Moisture', icon: Droplets, unit: '%', type: 'moisture' });
      }
      if ((co2Val ?? prevLive.field8 ?? 0) > 0) {
        fields.push({ key: 'field8', label: 'CO2 Level', icon: Activity, unit: 'ppm', type: 'co2' });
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
      monitorCategory="monit"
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

export default MonitMonitor;
