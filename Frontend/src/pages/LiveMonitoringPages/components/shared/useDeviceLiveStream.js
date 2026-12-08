import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { createMqttClient } from '../../../../utils/mqtt';
import { telemetryWs } from '../../../../utils/websocketClient';
import {
  buildDeviceIdentifiers,
  computeIsDeviceOnline,
  extractRawPayload,
  FRESHNESS_THRESHOLD_MS,
  FUTURE_SKEW_TOLERANCE_MS,
  isOutboundCommandTopic,
  packetMatchesDevice,
  parsePacketTime,
  resolveTargetMqttId,
} from './telemetryUtils';

/**
 * Isolated per-device live telemetry hook.
 * Guarantees zero cross-device data mixing via:
 * - Strict activeDeviceIdRef guard on every async fetch and stream packet
 * - AbortController cancellation when unmounting or switching devices
 * - Automatic MQTT / WebSocket / SSE cleanup on unmount
 * - 150ms micro-batch buffer scoped strictly to this component instance
 */
export const useDeviceLiveStream = ({
  device,
  apiBase,
  token,
  analyticsQuery = 'live=true&limit=30',
  pollIntervalMs = 12000,
  initialLiveDevice = null,
  initialHasSnapshot = false,
  onAnalyticsData,
  onPackets,
}) => {
  const deviceId = device?._id || device?.id || '';

  const [loading, setLoading] = useState(!initialHasSnapshot);
  const [hasNewData, setHasNewData] = useState(true);
  const [liveDevice, setLiveDevice] = useState(initialLiveDevice);
  const [isMqttConnected, setIsMqttConnected] = useState(false);
  const [nowTime, setNowTime] = useState(() => Date.now());

  const activeDeviceIdRef = useRef(deviceId);
  const lastLiveStreamTimeRef = useRef(0);
  const newDataTimeoutRef = useRef(null);
  const incomingBufferRef = useRef([]);
  const flushTimeoutRef = useRef(null);
  const abortControllerRef = useRef(null);

  const onAnalyticsRef = useRef(onAnalyticsData);
  const onPacketsRef = useRef(onPackets);

  useEffect(() => {
    activeDeviceIdRef.current = deviceId;
  }, [deviceId]);

  useEffect(() => {
    onAnalyticsRef.current = onAnalyticsData;
  }, [onAnalyticsData]);

  useEffect(() => {
    onPacketsRef.current = onPackets;
  }, [onPackets]);

  const targetMqttId = useMemo(() => resolveTargetMqttId(device), [device]);
  const candidateIdentifiers = useMemo(() => buildDeviceIdentifiers(device), [device]);

  // Real-time 5s freshness ticker
  useEffect(() => {
    const interval = setInterval(() => {
      setNowTime(Date.now());
    }, 5000);
    return () => clearInterval(interval);
  }, []);

  // Cleanup timers and pending requests on unmount
  useEffect(() => {
    return () => {
      if (newDataTimeoutRef.current) clearTimeout(newDataTimeoutRef.current);
      if (flushTimeoutRef.current) clearTimeout(flushTimeoutRef.current);
      if (abortControllerRef.current) abortControllerRef.current.abort();
      incomingBufferRef.current = [];
    };
  }, []);

  const isDeviceOnline = useMemo(
    () => computeIsDeviceOnline(liveDevice, device, nowTime),
    [liveDevice, device, nowTime]
  );

  const markOffline = useCallback(
    (devMeta) => {
      lastLiveStreamTimeRef.current = 0;
      setHasNewData(false);
      setLiveDevice((prev) => ({
        id: deviceId,
        name: prev?.name || devMeta?.name || 'Live Sensor Data',
        location: prev?.location || devMeta?.location || 'Private Broker Stream',
        status: 'offline',
        lastUpdated: prev?.lastUpdated || devMeta?.lastUpdated || null,
      }));
    },
    [deviceId]
  );

  const applyLiveTimestamp = useCallback(
    (timestampDate, fromStream = true) => {
      if (!timestampDate || activeDeviceIdRef.current !== deviceId) return;
      const diffMs = Date.now() - timestampDate.getTime();
      const isFresh = diffMs < FRESHNESS_THRESHOLD_MS && diffMs > -FUTURE_SKEW_TOLERANCE_MS;

      setLiveDevice({
        id: deviceId,
        name: device?.name || 'Live Sensor Data',
        location: device?.location || 'Private Broker Stream',
        status: isFresh ? 'online' : 'offline',
        lastUpdated: timestampDate.toISOString(),
      });

      setLoading(false);
      if (fromStream && isFresh) {
        setHasNewData(true);
        if (newDataTimeoutRef.current) clearTimeout(newDataTimeoutRef.current);
        newDataTimeoutRef.current = setTimeout(() => {
          setHasNewData(false);
          newDataTimeoutRef.current = null;
        }, 2000);
      }
    },
    [deviceId, device]
  );

  // REST analytics fetch with AbortController & activeDeviceIdRef guard
  const fetchLiveData = useCallback(async () => {
    if (!deviceId) return;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const url = `${apiBase}/api/devices/${deviceId}/analytics?${analyticsQuery}`;
    const headers = token ? { Authorization: `Bearer ${token}` } : {};

    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      if (activeDeviceIdRef.current !== deviceId) return;

      let result = null;
      if (res.ok) {
        const text = await res.text();
        if (text && text.trim()) {
          try {
            result = JSON.parse(text);
          } catch {
            result = null;
          }
        }
      }

      if (activeDeviceIdRef.current !== deviceId) return;

      if (!result) {
        setLoading(false);
        return;
      }

      const isLiveStreamActive = Date.now() - lastLiveStreamTimeRef.current < 25000;

      if (onAnalyticsRef.current) {
        onAnalyticsRef.current(result, {
          isLiveStreamActive,
          setHasNewData,
          setLiveDevice,
          setLoading,
        });
      }
      setLoading(false);
    } catch (error) {
      if (error?.name === 'AbortError') return;
      console.error(`[LiveMonitoring:${deviceId}] Analytics fetch error:`, error);
      if (activeDeviceIdRef.current === deviceId) {
        setHasNewData(false);
        setLoading(false);
      }
    }
  }, [deviceId, apiBase, token, analyticsQuery]);

  // Initial fetch + 12s fallback poll
  useEffect(() => {
    if (!deviceId) return;
    const initTimer = setTimeout(fetchLiveData, 0);
    const interval = setInterval(fetchLiveData, pollIntervalMs);
    return () => {
      clearTimeout(initTimer);
      clearInterval(interval);
    };
  }, [fetchLiveData, deviceId, pollIntervalMs]);

  const handleBatchedPackets = useCallback(
    (packets) => {
      if (!packets || packets.length === 0 || activeDeviceIdRef.current !== deviceId) return;

      const validPackets = [];
      let latestTelemetryTimestamp = null;

      for (const packet of packets) {
        if (!packet) continue;
        if (!packetMatchesDevice(packet, deviceId, candidateIdentifiers)) continue;

        const topic = String(packet.topic || '').toLowerCase();
        if (isOutboundCommandTopic(topic)) continue;

        const unwrapped = extractRawPayload(packet);
        if (!unwrapped) continue;
        const { payload, rawPayload } = unwrapped;

        if (topic.endsWith('/status') && String(rawPayload.status || '').toLowerCase() === 'offline') {
          markOffline(device);
          continue;
        }

        const explicitPayloadRawTs =
          rawPayload.timestamp ||
          rawPayload.created_at ||
          rawPayload.time ||
          payload.timestamp ||
          payload.created_at ||
          payload.time;
        const explicitPayloadDate = parsePacketTime(explicitPayloadRawTs);
        const packetDate =
          explicitPayloadDate || parsePacketTime(packet.isRetain ? null : packet.timestamp);
        const timeStr = (packetDate || new Date()).toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });

        validPackets.push({
          packet,
          payload,
          rawPayload,
          topic,
          explicitPayloadDate,
          packetDate,
          timeStr,
        });
      }

      if (validPackets.length === 0 || !onPacketsRef.current) return;

      try {
        const res = onPacketsRef.current(validPackets);
        if (res?.hasMatchingTelemetry) {
          if (res.latestTelemetryTimestamp) {
            latestTelemetryTimestamp = res.latestTelemetryTimestamp;
          } else {
            const nonRetain = validPackets.some((p) => !p.packet.isRetain);
            if (nonRetain) {
              lastLiveStreamTimeRef.current = Date.now();
              latestTelemetryTimestamp = new Date();
            } else {
              latestTelemetryTimestamp = validPackets
                .map((p) => p.packetDate)
                .filter(Boolean)
                .sort((a, b) => b - a)[0] || null;
            }
          }

          if (res.hasLiveStreamPacket) {
            lastLiveStreamTimeRef.current = Date.now();
          }

          if (latestTelemetryTimestamp) {
            applyLiveTimestamp(latestTelemetryTimestamp, true);
          }
        }
      } catch (err) {
        console.error(`[LiveMonitoring:${deviceId}] Packet batch processing error:`, err);
      }
    },
    [deviceId, candidateIdentifiers, device, markOffline, applyLiveTimestamp]
  );

  const queuePackets = useCallback(
    (packets) => {
      if (!packets || packets.length === 0 || activeDeviceIdRef.current !== deviceId) return;
      incomingBufferRef.current.push(...packets);

      if (!flushTimeoutRef.current) {
        flushTimeoutRef.current = setTimeout(() => {
          flushTimeoutRef.current = null;
          const queued = [...incomingBufferRef.current];
          incomingBufferRef.current = [];
          if (queued.length > 0 && activeDeviceIdRef.current === deviceId) {
            handleBatchedPackets(queued);
          }
        }, 150);
      }
    },
    [deviceId, handleBatchedPackets]
  );

  // Direct MQTT subscription scoped strictly to this device
  useEffect(() => {
    if (!deviceId || candidateIdentifiers.length === 0) return;

    let client = null;
    try {
      client = createMqttClient();

      client.on('connect', () => {
        setIsMqttConnected(true);
        candidateIdentifiers.forEach((id) => {
          client.subscribe(`inhydro/${id}/#`, { qos: 0 });
          const lowerId = id.toLowerCase();
          if (lowerId !== id) {
            client.subscribe(`inhydro/${lowerId}/#`, { qos: 0 });
          }
        });
      });

      client.on('message', (topic, message, packet) => {
        try {
          const payloadData = JSON.parse(message.toString());
          const parts = topic.split('/');
          const mqttId = parts[1] || '';
          const isRetain = Boolean(packet && packet.retain);
          queuePackets([
            {
              deviceId,
              mqttId,
              topic,
              data: payloadData,
              isRetain,
              timestamp: isRetain ? null : new Date(),
            },
          ]);
        } catch {
          // Ignore non-JSON MQTT frames
        }
      });

      client.on('close', () => setIsMqttConnected(false));
      client.on('error', () => setIsMqttConnected(false));
    } catch (err) {
      console.warn(`[LiveMonitoring:${deviceId}] Direct MQTT skipped:`, err);
    }

    return () => {
      if (client) {
        try {
          client.end(true);
        } catch {
          // Ignore close errors
        }
      }
      setIsMqttConnected(false);
    };
  }, [deviceId, candidateIdentifiers, queuePackets]);

  // WebSocket + SSE fallback scoped strictly to this device
  useEffect(() => {
    if (!deviceId) return;

    const targetRooms = Array.from(
      new Set(
        [
          String(deviceId).toLowerCase(),
          targetMqttId ? String(targetMqttId).toLowerCase() : null,
          ...candidateIdentifiers.map((id) => String(id).toLowerCase()),
        ].filter(Boolean)
      )
    );

    telemetryWs.subscribe(targetRooms);

    const unsubscribeWs = telemetryWs.onMessage((packet) => {
      if (!packet) return;
      const incomingDevId = packet.deviceId ? String(packet.deviceId).toLowerCase() : null;
      const incomingMqttId = packet.mqttId ? String(packet.mqttId).toLowerCase() : null;
      const topicParts = String(packet.topic || '')
        .toLowerCase()
        .split('/')
        .filter(Boolean);
      const topicSeg = topicParts[0] === 'inhydro' && topicParts[1] ? topicParts[1] : null;

      const isMatch =
        targetRooms.includes(incomingDevId) ||
        targetRooms.includes(incomingMqttId) ||
        (topicSeg && targetRooms.includes(topicSeg));

      if (isMatch && (packet.data || packet.telemetry || packet.sensors)) {
        setIsMqttConnected(true);
        queuePackets([packet]);
      }
    });

    let eventSource = null;
    const stopSse = () => {
      if (eventSource) {
        eventSource.close();
        eventSource = null;
      }
    };

    const startSse = () => {
      if (telemetryWs.isConnected || eventSource) return;
      try {
        const queryParams = new URLSearchParams();
        queryParams.set('deviceId', deviceId);
        if (targetMqttId) queryParams.set('mqttId', targetMqttId);

        const sseUrl = `${apiBase}/api/devices/stream?${queryParams.toString()}`;
        eventSource = new EventSource(sseUrl);

        eventSource.onopen = () => setIsMqttConnected(true);
        eventSource.onmessage = (event) => {
          try {
            if (!event.data || event.data.startsWith(':')) return;
            const packet = JSON.parse(event.data);
            if (packet && (packet.data || packet.telemetry || packet.sensors)) {
              queuePackets([packet]);
            }
          } catch {
            // Ignore malformed SSE frames
          }
        };
      } catch (err) {
        console.warn(`[LiveMonitoring:${deviceId}] SSE setup skipped:`, err);
      }
    };

    let fallbackTimer = setTimeout(startSse, 1500);

    const unbindWsState = telemetryWs.onConnectionChange((connected) => {
      if (connected) {
        stopSse();
      } else {
        clearTimeout(fallbackTimer);
        fallbackTimer = setTimeout(startSse, 1500);
      }
    });

    return () => {
      clearTimeout(fallbackTimer);
      unbindWsState();
      telemetryWs.unsubscribe(targetRooms);
      unsubscribeWs();
      stopSse();
    };
  }, [deviceId, targetMqttId, candidateIdentifiers, queuePackets, apiBase]);

  const handleRefresh = useCallback(() => {
    setLoading(true);
    fetchLiveData();
  }, [fetchLiveData]);

  return {
    deviceId,
    targetMqttId,
    loading,
    setLoading,
    hasNewData,
    setHasNewData,
    liveDevice,
    setLiveDevice,
    isDeviceOnline,
    isMqttConnected,
    lastLiveStreamTimeRef,
    handleRefresh,
  };
};
