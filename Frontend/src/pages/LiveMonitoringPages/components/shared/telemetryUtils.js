import {
  Thermometer,
  Droplets,
  Zap,
  FlaskConical,
  Radio,
  Activity,
} from 'lucide-react';

export const FRESHNESS_THRESHOLD_MS = 45 * 1000;
export const FUTURE_SKEW_TOLERANCE_MS = 60 * 1000;

/**
 * Parse timestamps across ISO strings, "YYYY-MM-DD HH:mm:ss", Date objects,
 * and epoch seconds/milliseconds.
 */
export const parsePacketTime = (rawTs) => {
  if (!rawTs) return null;
  if (rawTs instanceof Date) return Number.isNaN(rawTs.getTime()) ? null : rawTs;

  if (typeof rawTs === 'number' && Number.isFinite(rawTs)) {
    const ms = rawTs > 0 && rawTs < 1e12 ? rawTs * 1000 : rawTs;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  if (typeof rawTs === 'string') {
    const trimmed = rawTs.trim();
    if (!trimmed) return null;
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const num = Number(trimmed);
      const ms = num > 0 && num < 1e12 ? num * 1000 : num;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const isoStr =
      trimmed.includes(' ') && !trimmed.includes('T')
        ? trimmed.replace(' ', 'T')
        : trimmed;
    const d = new Date(isoStr);
    if (!Number.isNaN(d.getTime())) return d;
  }

  const d = new Date(rawTs);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const formatChartTime = (rawTs, withSeconds = true) => {
  const d = parsePacketTime(rawTs) || new Date();
  return d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' } : {}),
  });
};

export const toFiniteNumber = (v) => {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Strictly evaluate device online freshness using the 45-second watchdog window.
 */
export const computeIsDeviceOnline = (liveDevice, deviceMeta, nowTime) => {
  if (deviceMeta?.status === 'blocked') return false;

  const evalTs = (tsInput) => {
    const d = parsePacketTime(tsInput);
    if (!d) return false;
    const diffMs = nowTime - d.getTime();
    return diffMs >= -FUTURE_SKEW_TOLERANCE_MS && diffMs < FRESHNESS_THRESHOLD_MS;
  };

  if (liveDevice) {
    if (!liveDevice.lastUpdated) return false;
    return evalTs(liveDevice.lastUpdated);
  }

  const metaTs = deviceMeta?.latestPacketTime || deviceMeta?.lastUpdated;
  return metaTs ? evalTs(metaTs) : false;
};

export const getFieldDisplayInfo = (name) => {
  const lower = String(name || '').toLowerCase();
  if (lower.includes('temp')) return { icon: Thermometer, unit: '°C', type: 'temperature' };
  if (lower.includes('moist') || lower.includes('humid')) return { icon: Droplets, unit: '%', type: 'moisture' };
  if (lower.includes('ec') || lower.includes('conduct')) return { icon: Zap, unit: 'mS/cm', type: 'ec' };
  if (lower.includes('ph')) return { icon: FlaskConical, unit: 'pH', type: 'ph' };
  if (lower.includes('co2') || lower.includes('carbon')) return { icon: Activity, unit: 'ppm', type: 'co2' };
  return { icon: Radio, unit: '', type: 'default' };
};

/**
 * Resolve the primary MQTT topic identifier for a device without mixing across devices.
 */
export const resolveTargetMqttId = (deviceMeta) => {
  if (!deviceMeta) return '';
  if (deviceMeta.mqttId) return String(deviceMeta.mqttId).trim();

  const type = String(deviceMeta.deviceType || '').toLowerCase();
  if (type === 'office_control') return 'system2';
  if (type === 'fertigation') return 'fertigation';
  if (type === 'banaras_setup' || type === 'banaras') return 'banaras_setup';
  if (type === 'controlling') return 'controlling';

  return String(deviceMeta.name || deviceMeta.id || deviceMeta._id || '').trim();
};

/**
 * Build isolated candidate identifiers for a specific device.
 * Legacy generic aliases are ONLY added when the device has no explicit mqttId,
 * preventing multiple devices of the same type from receiving each other's packets.
 */
export const buildDeviceIdentifiers = (deviceMeta) => {
  if (!deviceMeta) return [];

  const type = String(deviceMeta.deviceType || '').toLowerCase();
  const hasExplicitMqttId = Boolean(deviceMeta.mqttId && String(deviceMeta.mqttId).trim());

  const ids = [
    deviceMeta._id,
    deviceMeta.id,
    deviceMeta.mqttId,
    deviceMeta.name,
  ];

  // Known deviceType aliases (only add shared fallback names if device doesn't have its own distinct mqttId)
  if (!hasExplicitMqttId) {
    if (type === 'office_control') ids.push('system2');
    if (type === 'controlling') ids.push('controlling');
    if (type === 'fertigation') ids.push('fertigation', 'control12');
    if (type === 'rp4iot') ids.push('rp4iot', 'rp4_controller');
    if (type === 'awasthi_farm') ids.push('awasthi_farm', 'awasthi');
    if (type === 'reetika_farm' || type === 'ritika_farm') ids.push('reetika_farm', 'ritika_farm');
    if (type === 'banaras_setup' || type === 'banaras') ids.push('banaras_setup', 'banaras');
    if (type === 'multi_sensor' || type === 'cold_storage' || type === 'cold_room' || type === 'coldroom') {
      ids.push('cold_room', 'cold_storage', 'control123');
    }
  } else {
    // Allow direct alias only for exact matching legacy pairs when mqttId itself uses the alias
    const mqttLower = String(deviceMeta.mqttId).trim().toLowerCase();
    if (type === 'fertigation' && (mqttLower === 'fertigation' || mqttLower === 'control12')) {
      ids.push('fertigation', 'control12');
    }
    if (type === 'rp4iot' && (mqttLower === 'rp4iot' || mqttLower === 'rp4_controller')) {
      ids.push('rp4iot', 'rp4_controller');
    }
    if (type === 'awasthi_farm' && (mqttLower === 'awasthi_farm' || mqttLower === 'awasthi')) {
      ids.push('awasthi_farm', 'awasthi');
    }
    if ((type === 'reetika_farm' || type === 'ritika_farm') && ['reetika_farm', 'ritika_farm', 'reetika', 'ritika'].includes(mqttLower)) {
      ids.push('reetika_farm', 'ritika_farm');
    }
    if ((type === 'banaras_setup' || type === 'banaras') && (mqttLower === 'banaras_setup' || mqttLower === 'banaras')) {
      ids.push('banaras_setup', 'banaras');
    }
  }

  return Array.from(
    new Set(ids.filter(Boolean).map((id) => String(id).trim()))
  );
};

/**
 * Check if an incoming packet belongs strictly to the active device.
 */
export const packetMatchesDevice = (packet, deviceId, candidateIdentifiers) => {
  if (!packet || !deviceId) return false;

  const payload = packet.data || (packet.telemetry || packet.sensors ? packet : null);
  if (!payload || typeof payload !== 'object') return false;

  const nestedData =
    payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? payload.data
      : null;
  const rawPayload =
    nestedData && !payload.sensor_data && !payload.sensors && !payload.relays && !payload.rooms
      ? nestedData
      : nestedData
        ? { ...payload, ...nestedData }
        : payload;

  const packetMqttId = String(packet.mqttId || '').toLowerCase();
  const packetDevId = String(packet.deviceId || '').toLowerCase();
  const topic = String(packet.topic || '').toLowerCase();
  const topicParts = topic.split('/').filter(Boolean);
  const topicMqttSeg = topicParts[0] === 'inhydro' && topicParts[1] ? topicParts[1] : '';
  const pMqtt = String(
    rawPayload?.device || rawPayload?.device_id || rawPayload?.devId || packetMqttId || ''
  ).toLowerCase();

  if (packetDevId && packetDevId === String(deviceId).toLowerCase()) {
    return true;
  }

  return candidateIdentifiers.some((cid) => {
    const cLow = String(cid).toLowerCase();
    return (
      packetMqttId === cLow ||
      packetDevId === cLow ||
      (pMqtt && pMqtt === cLow) ||
      (topicMqttSeg && topicMqttSeg === cLow)
    );
  });
};

/**
 * Unwrap nested packet payload safely.
 */
export const extractRawPayload = (packet) => {
  if (!packet) return null;
  const payload = packet.data || (packet.telemetry || packet.sensors ? packet : null);
  if (!payload) return null;
  const nestedData =
    payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? payload.data
      : null;
  const rawPayload =
    nestedData && !payload.sensor_data && !payload.sensors && !payload.relays && !payload.rooms
      ? nestedData
      : nestedData
        ? { ...payload, ...nestedData }
        : payload;
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) return null;
  return { payload, rawPayload };
};

export const isOutboundCommandTopic = (topic) => {
  const t = String(topic || '').toLowerCase();
  return (
    t.endsWith('/request_sync') ||
    t.endsWith('/setpoints/request_sync') ||
    t.endsWith('/setpoints/update') ||
    t.endsWith('/setpoints/set') ||
    t.endsWith('/config/update') ||
    t.endsWith('/command') ||
    t.endsWith('/command/status')
  );
};

/**
 * Mutually exclusive device category classifier.
 * Guarantees each device routes to exactly ONE dedicated LiveMonitoring component.
 */
export const getDeviceMonitorCategory = (deviceMeta) => {
  if (!deviceMeta) return 'standard';

  const type = String(deviceMeta.deviceType || '').toLowerCase();
  const name = String(deviceMeta.name || '').toLowerCase();
  const mqttId = String(deviceMeta.mqttId || '').toLowerCase();
  const id = String(deviceMeta._id || deviceMeta.id || '').toLowerCase();

  if (type === 'office_control') return 'office_control';
  if (type === 'controlling') return 'controlling';
  if (type === 'itc_polyhouse') return 'itc_polyhouse';

  if (
    type === 'banaras_setup' ||
    type === 'banaras' ||
    name.includes('banaras') ||
    mqttId.includes('banaras')
  ) {
    return 'banaras';
  }

  if (type === 'fertigation') return 'fertigation';

  if (type === 'almora' || type === 'almora2' || type === 'almora2_full') return 'almora';

  if (type === 'awasthi_farm' || name.includes('awasthi') || mqttId.includes('awasthi')) {
    return 'awasthi_farm';
  }

  if (
    type === 'reetika_farm' ||
    type === 'ritika_farm' ||
    name.includes('reetika') ||
    name.includes('ritika') ||
    mqttId.includes('reetika') ||
    mqttId.includes('ritika')
  ) {
    return 'reetika_farm';
  }

  const isExplicitRajaOrRp4 =
    type === 'rp4iot' ||
    type === 'rajapawria' ||
    name.includes('raja') ||
    mqttId === 'raja' ||
    mqttId.includes('raja') ||
    id === '6aa1294d6ee8e27613ac33e9';

  if (isExplicitRajaOrRp4) return 'rp4iot';

  if (type === 'monit' || type === 'monnet' || type === 'dosing') return 'monit';

  if (
    mqttId !== 'sensor1' &&
    !mqttId.startsWith('almora') &&
    (type === 'multi_sensor' ||
      type === 'cold_storage' ||
      type === 'cold_room' ||
      type === 'coldroom' ||
      name.includes('cold') ||
      name.includes('storage') ||
      name.includes('room'))
  ) {
    return 'cold_storage';
  }

  return 'standard';
};

export const readLiveCache = (deviceId) => {
  if (typeof window === 'undefined' || !deviceId) return null;
  try {
    const raw = sessionStorage.getItem(`live_cache_${deviceId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const writeLiveCache = (deviceId, snapshot) => {
  if (typeof window === 'undefined' || !deviceId || !snapshot) return;
  try {
    sessionStorage.setItem(`live_cache_${deviceId}`, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors
  }
};

/**
 * Compute updated liveDevice summary from REST analytics response without
 * clobbering a fresher live stream timestamp.
 */
export const resolveLiveDeviceFromAnalytics = (deviceMeta, latestFeed, prevLiveDevice) => {
  const deviceId = deviceMeta?._id || deviceMeta?.id || '';
  if (!latestFeed) {
    const metaTs = deviceMeta?.latestPacketTime || deviceMeta?.lastUpdated;
    const metaDate = parsePacketTime(metaTs);
    const metaDiff = metaDate ? Date.now() - metaDate.getTime() : Infinity;
    const metaFresh = Boolean(
      metaDate && metaDiff >= -FUTURE_SKEW_TOLERANCE_MS && metaDiff < FRESHNESS_THRESHOLD_MS
    );

    if (prevLiveDevice && prevLiveDevice.status === 'online' && prevLiveDevice.lastUpdated) {
      const prevDate = parsePacketTime(prevLiveDevice.lastUpdated);
      const prevDiff = prevDate ? Date.now() - prevDate.getTime() : Infinity;
      if (prevDiff < FRESHNESS_THRESHOLD_MS && prevDiff > -FUTURE_SKEW_TOLERANCE_MS) {
        return prevLiveDevice;
      }
    }

    return {
      id: deviceId,
      name: deviceMeta?.name || 'Live Sensor Data',
      location: deviceMeta?.location || 'Private Broker Feed',
      status: metaFresh ? 'online' : 'offline',
      lastUpdated: deviceMeta?.lastUpdated || null,
    };
  }

  const feedTimestamp = latestFeed.created_at || latestFeed.timestamp || null;
  const lastUpdatedDate = parsePacketTime(feedTimestamp);
  const diffMs = lastUpdatedDate ? Date.now() - lastUpdatedDate.getTime() : Infinity;
  const isOnline = Boolean(
    lastUpdatedDate && diffMs < FRESHNESS_THRESHOLD_MS && diffMs > -FUTURE_SKEW_TOLERANCE_MS
  );

  const nextDevice = {
    id: deviceId,
    name: deviceMeta?.name || 'Live Sensor Data',
    location: deviceMeta?.location || 'Private Broker Feed',
    status: isOnline ? 'online' : 'offline',
    lastUpdated: lastUpdatedDate && lastUpdatedDate.getTime() > 0 ? lastUpdatedDate.toISOString() : null,
  };

  if (prevLiveDevice && prevLiveDevice.status === 'online' && prevLiveDevice.lastUpdated) {
    const prevTs = parsePacketTime(prevLiveDevice.lastUpdated)?.getTime() || 0;
    const nextTs = nextDevice.lastUpdated ? new Date(nextDevice.lastUpdated).getTime() : 0;
    const prevDiff = Date.now() - prevTs;
    if (prevDiff < FRESHNESS_THRESHOLD_MS && prevDiff > -FUTURE_SKEW_TOLERANCE_MS && prevTs >= nextTs) {
      return prevLiveDevice;
    }
  }

  return nextDevice;
};
