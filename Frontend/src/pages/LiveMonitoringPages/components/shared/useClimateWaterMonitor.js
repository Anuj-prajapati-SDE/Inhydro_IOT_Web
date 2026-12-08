import { useState, useCallback, useRef } from 'react';
import { Thermometer, Droplets, Zap, FlaskConical, Activity } from 'lucide-react';
import { useDeviceLiveStream } from './useDeviceLiveStream';
import {
  formatChartTime,
  getFieldDisplayInfo,
  readLiveCache,
  resolveLiveDeviceFromAnalytics,
  toFiniteNumber,
  writeLiveCache,
} from './telemetryUtils';

const CO2_FIELD = {
  key: 'field8',
  label: 'CO2 Level',
  icon: Activity,
  unit: 'ppm',
  type: 'co2',
};

const EC_FIELD = {
  key: 'field3',
  label: 'Water EC',
  icon: Zap,
  unit: 'mS/cm',
  type: 'ec',
};

const PH_FIELD = {
  key: 'field4',
  label: 'Water pH',
  icon: FlaskConical,
  unit: 'pH',
  type: 'ph',
};

const sanitizeCache = (deviceId, includeEcPh) => {
  const cached = readLiveCache(deviceId);
  if (!cached || includeEcPh) return cached;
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
 * Shared parameterized telemetry hook for dedicated farm monitors
 * (ReetikaFarmMonitor, RitikaFarmMonitor, AwasthiFarmMonitor).
 */
export const useClimateWaterMonitor = ({
  selectedDeviceId,
  deviceMeta,
  apiBase,
  token,
  baseFields,
  includeEcPh = false,
}) => {
  const [initialCache] = useState(() => sanitizeCache(selectedDeviceId, includeEcPh));

  const [activeFields, setActiveFields] = useState(
    initialCache?.activeFields || baseFields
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

      if (!includeEcPh) {
        fields = fields.filter((f) => {
          const lbl = String(f.label || '').toLowerCase();
          return !lbl.includes('ec') && !lbl.includes('ph') && f.key !== 'field3' && f.key !== 'field4';
        });
      }

      if (fields.length === 0) {
        fields = baseFields;
      }

      const extract = (feedItem, field) => {
        if (!feedItem) return null;
        const feedSData =
          feedItem.sensor_data || feedItem.telemetry?.sensor_data || feedItem.data?.sensor_data || {};
        const rawD = feedItem.data || {};
        let val = toFiniteNumber(feedItem[field.key]);
        if (val === null) {
          if (field.type === 'temperature') {
            val = toFiniteNumber(
              feedItem.field5 ?? feedItem.field1 ?? feedSData.room_temp ?? feedSData.temp ?? rawD.room_temp ?? rawD.temp
            );
          } else if (field.type === 'moisture') {
            val = toFiniteNumber(
              feedItem.field6 ?? feedItem.field2 ?? feedSData.room_humi ?? feedSData.humi ?? feedSData.humidity ?? rawD.room_humi ?? rawD.humi
            );
          } else if (includeEcPh && field.type === 'ec') {
            val = toFiniteNumber(feedSData.ec ?? feedSData.water_ec ?? rawD.ec);
          } else if (includeEcPh && field.type === 'ph') {
            val = toFiniteNumber(feedSData.ph ?? feedSData.water_ph ?? rawD.ph);
          } else if (field.type === 'co2') {
            val = toFiniteNumber(feedSData.co2 ?? rawD.co2);
          }
        }
        return val;
      };

      const currentMetrics = {};
      fields.forEach((f) => {
        let val = extract(latestFeed, f);
        if (val === null) {
          for (let i = feeds.length - 1; i >= 0; i--) {
            const cand = extract(feeds[i], f);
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
          const val = extract(feed, f);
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
    [deviceMeta, selectedDeviceId, baseFields, includeEcPh]
  );

  const handlePackets = useCallback(
    (validPackets) => {
      let hasMatchingTelemetry = false;
      let hasLiveStreamPacket = false;
      let latestTelemetryTimestamp = null;

      validPackets.forEach(({ packet, payload, rawPayload, topic, explicitPayloadDate, packetDate, timeStr }) => {
        const tel = rawPayload.telemetry || rawPayload.sensors || rawPayload.data || rawPayload || {};
        const sData = rawPayload.sensor_data || payload.sensor_data || rawPayload.sensors || payload.sensors || {};

        const tempVal = toFiniteNumber(
          tel.field1 ?? sData.temp ?? sData.room_temp ?? tel.temp ?? tel.room_temp ?? tel.field5
        );
        const humiVal = toFiniteNumber(
          tel.field2 ?? sData.humi ?? sData.humidity ?? sData.room_humi ?? tel.humi ?? tel.humidity ?? tel.room_humi ?? tel.field6
        );
        const ecVal = includeEcPh
          ? toFiniteNumber(sData.ec ?? sData.water_ec ?? tel.ec ?? tel.water_ec ?? tel.field3)
          : null;
        const phVal = includeEcPh
          ? toFiniteNumber(sData.ph ?? sData.water_ph ?? tel.ph ?? tel.water_ph ?? tel.field4)
          : null;
        const co2Val = toFiniteNumber(tel.field8 ?? sData.co2 ?? tel.co2);

        const hasFinite = [tempVal, humiVal, ecVal, phVal, co2Val].some((v) => v !== null);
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
        const primaryTempKey = baseFields[0]?.key || 'field1';
        const primaryHumiKey = baseFields[1]?.key || 'field2';

        const currentMetrics = {
          [primaryTempKey]: tempVal !== null ? tempVal : prevLive[primaryTempKey] ?? null,
          [primaryHumiKey]: humiVal !== null ? humiVal : prevLive[primaryHumiKey] ?? null,
          ...(includeEcPh
            ? {
                field3: ecVal !== null ? ecVal : prevLive.field3 ?? null,
                field4: phVal !== null ? phVal : prevLive.field4 ?? null,
              }
            : {}),
          field8: co2Val !== null ? co2Val : prevLive.field8 ?? null,
        };

        const fields = [
          { key: primaryTempKey, label: baseFields[0]?.label || 'Temperature', icon: Thermometer, unit: '°C', type: 'temperature' },
          { key: primaryHumiKey, label: baseFields[1]?.label || 'Humidity', icon: Droplets, unit: '%', type: 'moisture' },
        ];

        if (includeEcPh) {
          if ((ecVal ?? prevLive.field3 ?? 0) > 0 || tel.ec !== undefined || sData.ec !== undefined || tel.field3 !== undefined) {
            fields.push(EC_FIELD);
          }
          if ((phVal ?? prevLive.field4 ?? 0) > 0 || tel.ph !== undefined || sData.ph !== undefined || tel.field4 !== undefined) {
            fields.push(PH_FIELD);
          }
        }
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
    },
    [baseFields, includeEcPh]
  );

  const stream = useDeviceLiveStream({
    device: deviceMeta,
    apiBase,
    token,
    initialLiveDevice: initialCache?.liveDevice || null,
    initialHasSnapshot: Boolean(initialCache?.activeMetrics),
    onAnalyticsData: handleAnalyticsData,
    onPackets: handlePackets,
  });

  return {
    ...stream,
    activeFields,
    activeMetrics,
    chartData,
  };
};
