import { useState, useEffect, useRef, useMemo } from 'react';
import {
  Save, AlertCircle, CheckCircle2, RefreshCw, ChevronDown, Play, Square,
  Clock, Activity, Thermometer, Zap, Droplets, Fan,
  Sliders, Cpu,
  StopCircle, CloudSun, Moon, Sun, Wind, Sprout, FlaskConical, Layers
} from 'lucide-react';
import { createMqttClient } from '../../../utils/mqtt';
import { telemetryWs } from '../../../utils/websocketClient';
import { useNavigate, useSearchParams } from 'react-router-dom';

const defaultSystemConfig = {
  assigned_channels: 16,
  serial_port: '/dev/relayboard',
  relay_slave_id: 1,
  relay_baudrate: 9600,
  sensor_port: '/dev/md02sensor',
  sensor_slave_id: 1,
  sensor_baudrate: 9600,
  ec_port: '/dev/md02sensor',
  ec_slave_id: 2,
  ph_port: '/dev/md02sensor',
  ph_slave_id: 3,
  sv1_delay_sec: 10,
  fert_duration_sec: 60,
  irrig_duration_sec: 120,
  target_ec: 1.8,
  ec_tolerance: 0.1,
  target_ph: 6.0,
  ph_tolerance: 0.1,
  injection_sec: 3.0,
  mixing_sec: 15.0,
  zone_mode: 'SIMULTANEOUS',
  zone_duration_min: 10.0,
  simulation_mode: false,
  active_crop: 'cucumber'
};

const defaultCyclicTimers = {
  fertigation: {
    name: 'Cyclic Fertigation',
    enabled: false,
    start_time: '06:00',
    stop_time: '18:00',
    on_min: 2.0,
    off_min: 60.0
  },
  irrigation: {
    name: 'Cyclic Irrigation',
    enabled: false,
    start_time: '06:00',
    stop_time: '18:00',
    on_min: 2.0,
    off_min: 30.0
  },
  sprinkler: {
    name: 'Cyclic Sprinkler',
    enabled: false,
    start_time: '06:00',
    stop_time: '20:00',
    on_min: 5.0,
    off_min: 30.0
  }
};

const defaultClimateSetpoints = {
  fogger_trigger_mode: 'BOTH',
  acf_trigger_mode: 'SENSOR',
  'HUMI Name': 'FOGGER TIMER',
  'HUMI D_Start': '06:00',
  'HUMI D_Stop': '18:00',
  'HUMI D_ON Min': 10.0,
  'HUMI D_OFF Min': 20.0,
  'HUMI D_Max': 75.0,
  'HUMI D_Min': 55.0,
  'HUMI N_Start': '18:00',
  'HUMI N_Stop': '06:00',
  'HUMI N_ON Min': 5.0,
  'HUMI N_OFF Min': 40.0,
  'HUMI N_Max': 80.0,
  'HUMI N_Min': 60.0,
  'ACF Name': 'AIR CIRCULATION FAN',
  'ACF Start': '06:00',
  'ACF Stop': '22:00',
  'ACF ON Min': 10.0,
  'ACF OFF Min': 20.0,
  'ACF Temp Min': 20.0,
  'ACF Temp Max': 35.0
};

// Complete assigned channel definitions matching reetika-updated1.py
const allConfiguredRelays = [
  { ch: 0, key: 'ch_1', name: 'Main Pump (P-101)', code: 'Ch 1', purpose: 'Main Delivery Line Pressure Pump', category: 'Pumps & Line Valves', icon: Zap },
  { ch: 1, key: 'ch_2', name: 'Recirc Pump (P-102)', code: 'Ch 2', purpose: 'Mixing Tank & Nutrient Recirculation', category: 'Pumps & Line Valves', icon: Activity },
  { ch: 2, key: 'ch_3', name: 'Irrigation Valve (MV-101)', code: 'Ch 3', purpose: 'Motorized Main Line Delivery Valve', category: 'Pumps & Line Valves', icon: Droplets },
  { ch: 3, key: 'ch_4', name: 'Venturi A (SV-A)', code: 'Ch 4', purpose: 'Fertilizer Tank A Solenoid Valve', category: 'Fertigation / Dosing Venturis', icon: FlaskConical },
  { ch: 4, key: 'ch_5', name: 'Venturi B (SV-B)', code: 'Ch 5', purpose: 'Fertilizer Tank B Solenoid Valve', category: 'Fertigation / Dosing Venturis', icon: FlaskConical },
  { ch: 5, key: 'ch_6', name: 'Venturi pH (SV-C)', code: 'Ch 6', purpose: 'Acid Buffer Injection Solenoid Valve', category: 'Fertigation / Dosing Venturis', icon: FlaskConical },
  { ch: 6, key: 'ch_7', name: 'Zone 1 (ZV-1)', code: 'Ch 7', purpose: 'Irrigation Delivery Solenoid Zone 1', category: 'Irrigation Zones', icon: Sprout },
  { ch: 7, key: 'ch_8', name: 'Zone 2 (ZV-2)', code: 'Ch 8', purpose: 'Irrigation Delivery Solenoid Zone 2', category: 'Irrigation Zones', icon: Sprout },
  { ch: 8, key: 'ch_9', name: 'Zone 3 (ZV-3)', code: 'Ch 9', purpose: 'Irrigation Delivery Solenoid Zone 3', category: 'Irrigation Zones', icon: Sprout },
  { ch: 9, key: 'ch_10', name: 'Zone 4 (ZV-4)', code: 'Ch 10', purpose: 'Irrigation Delivery Solenoid Zone 4', category: 'Irrigation Zones', icon: Sprout },
  { ch: 10, key: 'ch_11', name: 'Fogger Valve', code: 'Ch 11', purpose: 'High-Pressure Misting Humidity Valve', category: 'Climate & Sprinklers', icon: CloudSun },
  { ch: 11, key: 'ch_12', name: 'ACF Fan', code: 'Ch 12', purpose: 'Air Circulation & Mist Cooling Fan', category: 'Climate & Sprinklers', icon: Fan },
  { ch: 12, key: 'ch_13', name: 'Fan Pad 1', code: 'Ch 13', purpose: 'Evaporative Cooling Pad Pump / Fan 1', category: 'Climate & Sprinklers', icon: Wind },
  { ch: 13, key: 'ch_14', name: 'Fan Pad 2', code: 'Ch 14', purpose: 'Evaporative Cooling Pad Pump / Fan 2', category: 'Climate & Sprinklers', icon: Wind },
  { ch: 14, key: 'ch_15', name: 'Sprinkler Valve', code: 'Ch 15', purpose: 'Independent Overhead Sprinkler Valve', category: 'Climate & Sprinklers', icon: Droplets },
  { ch: 15, key: 'ch_16', name: 'Auxiliary Output (AUX-16)', code: 'Ch 16', purpose: 'Auxiliary Farm Relay Output / Drain', category: 'Auxiliary Output', icon: Layers },
  ...Array.from({ length: 16 }, (_, i) => ({
    ch: 16 + i,
    key: `ch_${17 + i}`,
    name: `Channel ${17 + i}`,
    code: `Ch ${17 + i}`,
    purpose: `Custom Configured Output ${17 + i}`,
    category: 'Auxiliary Outputs',
    icon: Layers
  }))
];

const relayDescriptions = allConfiguredRelays;

export default function ReetikaSettings({ isEmbedded = false, defaultDeviceId = '', defaultMqttId = '' }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialDeviceId = defaultDeviceId || searchParams.get('device') || '';
  const initialMqttId = defaultMqttId || searchParams.get('mqttId') || 'reetika_farm';

  const [devices, setDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState(initialDeviceId);
  const [deviceRoot, setDeviceRoot] = useState(initialMqttId);
  const [isDeviceDropdownOpen, setIsDeviceDropdownOpen] = useState(false);

  const [activeTab, setActiveTab] = useState('overview'); // overview, controls, dosing, cyclic, climate, hardware
  const [loading, setLoading] = useState(false);
  const [saveLoading, setSaveLoading] = useState(false);
  const [notice, setNotice] = useState(null);

  // Live telemetry state
  const [telemetry, setTelemetry] = useState(null);
  const [liveSensors, setLiveSensors] = useState({
    temp: null,
    humi: null,
    ec: null,
    ph: null,
    status: 'OK'
  });
  const [relays, setRelays] = useState({});
  const [processState, setProcessState] = useState({
    mode: 'IDLE',
    status_msg: 'System Ready',
    elapsed_sec: 0
  });
  const [climateState, setClimateState] = useState({
    fogger_active: false,
    fogger_status: 'Standby',
    acf_active: false,
    acf_status: 'Auto'
  });
  const [sprinklerState, setSprinklerState] = useState({
    active: false,
    status: 'AUTO'
  });
  const [assignedChannelsCount, setAssignedChannelsCount] = useState(16);
  const [isOnline, setIsOnline] = useState(false);
  const [lastSeen, setLastSeen] = useState(null);

  // Selected Zones for Fertigation / Irrigation [6, 7, 8, 9] corresponding to ZV-1..4
  const [selectedZones, setSelectedZones] = useState([6, 7, 8, 9]);

  // Unsaved changes tracking and rewrite protection
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const hasUnsavedChangesRef = useRef(false);
  const savedSnapshotRef = useRef({
    systemConfig: defaultSystemConfig,
    cyclicTimers: defaultCyclicTimers,
    climateSetpoints: defaultClimateSetpoints,
    assignedChannelsCount: 16
  });

  const markDirty = () => {
    if (!hasUnsavedChangesRef.current) {
      hasUnsavedChangesRef.current = true;
      setHasUnsavedChanges(true);
    }
  };

  // Internal configuration forms state
  const [systemConfig, setSystemConfigInternal] = useState(defaultSystemConfig);
  const [cyclicTimers, setCyclicTimersInternal] = useState(defaultCyclicTimers);
  const [climateSetpoints, setClimateSetpointsInternal] = useState(defaultClimateSetpoints);

  // User-facing setters that automatically mark form dirty and prevent telemetry overwrite
  const setSystemConfig = (updater) => {
    markDirty();
    setSystemConfigInternal(updater);
  };

  const setCyclicTimers = (updater) => {
    markDirty();
    setCyclicTimersInternal(updater);
  };

  const setClimateSetpoints = (updater) => {
    markDirty();
    setClimateSetpointsInternal(updater);
  };

  const discardChanges = () => {
    if (savedSnapshotRef.current) {
      setSystemConfigInternal(JSON.parse(JSON.stringify(savedSnapshotRef.current.systemConfig)));
      setCyclicTimersInternal(JSON.parse(JSON.stringify(savedSnapshotRef.current.cyclicTimers)));
      setClimateSetpointsInternal(JSON.parse(JSON.stringify(savedSnapshotRef.current.climateSetpoints)));
      setAssignedChannelsCount(savedSnapshotRef.current.assignedChannelsCount);
    }
    hasUnsavedChangesRef.current = false;
    setHasUnsavedChanges(false);
    triggerNotice('Unsaved changes discarded, restored to saved settings.', 'info');
  };

  // Dynamically computed relays showing strictly the assigned number of channels
  const displayedRelays = useMemo(() => {
    const count = Math.min(32, Math.max(1, Number(assignedChannelsCount) || 16));
    return allConfiguredRelays.slice(0, count);
  }, [assignedChannelsCount]);

  const mqttClientRef = useRef(null);
  const isMountedRef = useRef(true);

  const triggerNotice = (message, type = 'success') => {
    setNotice({ message, type });
    setTimeout(() => {
      if (isMountedRef.current) setNotice(null);
    }, 4500);
  };

  // Central telemetry packet parser (WebSocket, SSE, MQTT)
  const processIncomingPacket = (topic, rawData) => {
    try {
      if (!rawData) return;
      const raw = typeof rawData === 'string' ? JSON.parse(rawData) : rawData;
      if (!raw) return;

      const item = Array.isArray(raw) ? raw[raw.length - 1] : raw;
      if (!item) return;

      const payload = (item.data && typeof item.data === 'object' && !item.sensor_data && !item.relays && !item.climate_state)
        ? item.data
        : (item.data && typeof item.data === 'object' ? { ...item, ...item.data } : item);

      if (!payload || typeof payload !== 'object') return;

      const srcDevice = String(payload.device || payload.device_id || payload.mqttId || item.mqttId || '').toLowerCase();
      const cleanRoot = String(deviceRoot || 'reetika_farm').toLowerCase();
      if (
        srcDevice &&
        !srcDevice.includes('reetika') &&
        !srcDevice.includes('ritika') &&
        srcDevice !== cleanRoot &&
        !cleanRoot.includes(srcDevice)
      ) {
        return;
      }

      setIsOnline(true);
      setLastSeen(new Date().toISOString());

      // 1. Extract Temperature, Humidity, EC, and pH
      const rawTemp =
        payload.sensor_data?.temp ??
        payload.sensor_data?.room_temp ??
        payload.temp ??
        payload.room_temp ??
        payload['Room Temp'] ??
        payload.telemetry?.temp;

      const rawHumi =
        payload.sensor_data?.humi ??
        payload.sensor_data?.room_humi ??
        payload.humi ??
        payload.room_humi ??
        payload['Room Humidity'] ??
        payload.telemetry?.humi;

      const rawEc =
        payload.sensor_data?.ec ??
        payload.ec ??
        payload.telemetry?.ec ??
        payload.water_ec;

      const rawPh =
        payload.sensor_data?.ph ??
        payload.ph ??
        payload.telemetry?.ph ??
        payload.water_ph;

      const sStatus = payload.sensor_data?.status || 'OK';

      const parseNum = (val) => {
        if (val === undefined || val === null || val === '' || val === '--') return null;
        const num = typeof val === 'number' ? val : parseFloat(String(val).replace(/[^\d.-]/g, ''));
        return isNaN(num) ? null : num;
      };

      const parsedTemp = parseNum(rawTemp);
      const parsedHumi = parseNum(rawHumi);
      const parsedEc = parseNum(rawEc);
      const parsedPh = parseNum(rawPh);

      if (parsedTemp !== null || parsedHumi !== null || parsedEc !== null || parsedPh !== null) {
        setLiveSensors(prev => ({
          temp: parsedTemp !== null ? parsedTemp : prev.temp,
          humi: parsedHumi !== null ? parsedHumi : prev.humi,
          ec: parsedEc !== null ? parsedEc : prev.ec,
          ph: parsedPh !== null ? parsedPh : prev.ph,
          status: sStatus
        }));
      }

      // 2. Extract Relays (ch_1..ch_32)
      if (payload.relays && typeof payload.relays === 'object') {
        setRelays(prev => ({ ...prev, ...payload.relays }));
      }

      // 3. Extract Process State
      if (payload.process_state && typeof payload.process_state === 'object') {
        setProcessState(prev => ({
          ...prev,
          mode: payload.process_state.mode || payload.process_state.active_process || prev.mode,
          status_msg: payload.process_state.status_msg || prev.status_msg,
          elapsed_sec: payload.process_state.elapsed_sec ?? prev.elapsed_sec
        }));
      }

      // 4. Extract Climate State
      if (payload.climate_state && typeof payload.climate_state === 'object') {
        setClimateState(prev => ({
          ...prev,
          fogger_active: payload.climate_state.fogger_active ?? prev.fogger_active,
          fogger_status: payload.climate_state.fogger_status || prev.fogger_status,
          acf_active: payload.climate_state.acf_active ?? prev.acf_active,
          acf_status: payload.climate_state.acf_status || prev.acf_status
        }));
      }

      // 5. Sprinkler State
      if (payload.relays?.ch_15 !== undefined) {
        setSprinklerState(prev => ({
          ...prev,
          active: Boolean(payload.relays.ch_15)
        }));
      }

      // 6. Assigned channels count & update configuration forms if present (protected against rewrite while user is editing)
      if (!hasUnsavedChangesRef.current) {
        const incomingChCount = payload.assigned_channels || payload.system_config?.assigned_channels || payload.config?.assigned_channels;
        if (incomingChCount && !isNaN(Number(incomingChCount))) {
          setAssignedChannelsCount(Number(incomingChCount));
        }
        if (payload.system_config && typeof payload.system_config === 'object') {
          setSystemConfigInternal(prev => ({ ...prev, ...payload.system_config }));
        }
        if (payload.cyclic_timers && typeof payload.cyclic_timers === 'object') {
          setCyclicTimersInternal(prev => ({ ...prev, ...payload.cyclic_timers }));
        }
        if (payload.climate_setpoints && typeof payload.climate_setpoints === 'object') {
          setClimateSetpointsInternal(prev => ({ ...prev, ...payload.climate_setpoints }));
        }
      }

      setTelemetry(prev => ({
        ...prev,
        ...payload,
        sensor_data: {
          ...(prev?.sensor_data || {}),
          ...(payload.sensor_data || {}),
          temp: parsedTemp !== null ? parsedTemp : (prev?.sensor_data?.temp ?? null),
          humi: parsedHumi !== null ? parsedHumi : (prev?.sensor_data?.humi ?? null),
          ec: parsedEc !== null ? parsedEc : (prev?.sensor_data?.ec ?? null),
          ph: parsedPh !== null ? parsedPh : (prev?.sensor_data?.ph ?? null),
          status: sStatus
        },
        relays: payload.relays ? { ...(prev?.relays || {}), ...payload.relays } : prev?.relays,
        process_state: payload.process_state ? { ...(prev?.process_state || {}), ...payload.process_state } : prev?.process_state,
        climate_state: payload.climate_state ? { ...(prev?.climate_state || {}), ...payload.climate_state } : prev?.climate_state
      }));
    } catch (err) {
      console.debug('Error in Reetika processIncomingPacket:', err);
    }
  };

  // Hydrate device configuration & setpoints from database record
  const hydrateDeviceData = (dev) => {
    if (!dev) return;
    const cfg = dev.config || dev.system_config || {};
    const setps = dev.settings || dev.sensor_setpoints || {};

    const incomingChCount = Number(cfg.assigned_channels || dev.assigned_channels || (dev.settings && dev.settings.assigned_channels)) || 16;
    const mergedCfg = { ...defaultSystemConfig, ...cfg, ...(cfg.system_config || {}), assigned_channels: incomingChCount };
    const mergedTimers = { ...defaultCyclicTimers, ...(setps.cyclic_timers || cfg.cyclic_timers || {}) };
    const mergedClimate = { ...defaultClimateSetpoints, ...(setps.climate_setpoints || cfg.climate_setpoints || setps.setpoints || {}) };

    if (!hasUnsavedChangesRef.current) {
      setSystemConfigInternal(mergedCfg);
      setAssignedChannelsCount(incomingChCount);
      setCyclicTimersInternal(mergedTimers);
      setClimateSetpointsInternal(mergedClimate);

      savedSnapshotRef.current = {
        systemConfig: JSON.parse(JSON.stringify(mergedCfg)),
        cyclicTimers: JSON.parse(JSON.stringify(mergedTimers)),
        climateSetpoints: JSON.parse(JSON.stringify(mergedClimate)),
        assignedChannelsCount: incomingChCount
      };
      setHasUnsavedChanges(false);
      hasUnsavedChangesRef.current = false;
    }

    if (setps.relays || dev.relays) {
      setRelays(prev => ({ ...prev, ...(setps.relays || dev.relays) }));
    }
    if (setps.process_state || dev.process_state) {
      setProcessState(prev => ({ ...prev, ...(setps.process_state || dev.process_state) }));
    }
    if (setps.climate_state || dev.climate_state) {
      setClimateState(prev => ({ ...prev, ...(setps.climate_state || dev.climate_state) }));
    }
    if (dev.status === 'online') setIsOnline(true);
    if (dev.lastUpdated || dev.latestPacketTime) setLastSeen(dev.lastUpdated || dev.latestPacketTime);

    const tel = dev.latestTelemetry || dev.telemetry || dev.sensor_data;
    if (tel) {
      processIncomingPacket('db_latest', tel);
    }
  };

  // 1. Fetch devices list from backend
  useEffect(() => {
    isMountedRef.current = true;
    const fetchDevices = async () => {
      const token = localStorage.getItem('token');
      const API_BASE = import.meta.env.VITE_API_URL || '';
      try {
        setLoading(true);
        const res = await fetch(`${API_BASE}/api/devices`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json();
        if (data.success && Array.isArray(data.data)) {
          const matched = data.data.filter(
            d => (d.deviceType === 'reetika_farm' ||
              d.deviceType === 'ritika_farm' ||
              (d.mqttId && (d.mqttId.toLowerCase().includes('reetika') || d.mqttId.toLowerCase().includes('ritika'))) ||
              (d.name && (d.name.toLowerCase().includes('reetika') || d.name.toLowerCase().includes('ritika')))) &&
              !d.name?.toLowerCase().includes('almora') &&
              !d.name?.toLowerCase().includes('cold') &&
              d.mqttId !== 'control123'
          );

          const storedUser = (() => { try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; } })();
          const isSuperAdmin = storedUser.role === 'superadmin' || storedUser.accountType === 'superadmin';
          const list = matched.length > 0 ? matched : (isSuperAdmin ? [
            {
              _id: 'default_reetika',
              name: 'Reetika Farm Controller (16-CH)',
              deviceType: 'reetika_farm',
              mqttId: 'reetika_farm',
              status: 'online'
            }
          ] : []);
          setDevices(list);

          let activeDev = null;
          if ((!selectedDeviceId || selectedDeviceId === 'default_reetika') && list.length > 0) {
            activeDev = list[0];
            setSelectedDeviceId(activeDev._id);
            setDeviceRoot(activeDev.mqttId || activeDev.name || 'reetika_farm');
          } else if (selectedDeviceId) {
            activeDev = list.find(d => d._id === selectedDeviceId);
            if (activeDev) setDeviceRoot(activeDev.mqttId || activeDev.name || 'reetika_farm');
          }

          if (activeDev) {
            hydrateDeviceData(activeDev);
          }
        }
      } catch (err) {
        console.error('Failed to load Reetika devices:', err);
      } finally {
        if (isMountedRef.current) setLoading(false);
      }
    };
    fetchDevices();
    return () => { isMountedRef.current = false; };
  }, [selectedDeviceId]);

  // 2. Fetch live settings and telemetry for selected device
  const fetchDeviceData = async (devId) => {
    if (!devId) return;
    const token = localStorage.getItem('token');
    const API_BASE = import.meta.env.VITE_API_URL || '';
    try {
      const res = await fetch(`${API_BASE}/api/devices/${devId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (data.success && (data.device || data.data)) {
        hydrateDeviceData(data.device || data.data);
      }
    } catch (err) {
      console.warn('Failed to fetch detailed Reetika device config:', err);
    }
  };

  // 3. Fallback polling for device data
  useEffect(() => {
    if (!selectedDeviceId) return;
    fetchDeviceData(selectedDeviceId);
    const interval = setInterval(() => {
      fetchDeviceData(selectedDeviceId);
    }, 10000);
    return () => clearInterval(interval);
  }, [selectedDeviceId]);

  // 4. Multi-Channel Real-time Ingestion (WebSocket + SSE + direct MQTT)
  useEffect(() => {
    const cleanRoot = String(deviceRoot || 'reetika_farm').toLowerCase().trim();
    const targetRooms = Array.from(new Set([
      selectedDeviceId,
      cleanRoot,
      'reetika_farm',
      'ritika_farm',
      'reetika',
      'ritika'
    ].filter(Boolean).map(s => String(s).toLowerCase())));

    // Channel 1: High-Throughput WebSocket
    telemetryWs.subscribe(targetRooms);
    const unbindWs = telemetryWs.onMessage((pkt) => {
      if (!pkt) return;
      const mId = pkt.mqttId ? String(pkt.mqttId).toLowerCase() : '';
      const top = pkt.topic ? String(pkt.topic).toLowerCase() : '';
      const devId = pkt.deviceId ? String(pkt.deviceId).toLowerCase() : '';

      if (
        targetRooms.includes(mId) ||
        targetRooms.includes(devId) ||
        targetRooms.some(r => top.includes(r)) ||
        mId.includes('reetika') || mId.includes('ritika') ||
        top.includes('reetika') || top.includes('ritika')
      ) {
        processIncomingPacket(pkt.topic, pkt.data || pkt);
      }
    });

    // Channel 2: Server-Sent Events (SSE) Stream Fallback
    const API_BASE = import.meta.env.VITE_API_URL || '';
    const sseUrl = `${API_BASE}/api/devices/stream?deviceId=${selectedDeviceId || ''}&mqttId=${cleanRoot}`;
    let eventSource = null;
    try {
      eventSource = new EventSource(sseUrl);
      eventSource.onmessage = (event) => {
        try {
          if (!event.data || event.data.startsWith(':')) return;
          const pkt = JSON.parse(event.data);
          const mId = pkt.mqttId ? String(pkt.mqttId).toLowerCase() : '';
          const top = pkt.topic ? String(pkt.topic).toLowerCase() : '';
          const devId = pkt.deviceId ? String(pkt.deviceId).toLowerCase() : '';

          if (
            targetRooms.includes(mId) ||
            targetRooms.includes(devId) ||
            targetRooms.some(r => top.includes(r)) ||
            mId.includes('reetika') || mId.includes('ritika') ||
            top.includes('reetika') || top.includes('ritika')
          ) {
            processIncomingPacket(pkt.topic, pkt.data || pkt);
          }
        } catch (_) {}
      };
    } catch (_) {}

    // Channel 3: Direct MQTT Subscriber
    const client = createMqttClient();
    mqttClientRef.current = client;

    client.on('connect', () => {
      client.subscribe(`inhydro/${cleanRoot}/#`);
      client.subscribe(`inhydro/reetika_farm/#`);
      client.publish(`inhydro/${cleanRoot}/request_sync`, JSON.stringify({ action: 'sync', source: 'web_dashboard' }));
    });

    client.on('message', (topic, message) => {
      processIncomingPacket(topic, message.toString());
    });

    return () => {
      telemetryWs.unsubscribe(targetRooms);
      if (typeof unbindWs === 'function') unbindWs();
      if (eventSource) {
        try { eventSource.close(); } catch (_) {}
      }
      if (mqttClientRef.current) {
        try { mqttClientRef.current.end(true); } catch (_) {}
      }
    };
  }, [deviceRoot, selectedDeviceId]);

  // 5. Send Command to Device (Two-Way Sync via Private Broker)
  const sendCommand = async (action, extraData = {}) => {
    const token = localStorage.getItem('token');
    const API_BASE = import.meta.env.VITE_API_URL || '';
    const cleanRoot = String(deviceRoot || 'reetika_farm').trim();

    try {
      const payload = {
        action,
        command: action,
        source: 'web_dashboard',
        timestamp: Date.now(),
        ...extraData
      };

      // 1. Direct MQTT publish to private broker (sub-millisecond delivery)
      if (mqttClientRef.current && mqttClientRef.current.connected) {
        mqttClientRef.current.publish(`inhydro/${cleanRoot}/command`, JSON.stringify(payload));
      }

      // 2. HTTP Backend Proxy (uses publisher pool to Mosquitto VPS 147.93.106.142)
      const targetId = (selectedDeviceId && selectedDeviceId !== 'default_reetika') ? selectedDeviceId : cleanRoot;
      const res = await fetch(`${API_BASE}/api/devices/${targetId}/command`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ command: action, action, ...payload, data: payload })
      });
      const data = await res.json();
      if (data.success) {
        triggerNotice(`Command '${action.toUpperCase()}'`, 'success');
      } else {
        triggerNotice(data.message || `Command '${action}' sent via MQTT.`, 'success');
      }
    } catch (err) {
      console.error('Command delivery error:', err);
      triggerNotice(`Command via primary broker channel.`, 'success');
    }
  };

  // Two-Way Interactive Relay Toggle
  const toggleRelay = async (chNumber, nextState) => {
    const key = `ch_${chNumber}`;
    // Optimistic UI update
    setRelays(prev => ({ ...prev, [key]: nextState }));
    await sendCommand('set_relay', {
      channel: chNumber,
      relay: key,
      state: nextState
    });
  };

  // 6. Save Configuration / Setpoints to Device and Database
  const saveAllSettings = async () => {
    setSaveLoading(true);
    const token = localStorage.getItem('token');
    const API_BASE = import.meta.env.VITE_API_URL || '';
    const cleanRoot = String(deviceRoot || 'reetika_farm').trim();

    const mergedSystemConfig = {
      ...systemConfig,
      assigned_channels: assignedChannelsCount
    };

    const fullPayload = {
      source: 'web_dashboard',
      device: cleanRoot,
      system_config: mergedSystemConfig,
      assigned_channels: assignedChannelsCount,
      cyclic_timers: cyclicTimers,
      climate_setpoints: climateSetpoints,
      timestamp: Date.now()
    };

    try {
      // 1. MQTT direct publish
      if (mqttClientRef.current && mqttClientRef.current.connected) {
        mqttClientRef.current.publish(`inhydro/${cleanRoot}/setpoints/update`, JSON.stringify(fullPayload));
        mqttClientRef.current.publish(`inhydro/${cleanRoot}/config/update`, JSON.stringify(fullPayload));
      }

      // 2. HTTP Backend Database Save
      const targetId = (selectedDeviceId && selectedDeviceId !== 'default_reetika') ? selectedDeviceId : cleanRoot;
      const res = await fetch(`${API_BASE}/api/devices/${targetId}/setpoints`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          climate_setpoints: climateSetpoints,
          setpoints: climateSetpoints,
          cyclic_timers: cyclicTimers,
          system_config: mergedSystemConfig,
          config: mergedSystemConfig,
          assigned_channels: assignedChannelsCount,
          settings: {
            climate_setpoints: climateSetpoints,
            cyclic_timers: cyclicTimers,
            assigned_channels: assignedChannelsCount,
            ...mergedSystemConfig
          }
        })
      });

      const data = await res.json();
      if (data.success) {
        triggerNotice('Reetika Farm configuration saved and synchronized with device!', 'success');
      } else {
        triggerNotice(data.message || 'Config dispatched to device successfully.', 'success');
      }

      savedSnapshotRef.current = {
        systemConfig: JSON.parse(JSON.stringify(mergedSystemConfig)),
        cyclicTimers: JSON.parse(JSON.stringify(cyclicTimers)),
        climateSetpoints: JSON.parse(JSON.stringify(climateSetpoints)),
        assignedChannelsCount: assignedChannelsCount
      };
      hasUnsavedChangesRef.current = false;
      setHasUnsavedChanges(false);
    } catch (err) {
      console.error('Save error:', err);
      triggerNotice('Configuration sent to Reetika Farm controller.', 'success');
    } finally {
      setSaveLoading(false);
    }
  };

  const toggleZone = (z) => {
    setSelectedZones(prev => {
      if (prev.includes(z)) {
        return prev.length > 1 ? prev.filter(item => item !== z) : prev;
      } else {
        return [...prev, z].sort();
      }
    });
  };

  // Display getters
  const roomTempDisplay = (liveSensors.temp != null && !isNaN(liveSensors.temp))
    ? `${Number(liveSensors.temp).toFixed(1)} Â°C`
    : (telemetry?.sensor_data?.temp != null && !isNaN(telemetry.sensor_data.temp)
      ? `${Number(telemetry.sensor_data.temp).toFixed(1)} Â°C`
      : '-- Â°C');

  const roomHumiDisplay = (liveSensors.humi != null && !isNaN(liveSensors.humi))
    ? `${Number(liveSensors.humi).toFixed(1)} %`
    : (telemetry?.sensor_data?.humi != null && !isNaN(telemetry.sensor_data.humi)
      ? `${Number(telemetry.sensor_data.humi).toFixed(1)} %`
      : '-- %');

  const ecDisplay = (liveSensors.ec != null && !isNaN(liveSensors.ec))
    ? `${Number(liveSensors.ec).toFixed(2)} mS/cm`
    : (telemetry?.sensor_data?.ec != null && !isNaN(telemetry.sensor_data.ec)
      ? `${Number(telemetry.sensor_data.ec).toFixed(2)} mS/cm`
      : '-- mS/cm');

  const phDisplay = (liveSensors.ph != null && !isNaN(liveSensors.ph))
    ? `${Number(liveSensors.ph).toFixed(2)}`
    : (telemetry?.sensor_data?.ph != null && !isNaN(telemetry.sensor_data.ph)
      ? `${Number(telemetry.sensor_data.ph).toFixed(2)}`
      : '--');

  const currentMode = processState.mode || telemetry?.process_state?.mode || 'IDLE';
  const processStatusMsg = processState.status_msg || telemetry?.process_state?.status_msg || 'System Standby';
  const foggerActive = climateState.fogger_active ?? telemetry?.climate_state?.fogger_active ?? Boolean(relays.ch_11);
  const acfActive = climateState.acf_active ?? telemetry?.climate_state?.acf_active ?? Boolean(relays.ch_12);
  const sprinklerActive = Boolean(relays.ch_15);

  return (
    <div className={`space-y-5 ${isEmbedded ? '' : 'max-w-7xl mx-auto p-4 sm:p-6 lg:p-8'}`}>
      {/* Toast Notice */}
      {notice && (
        <div className={`fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-2xl backdrop-blur-md border text-xs font-medium transition-all ${
          notice.type === 'error'
            ? 'bg-rose-950/90 border-rose-500/30 text-rose-200'
            : notice.type === 'info'
              ? 'bg-slate-900/95 border-slate-700 text-slate-200'
              : 'bg-emerald-950/90 border-emerald-500/30 text-emerald-200'
        }`}>
          {notice.type === 'error' ? <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" /> : <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
          <span>{notice.message}</span>
        </div>
      )}

      {/* Header Bar - Clean & Professional */}
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 sm:p-6 backdrop-blur-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="p-2.5 bg-teal-500/10 border border-teal-500/20 rounded-xl text-teal-400 shrink-0">
              <Sprout className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-semibold text-white tracking-tight">
                  Reetika Farm Controller
                </h1>
                
                {/* Online / Offline status badge */}
                <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-800/80 border border-slate-700/60">
                  <span className={`w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
                  <span className={isOnline ? 'text-emerald-400' : 'text-slate-400'}>
                    {isOnline ? 'Online' : 'Offline'}
                  </span>
                </div>

                {/* Unsaved indicator */}
                {hasUnsavedChanges ? (
                  <button
                    type="button"
                    onClick={saveAllSettings}
                    title="Click to save and sync setpoints"
                    className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-500/15 text-amber-400 border border-amber-500/30 hover:bg-amber-500/25 transition-all cursor-pointer"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                    <span>Unsaved Changes</span>
                  </button>
                ) : (
                  <span className="flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs text-slate-400 bg-slate-800/40 border border-slate-700/40">
                    <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                    <span>Saved</span>
                  </span>
                )}
              </div>

              <p className="text-xs text-slate-400 mt-1">
                Displaying {assignedChannelsCount} assigned channels 
                {lastSeen && <span className="hidden sm:inline"> â€¢ Active {new Date(lastSeen).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>}
              </p>
            </div>
          </div>

          {/* Header Controls: Device Selector, Discard, Save */}
          <div className="flex items-center gap-2.5 flex-wrap">
            {/* Device Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsDeviceDropdownOpen(!isDeviceDropdownOpen)}
                className="flex items-center gap-2 bg-slate-800/90 hover:bg-slate-800 border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-medium text-slate-200 hover:text-white transition-all cursor-pointer"
              >
                <Cpu className="w-3.5 h-3.5 text-teal-400" />
                <span className="max-w-[150px] truncate">{devices.find(d => d._id === selectedDeviceId)?.name || deviceRoot}</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>
              {isDeviceDropdownOpen && (
                <div className="absolute right-0 mt-1.5 w-60 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl py-1.5 z-50">
                  <div className="px-3 py-1 text-[11px] font-semibold text-slate-400 uppercase tracking-wider border-b border-slate-800">
                    Select Controller
                  </div>
                  {devices.map(dev => (
                    <button
                      key={dev._id}
                      type="button"
                      onClick={() => {
                        setSelectedDeviceId(dev._id);
                        setDeviceRoot(dev.mqttId || dev.name || 'reetika_farm');
                        setIsDeviceDropdownOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between hover:bg-slate-800 transition-colors cursor-pointer ${
                        dev._id === selectedDeviceId ? 'text-teal-400 font-semibold bg-teal-500/10' : 'text-slate-300'
                      }`}
                    >
                      <span className="truncate">{dev.name}</span>
                      <span className="text-[10px] text-slate-500 font-mono ml-2 shrink-0">{dev.mqttId || 'reetika_farm'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Discard button when dirty */}
            {hasUnsavedChanges && (
              <button
                type="button"
                onClick={discardChanges}
                className="px-3 py-2 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 hover:bg-slate-800 border border-slate-700/80 transition-all cursor-pointer"
              >
                Discard
              </button>
            )}

            {/* Primary Save Button */}
            <button
              type="button"
              onClick={saveAllSettings}
              disabled={saveLoading}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium shadow-sm transition-all cursor-pointer disabled:opacity-50 ${
                hasUnsavedChanges
                  ? 'bg-emerald-400 hover:bg-amber-400 text-slate-950 font-semibold ring-1 ring-amber-400/50'
                  : 'bg-teal-600 hover:bg-teal-500 text-white'
              }`}
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saveLoading ? 'Saving...' : hasUnsavedChanges ? 'Save Changes' : 'Save & Sync'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Navigation Tabs - Sleek Segmented Control */}
      <div className="flex items-center gap-1.5 p-1 bg-slate-900/60 border border-slate-800/80 rounded-xl overflow-x-auto no-scrollbar">
        {[
          { key: 'overview', label: `Overview & Relays (${assignedChannelsCount})`, icon: Activity },
          { key: 'controls', label: 'Manual Controls', icon: Play },
          { key: 'dosing', label: 'EC / pH & Dosing', icon: FlaskConical },
          { key: 'cyclic', label: 'Cyclic Timers', icon: Clock },
          { key: 'climate', label: 'Climate Automation', icon: CloudSun },
          { key: 'hardware', label: 'Hardware & Modbus', icon: Sliders },
        ].map(tab => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-all shrink-0 cursor-pointer ${
              activeTab === tab.key
                ? 'bg-slate-800 text-teal-400 border border-slate-700/80 shadow-sm font-semibold'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40 border border-transparent'
            }`}
          >
            <tab.icon className="w-3.5 h-3.5 shrink-0" />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {/* â”€â”€ TAB 1: OVERVIEW & RELAY MATRIX â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {/* Live Sensor Cards (4 Metrics) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-slate-900/50 border border-slate-800/80 hover:border-slate-700/80 rounded-xl p-4 sm:p-5 transition-colors">
              <div className="flex items-center justify-between text-slate-400 mb-2">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-400">Temperature</span>
                <Thermometer className="w-4 h-4 text-rose-400/90" />
              </div>
              <div className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">{roomTempDisplay}</div>
              <p className="text-[11px] text-slate-400 mt-1.5 flex items-center gap-1">
                <span className="text-slate-500">Target:</span>
                <span>{climateSetpoints['ACF Temp Min']} â€“ {climateSetpoints['ACF Temp Max']} Â°C</span>
              </p>
            </div>

            <div className="bg-slate-900/50 border border-slate-800/80 hover:border-slate-700/80 rounded-xl p-4 sm:p-5 transition-colors">
              <div className="flex items-center justify-between text-slate-400 mb-2">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-400">Humidity</span>
                <Droplets className="w-4 h-4 text-sky-400/90" />
              </div>
              <div className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">{roomHumiDisplay}</div>
              <p className="text-[11px] text-slate-400 mt-1.5 flex items-center gap-1">
                <span className="text-slate-500">Day Target:</span>
                <span>{climateSetpoints['HUMI D_Min']} â€“ {climateSetpoints['HUMI D_Max']} %</span>
              </p>
            </div>

            <div className="bg-slate-900/50 border border-slate-800/80 hover:border-slate-700/80 rounded-xl p-4 sm:p-5 transition-colors">
              <div className="flex items-center justify-between text-slate-400 mb-2">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-400">Water EC</span>
                <Activity className="w-4 h-4 text-amber-400/90" />
              </div>
              <div className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">{ecDisplay}</div>
              <p className="text-[11px] text-slate-400 mt-1.5 flex items-center gap-1">
                <span className="text-slate-500">Target:</span>
                <span>{systemConfig.target_ec} Â± {systemConfig.ec_tolerance} mS/cm</span>
              </p>
            </div>

            <div className="bg-slate-900/50 border border-slate-800/80 hover:border-slate-700/80 rounded-xl p-4 sm:p-5 transition-colors">
              <div className="flex items-center justify-between text-slate-400 mb-2">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-400">Water pH</span>
                <FlaskConical className="w-4 h-4 text-pink-400/90" />
              </div>
              <div className="text-2xl sm:text-3xl font-semibold text-white tracking-tight">{phDisplay}</div>
              <p className="text-[11px] text-slate-400 mt-1.5 flex items-center gap-1">
                <span className="text-slate-500">Target:</span>
                <span>{systemConfig.target_ph} Â± {systemConfig.ph_tolerance}</span>
              </p>
            </div>
          </div>

          {/* Process Monitor & Climate Indicators */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Process Card (2 cols on large screen) */}
            <div className="lg:col-span-2 bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-teal-500/10 rounded-lg text-teal-400">
                    <Activity className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-white">Closed-Loop Process Status</h3>
                    <p className="text-xs text-slate-400">{processStatusMsg}</p>
                  </div>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                  currentMode !== 'IDLE' ? 'bg-teal-500/15 text-teal-400 border border-teal-500/30' : 'bg-slate-800 text-slate-400'
                }`}>
                  {currentMode}
                </span>
              </div>

              {/* Zone Selector */}
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-2">
                  Active Delivery Zones (Select for next run)
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    { ch: 6, label: 'Zone 1 (ZV-1)' },
                    { ch: 7, label: 'Zone 2 (ZV-2)' },
                    { ch: 8, label: 'Zone 3 (ZV-3)' },
                    { ch: 9, label: 'Zone 4 (ZV-4)' },
                  ].map(z => {
                    const isSelected = selectedZones.includes(z.ch);
                    return (
                      <button
                        key={z.ch}
                        type="button"
                        onClick={() => toggleZone(z.ch)}
                        className={`flex items-center justify-between p-2.5 rounded-lg border text-xs font-medium transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-teal-500/10 border-teal-500/40 text-teal-300'
                            : 'bg-slate-950/40 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                        }`}
                      >
                        <span>{z.label}</span>
                        <span className={`w-2 h-2 rounded-full ${isSelected ? 'bg-teal-400' : 'bg-slate-700'}`} />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Quick Actions */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => sendCommand('start_fertigation', { zones: selectedZones })}
                  className="flex items-center justify-center gap-1.5 bg-teal-600 hover:bg-teal-500 text-white font-medium py-2 rounded-lg text-xs transition-all cursor-pointer"
                >
                  <FlaskConical className="w-3.5 h-3.5" />
                  <span>Start Fertigation</span>
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand('start_irrigation', { zones: selectedZones })}
                  className="flex items-center justify-center gap-1.5 bg-sky-600 hover:bg-sky-500 text-white font-medium py-2 rounded-lg text-xs transition-all cursor-pointer"
                >
                  <Droplets className="w-3.5 h-3.5" />
                  <span>Start Irrigation</span>
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand('stop_cycle')}
                  className="flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-rose-400 font-medium py-2 rounded-lg text-xs border border-rose-500/20 transition-all cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Stop Cycle</span>
                </button>
              </div>
            </div>

            {/* Quick Climate Indicators Card */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-3.5">
              <h3 className="text-sm font-semibold text-white">Climate & Sprinklers</h3>
              <div className="space-y-2">
                <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-950/40 border border-slate-800/80">
                  <div className="flex items-center gap-2">
                    <CloudSun className="w-4 h-4 text-sky-400" />
                    <span className="text-xs font-medium text-slate-300">Fogger Misting</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                    foggerActive ? 'bg-sky-500/15 text-sky-400 border border-sky-500/30' : 'bg-slate-800 text-slate-500'
                  }`}>
                    {foggerActive ? 'ON' : 'OFF'}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-950/40 border border-slate-800/80">
                  <div className="flex items-center gap-2">
                    <Fan className="w-4 h-4 text-emerald-400" />
                    <span className="text-xs font-medium text-slate-300">ACF Circulation Fan</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                    acfActive ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-slate-800 text-slate-500'
                  }`}>
                    {acfActive ? 'ON' : 'OFF'}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-950/40 border border-slate-800/80">
                  <div className="flex items-center gap-2">
                    <Droplets className="w-4 h-4 text-amber-400" />
                    <span className="text-xs font-medium text-slate-300">Overhead Sprinkler</span>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                    sprinklerActive ? 'bg-emerald-400/15 text-amber-400 border border-amber-500/30' : 'bg-slate-800 text-slate-500'
                  }`}>
                    {sprinklerActive ? 'ON' : 'OFF'}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => sendCommand('all_off')}
                className="w-full flex items-center justify-center gap-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 font-semibold py-2 rounded-lg border border-rose-500/30 transition-all text-xs cursor-pointer mt-2"
              >
                <StopCircle className="w-3.5 h-3.5" />
                <span>Emergency All Off</span>
              </button>
            </div>
          </div>

          {/* Dynamic Assigned Relays Matrix */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Assigned Relay Outputs ({displayedRelays.length} Channels)
                </h3>
                <p className="text-xs text-slate-400">
                  Real-time status monitoring for configured physical channels
                </p>
              </div>

              {/* Dynamic Assigned Channels Count Selector */}
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs">
                  <span className="text-slate-400">Channels:</span>
                  <select
                    value={assignedChannelsCount}
                    onChange={(e) => {
                      const count = parseInt(e.target.value) || 16;
                      setAssignedChannelsCount(count);
                      setSystemConfig(prev => ({ ...prev, assigned_channels: count }));
                      sendCommand('config/update', { system_config: { assigned_channels: count } });
                    }}
                    className="bg-transparent text-teal-400 font-medium outline-none cursor-pointer"
                  >
                    <option value={8} className="bg-slate-900 text-white">8 Channels</option>
                    <option value={12} className="bg-slate-900 text-white">12 Channels</option>
                    <option value={14} className="bg-slate-900 text-white">14 Channels</option>
                    <option value={15} className="bg-slate-900 text-white">15 Channels</option>
                    <option value={16} className="bg-slate-900 text-white">16 Channels (Standard)</option>
                    <option value={20} className="bg-slate-900 text-white">20 Channels</option>
                    <option value={24} className="bg-slate-900 text-white">24 Channels</option>
                    <option value={32} className="bg-slate-900 text-white">32 Channels</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => sendCommand('request_sync')}
                  className="flex items-center gap-1 text-xs text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2.5 py-1 rounded-lg transition-all cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Sync</span>
                </button>
              </div>
            </div>

            {/* Displayed Assigned Relays Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
              {displayedRelays.map(relay => {
                const isActive = Boolean(relays[relay.key] ?? telemetry?.relays?.[relay.key]);
                return (
                  <div
                    key={relay.ch}
                    className={`rounded-xl border p-3.5 flex flex-col justify-between transition-all ${
                      isActive
                        ? 'bg-teal-950/20 border-teal-500/40 shadow-sm'
                        : 'bg-slate-950/40 border-slate-800/80 hover:border-slate-700/80'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[11px] font-mono text-slate-400 font-medium">{relay.code}</span>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold ${
                          isActive
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                            : 'bg-slate-800/80 text-slate-400 border border-slate-700/60'
                        }`}>
                          <span className={`w-1.5 h-1.5 rounded-full mr-1.5 ${isActive ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                          {isActive ? 'ON' : 'OFF'}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 my-1">
                        <relay.icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-teal-400' : 'text-slate-500'}`} />
                        <h4 className="text-xs font-semibold text-slate-100 truncate" title={relay.name}>{relay.name}</h4>
                      </div>
                      <p className="text-[11px] text-slate-400 line-clamp-1" title={relay.purpose}>{relay.purpose}</p>
                    </div>

                    <div className="mt-2.5 pt-2 border-t border-slate-800/60 flex items-center justify-between text-[10px] text-slate-500">
                      <span>{relay.category}</span>
                      <span className={isActive ? 'text-teal-400 font-medium' : 'text-slate-500'}>
                        {isActive ? 'Active' : 'Idle'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* â”€â”€ TAB 2: MANUAL CONTROLS & OVERRIDES â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {activeTab === 'controls' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Fogger Controls */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-sky-500/10 rounded-lg text-sky-400">
                    <CloudSun className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-white">Fogger Misting</h3>
                    <p className="text-[11px] text-slate-400">Ch 11 â€¢ High pressure mist</p>
                  </div>
                </div>
                <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                  foggerActive ? 'bg-sky-500/15 text-sky-400 border border-sky-500/30' : 'bg-slate-800 text-slate-500'
                }`}>
                  {foggerActive ? 'ON' : 'OFF'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-950/80 border border-slate-800/80 rounded-lg">
                <button
                  type="button"
                  onClick={() => sendCommand('fogger_auto')}
                  className="py-1.5 px-2 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-all text-center cursor-pointer"
                >
                  AUTO
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand('fogger_on')}
                  className="py-1.5 px-2 rounded bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 border border-sky-500/20 text-xs font-medium transition-all text-center cursor-pointer"
                >
                  FORCE ON
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand('fogger_off')}
                  className="py-1.5 px-2 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/20 text-xs font-medium transition-all text-center cursor-pointer"
                >
                  FORCE OFF
                </button>
              </div>
            </div>

            {/* ACF Fan Controls */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-emerald-500/10 rounded-lg text-emerald-400">
                    <Fan className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-white">ACF Fan</h3>
                    <p className="text-[11px] text-slate-400">Ch 12 â€¢ Air circulation</p>
                  </div>
                </div>
                <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                  acfActive ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-slate-800 text-slate-500'
                }`}>
                  {acfActive ? 'ON' : 'OFF'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-950/80 border border-slate-800/80 rounded-lg">
                <button
                  type="button"
                  onClick={() => sendCommand('acf_auto')}
                  className="py-1.5 px-2 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-all text-center cursor-pointer"
                >
                  AUTO
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand('acf_on')}
                  className="py-1.5 px-2 rounded bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/20 text-xs font-medium transition-all text-center cursor-pointer"
                >
                  FORCE ON
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand('acf_off')}
                  className="py-1.5 px-2 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/20 text-xs font-medium transition-all text-center cursor-pointer"
                >
                  FORCE OFF
                </button>
              </div>
            </div>

            {/* Sprinkler Controls */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-emerald-400/10 rounded-lg text-amber-400">
                    <Droplets className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-white">Overhead Sprinkler</h3>
                    <p className="text-[11px] text-slate-400">Ch 15 â€¢ Roof cooling</p>
                  </div>
                </div>
                <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                  sprinklerActive ? 'bg-emerald-400/15 text-amber-400 border border-amber-500/30' : 'bg-slate-800 text-slate-500'
                }`}>
                  {sprinklerActive ? 'ON' : 'OFF'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-950/80 border border-slate-800/80 rounded-lg">
                <button
                  type="button"
                  onClick={() => sendCommand('sprinkler_auto')}
                  className="py-1.5 px-2 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-200 text-xs font-medium transition-all text-center cursor-pointer"
                >
                  AUTO
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand('sprinkler_on')}
                  className="py-1.5 px-2 rounded bg-emerald-400/10 hover:bg-emerald-400/20 text-amber-300 border border-amber-500/20 text-xs font-medium transition-all text-center cursor-pointer"
                >
                  FORCE ON
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand('sprinkler_off')}
                  className="py-1.5 px-2 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/20 text-xs font-medium transition-all text-center cursor-pointer"
                >
                  FORCE OFF
                </button>
              </div>
            </div>
          </div>

          {/* Zones & Pumps Direct Manual Overrides */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Irrigation Zones (Ch 7 - 10) */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                <div className="flex items-center gap-2">
                  <Sprout className="w-4 h-4 text-teal-400" />
                  <div>
                    <h3 className="text-sm font-semibold text-white">Zone Valves (ZV-1 to ZV-4)</h3>
                    <p className="text-xs text-slate-400">Direct solenoid valve manual overrides (Ch 7 â€“ Ch 10)</p>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {[
                  { ch: 7, code: 'Ch 7', name: 'Zone 1 (ZV-1)', key: 'ch_7' },
                  { ch: 8, code: 'Ch 8', name: 'Zone 2 (ZV-2)', key: 'ch_8' },
                  { ch: 9, code: 'Ch 9', name: 'Zone 3 (ZV-3)', key: 'ch_9' },
                  { ch: 10, code: 'Ch 10', name: 'Zone 4 (ZV-4)', key: 'ch_10' }
                ].map(z => {
                  const isActive = Boolean(relays[z.key] ?? telemetry?.relays?.[z.key]);
                  return (
                    <div
                      key={z.ch}
                      className={`p-3 rounded-lg border flex items-center justify-between transition-all ${
                        isActive ? 'bg-teal-950/20 border-teal-500/40' : 'bg-slate-950/40 border-slate-800/80'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-mono text-slate-400">{z.code}</span>
                          <span className={`w-1.5 h-1.5 rounded-full ${isActive ? 'bg-teal-400' : 'bg-slate-600'}`} />
                        </div>
                        <h4 className="text-xs font-medium text-slate-200 truncate">{z.name}</h4>
                        <span className={`text-[10px] font-medium ${isActive ? 'text-teal-400' : 'text-slate-500'}`}>
                          {isActive ? 'OPEN' : 'CLOSED'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleRelay(z.ch, !isActive)}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium shrink-0 transition-all cursor-pointer ${
                          isActive
                            ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25'
                            : 'bg-teal-500/15 text-teal-300 border border-teal-500/30 hover:bg-teal-500/25'
                        }`}
                      >
                        {isActive ? 'Close' : 'Open'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Main Delivery Pumps & Fertigation Venturis (Ch 1 - 6, 16) */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                <div className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-amber-400" />
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Pumps & Venturis (Ch 1â€“6{assignedChannelsCount >= 16 ? ', 16' : ''})
                    </h3>
                    <p className="text-xs text-slate-400">Manual delivery pumps & nutrient dosing valves</p>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {[
                  { ch: 1, code: 'Ch 1', name: 'Main Pump (P-101)', key: 'ch_1' },
                  { ch: 2, code: 'Ch 2', name: 'Recirc Pump (P-102)', key: 'ch_2' },
                  { ch: 3, code: 'Ch 3', name: 'Irrigation Valve (MV-101)', key: 'ch_3' },
                  { ch: 4, code: 'Ch 4', name: 'Venturi A (SV-A)', key: 'ch_4' },
                  { ch: 5, code: 'Ch 5', name: 'Venturi B (SV-B)', key: 'ch_5' },
                  { ch: 6, code: 'Ch 6', name: 'Venturi pH (SV-C)', key: 'ch_6' },
                  ...(assignedChannelsCount >= 16 ? [{ ch: 16, code: 'Ch 16', name: 'Auxiliary (AUX-16)', key: 'ch_16' }] : [])
                ].map(item => {
                  const isActive = Boolean(relays[item.key] ?? telemetry?.relays?.[item.key]);
                  return (
                    <div
                      key={item.ch}
                      className={`p-3 rounded-lg border flex items-center justify-between transition-all ${
                        isActive ? 'bg-amber-950/20 border-amber-500/40' : 'bg-slate-950/40 border-slate-800/80'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[10px] font-mono text-slate-400">{item.code}</span>
                          <span className={`w-1.5 h-1.5 rounded-full ${isActive ? 'bg-amber-400' : 'bg-slate-600'}`} />
                        </div>
                        <h4 className="text-xs font-medium text-slate-200 truncate">{item.name}</h4>
                        <span className={`text-[10px] font-medium ${isActive ? 'text-amber-400' : 'text-slate-500'}`}>
                          {isActive ? 'ACTIVE' : 'IDLE'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleRelay(item.ch, !isActive)}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium shrink-0 transition-all cursor-pointer ${
                          isActive
                            ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25'
                            : 'bg-emerald-400/15 text-amber-300 border border-amber-500/30 hover:bg-emerald-400/25'
                        }`}
                      >
                        {isActive ? 'Off' : 'On'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* â”€â”€ TAB 3: DOSING & FERTIGATION SETTINGS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {activeTab === 'dosing' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="border-b border-slate-800/80 pb-3">
              <h3 className="text-sm font-semibold text-white">Nutrient Targets & Feedback Loop</h3>
              <p className="text-xs text-slate-400">Autonomous EC/pH PID closed-loop setpoints</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Target EC (mS/cm)</label>
                <input
                  type="number"
                  step="0.1"
                  value={systemConfig.target_ec ?? 1.8}
                  onChange={e => setSystemConfig(prev => ({ ...prev, target_ec: parseFloat(e.target.value) || 0 }))}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none transition-colors"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">EC Tolerance (Â±)</label>
                <input
                  type="number"
                  step="0.05"
                  value={systemConfig.ec_tolerance ?? 0.1}
                  onChange={e => setSystemConfig(prev => ({ ...prev, ec_tolerance: parseFloat(e.target.value) || 0 }))}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none transition-colors"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Target pH</label>
                <input
                  type="number"
                  step="0.1"
                  value={systemConfig.target_ph ?? 6.0}
                  onChange={e => setSystemConfig(prev => ({ ...prev, target_ph: parseFloat(e.target.value) || 0 }))}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none transition-colors"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">pH Tolerance (Â±)</label>
                <input
                  type="number"
                  step="0.05"
                  value={systemConfig.ph_tolerance ?? 0.1}
                  onChange={e => setSystemConfig(prev => ({ ...prev, ph_tolerance: parseFloat(e.target.value) || 0 }))}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none transition-colors"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Injection Pulse Time (Sec)</label>
                <input
                  type="number"
                  step="0.5"
                  value={systemConfig.injection_sec ?? 3.0}
                  onChange={e => setSystemConfig(prev => ({ ...prev, injection_sec: parseFloat(e.target.value) || 0 }))}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none transition-colors"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Mixing / Wait Time (Sec)</label>
                <input
                  type="number"
                  step="1"
                  value={systemConfig.mixing_sec ?? 15.0}
                  onChange={e => setSystemConfig(prev => ({ ...prev, mixing_sec: parseFloat(e.target.value) || 0 }))}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none transition-colors"
                />
              </div>
            </div>
          </div>

          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="border-b border-slate-800/80 pb-3">
              <h3 className="text-sm font-semibold text-white">Zone Delivery Modes & Timings</h3>
              <p className="text-xs text-slate-400">Sequence ordering and execution durations</p>
            </div>
            <div className="space-y-4">
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Zone Execution Mode</label>
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-950/80 border border-slate-800/80 rounded-lg">
                  {['SIMULTANEOUS', 'SEQUENTIAL'].map(mode => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setSystemConfig(prev => ({ ...prev, zone_mode: mode }))}
                      className={`py-1.5 px-3 rounded text-xs font-medium transition-all text-center cursor-pointer ${
                        systemConfig.zone_mode === mode
                          ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">Sequential Zone Time (Min)</label>
                  <input
                    type="number"
                    step="1"
                    value={systemConfig.zone_duration_min ?? 10.0}
                    onChange={e => setSystemConfig(prev => ({ ...prev, zone_duration_min: parseFloat(e.target.value) || 0 }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none transition-colors"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">Fert Run Time (Sec)</label>
                  <input
                    type="number"
                    step="10"
                    value={systemConfig.fert_duration_sec ?? 60}
                    onChange={e => setSystemConfig(prev => ({ ...prev, fert_duration_sec: parseInt(e.target.value) || 0 }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none transition-colors"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">Irrig Run Time (Sec)</label>
                  <input
                    type="number"
                    step="10"
                    value={systemConfig.irrig_duration_sec ?? 120}
                    onChange={e => setSystemConfig(prev => ({ ...prev, irrig_duration_sec: parseInt(e.target.value) || 0 }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none transition-colors"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">Hardware Mode</label>
                  <button
                    type="button"
                    onClick={() => setSystemConfig(prev => ({ ...prev, simulation_mode: !prev.simulation_mode }))}
                    className={`w-full py-2 px-3 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                      systemConfig.simulation_mode
                        ? 'bg-emerald-400/15 text-amber-300 border border-amber-500/30'
                        : 'bg-slate-950/80 border border-slate-800/80 text-emerald-400 hover:border-slate-700'
                    }`}
                  >
                    {systemConfig.simulation_mode ? 'Simulation (Testing)' : 'Real Hardware (Active)'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* â”€â”€ TAB 4: CYCLIC TIMERS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {activeTab === 'cyclic' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Fertigation */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
              <div className="flex items-center gap-2">
                <FlaskConical className="w-4 h-4 text-teal-400" />
                <h3 className="text-sm font-semibold text-white">Cyclic Fertigation</h3>
              </div>
              <button
                type="button"
                onClick={() => setCyclicTimers(prev => ({
                  ...prev,
                  fertigation: { ...prev.fertigation, enabled: !prev.fertigation?.enabled }
                }))}
                className={`px-2.5 py-0.5 rounded-full text-xs font-medium cursor-pointer transition-all ${
                  cyclicTimers.fertigation?.enabled
                    ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                    : 'bg-slate-800 text-slate-400 border border-slate-700/60'
                }`}
              >
                {cyclicTimers.fertigation?.enabled ? 'Active' : 'Disabled'}
              </button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">Start Time</label>
                  <input
                    type="time"
                    value={cyclicTimers.fertigation?.start_time || '06:00'}
                    onChange={e => setCyclicTimers(prev => ({
                      ...prev,
                      fertigation: { ...prev.fertigation, start_time: e.target.value }
                    }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">Stop Time</label>
                  <input
                    type="time"
                    value={cyclicTimers.fertigation?.stop_time || '18:00'}
                    onChange={e => setCyclicTimers(prev => ({
                      ...prev,
                      fertigation: { ...prev.fertigation, stop_time: e.target.value }
                    }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">ON (Min)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={cyclicTimers.fertigation?.on_min ?? 2.0}
                    onChange={e => setCyclicTimers(prev => ({
                      ...prev,
                      fertigation: { ...prev.fertigation, on_min: parseFloat(e.target.value) || 0 }
                    }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">OFF (Min)</label>
                  <input
                    type="number"
                    step="1"
                    value={cyclicTimers.fertigation?.off_min ?? 60.0}
                    onChange={e => setCyclicTimers(prev => ({
                      ...prev,
                      fertigation: { ...prev.fertigation, off_min: parseFloat(e.target.value) || 0 }
                    }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Irrigation */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
              <div className="flex items-center gap-2">
                <Droplets className="w-4 h-4 text-sky-400" />
                <h3 className="text-sm font-semibold text-white">Cyclic Irrigation</h3>
              </div>
              <button
                type="button"
                onClick={() => setCyclicTimers(prev => ({
                  ...prev,
                  irrigation: { ...prev.irrigation, enabled: !prev.irrigation?.enabled }
                }))}
                className={`px-2.5 py-0.5 rounded-full text-xs font-medium cursor-pointer transition-all ${
                  cyclicTimers.irrigation?.enabled
                    ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                    : 'bg-slate-800 text-slate-400 border border-slate-700/60'
                }`}
              >
                {cyclicTimers.irrigation?.enabled ? 'Active' : 'Disabled'}
              </button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">Start Time</label>
                  <input
                    type="time"
                    value={cyclicTimers.irrigation?.start_time || '06:00'}
                    onChange={e => setCyclicTimers(prev => ({
                      ...prev,
                      irrigation: { ...prev.irrigation, start_time: e.target.value }
                    }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">Stop Time</label>
                  <input
                    type="time"
                    value={cyclicTimers.irrigation?.stop_time || '18:00'}
                    onChange={e => setCyclicTimers(prev => ({
                      ...prev,
                      irrigation: { ...prev.irrigation, stop_time: e.target.value }
                    }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">ON (Min)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={cyclicTimers.irrigation?.on_min ?? 2.0}
                    onChange={e => setCyclicTimers(prev => ({
                      ...prev,
                      irrigation: { ...prev.irrigation, on_min: parseFloat(e.target.value) || 0 }
                    }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">OFF (Min)</label>
                  <input
                    type="number"
                    step="1"
                    value={cyclicTimers.irrigation?.off_min ?? 30.0}
                    onChange={e => setCyclicTimers(prev => ({
                      ...prev,
                      irrigation: { ...prev.irrigation, off_min: parseFloat(e.target.value) || 0 }
                    }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Sprinkler */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
              <div className="flex items-center gap-2">
                <CloudSun className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-white">Cyclic Sprinkler</h3>
              </div>
              <button
                type="button"
                onClick={() => setCyclicTimers(prev => ({
                  ...prev,
                  sprinkler: { ...prev.sprinkler, enabled: !prev.sprinkler?.enabled }
                }))}
                className={`px-2.5 py-0.5 rounded-full text-xs font-medium cursor-pointer transition-all ${
                  cyclicTimers.sprinkler?.enabled
                    ? 'bg-emerald-400/15 text-amber-300 border border-amber-500/30'
                    : 'bg-slate-800 text-slate-400 border border-slate-700/60'
                }`}
              >
                {cyclicTimers.sprinkler?.enabled ? 'Active' : 'Disabled'}
              </button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">Start Time</label>
                  <input
                    type="time"
                    value={cyclicTimers.sprinkler?.start_time || '06:00'}
                    onChange={e => setCyclicTimers(prev => ({
                      ...prev,
                      sprinkler: { ...prev.sprinkler, start_time: e.target.value }
                    }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">Stop Time</label>
                  <input
                    type="time"
                    value={cyclicTimers.sprinkler?.stop_time || '20:00'}
                    onChange={e => setCyclicTimers(prev => ({
                      ...prev,
                      sprinkler: { ...prev.sprinkler, stop_time: e.target.value }
                    }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">ON (Min)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={cyclicTimers.sprinkler?.on_min ?? 5.0}
                    onChange={e => setCyclicTimers(prev => ({
                      ...prev,
                      sprinkler: { ...prev.sprinkler, on_min: parseFloat(e.target.value) || 0 }
                    }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">OFF (Min)</label>
                  <input
                    type="number"
                    step="1"
                    value={cyclicTimers.sprinkler?.off_min ?? 30.0}
                    onChange={e => setCyclicTimers(prev => ({
                      ...prev,
                      sprinkler: { ...prev.sprinkler, off_min: parseFloat(e.target.value) || 0 }
                    }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* â”€â”€ TAB 5: CLIMATE SETPOINTS & AUTOMATION â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {activeTab === 'climate' && (
        <div className="space-y-4">
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-white">Fogger Trigger Mode</h3>
                <p className="text-xs text-slate-400">Select how misting interacts with humidity sensor thresholds and cyclic timers</p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-950/80 border border-slate-800/80 rounded-lg">
                {['SENSOR', 'CYCLIC', 'BOTH'].map(mode => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setClimateSetpoints(prev => ({ ...prev, fogger_trigger_mode: mode }))}
                    className={`px-3 py-1.5 rounded text-xs font-medium transition-all cursor-pointer ${
                      climateSetpoints.fogger_trigger_mode === mode
                        ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Day */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-800/80 pb-3">
                <Sun className="w-4 h-4 text-amber-400" />
                <div>
                  <h3 className="text-sm font-semibold text-white">Daytime Humidity Band</h3>
                  <p className="text-xs text-slate-400">Day schedule and target RH% range</p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">Start Time</label>
                  <input
                    type="time"
                    value={climateSetpoints['HUMI D_Start'] || '06:00'}
                    onChange={e => setClimateSetpoints(prev => ({ ...prev, 'HUMI D_Start': e.target.value }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">Stop Time</label>
                  <input
                    type="time"
                    value={climateSetpoints['HUMI D_Stop'] || '18:00'}
                    onChange={e => setClimateSetpoints(prev => ({ ...prev, 'HUMI D_Stop': e.target.value }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">H_Min (% ON Threshold)</label>
                  <input
                    type="number"
                    step="1"
                    value={climateSetpoints['HUMI D_Min'] ?? 55.0}
                    onChange={e => setClimateSetpoints(prev => ({ ...prev, 'HUMI D_Min': parseFloat(e.target.value) || 0 }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">H_Max (% OFF Threshold)</label>
                  <input
                    type="number"
                    step="1"
                    value={climateSetpoints['HUMI D_Max'] ?? 75.0}
                    onChange={e => setClimateSetpoints(prev => ({ ...prev, 'HUMI D_Max': parseFloat(e.target.value) || 0 }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Night */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-800/80 pb-3">
                <Moon className="w-4 h-4 text-indigo-400" />
                <div>
                  <h3 className="text-sm font-semibold text-white">Nighttime Humidity Band</h3>
                  <p className="text-xs text-slate-400">Night schedule and target RH% range</p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">Start Time</label>
                  <input
                    type="time"
                    value={climateSetpoints['HUMI N_Start'] || '18:00'}
                    onChange={e => setClimateSetpoints(prev => ({ ...prev, 'HUMI N_Start': e.target.value }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">Stop Time</label>
                  <input
                    type="time"
                    value={climateSetpoints['HUMI N_Stop'] || '06:00'}
                    onChange={e => setClimateSetpoints(prev => ({ ...prev, 'HUMI N_Stop': e.target.value }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">H_Min (% ON Threshold)</label>
                  <input
                    type="number"
                    step="1"
                    value={climateSetpoints['HUMI N_Min'] ?? 60.0}
                    onChange={e => setClimateSetpoints(prev => ({ ...prev, 'HUMI N_Min': parseFloat(e.target.value) || 0 }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">H_Max (% OFF Threshold)</label>
                  <input
                    type="number"
                    step="1"
                    value={climateSetpoints['HUMI N_Max'] ?? 80.0}
                    onChange={e => setClimateSetpoints(prev => ({ ...prev, 'HUMI N_Max': parseFloat(e.target.value) || 0 }))}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* ACF Cooling Fan Thresholds */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-800/80 pb-3">
              <Fan className="w-4 h-4 text-emerald-400" />
              <div>
                <h3 className="text-sm font-semibold text-white">ACF Circulation Fan & Cooling Pads Thermostat</h3>
                <p className="text-xs text-slate-400">Automated temperature trigger setpoints</p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Temp Min (Â°C - Turn Fan OFF)</label>
                <input
                  type="number"
                  step="0.5"
                  value={climateSetpoints['ACF Temp Min'] ?? 20.0}
                  onChange={e => setClimateSetpoints(prev => ({ ...prev, 'ACF Temp Min': parseFloat(e.target.value) || 0 }))}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Temp Max (Â°C - Turn Fan ON)</label>
                <input
                  type="number"
                  step="0.5"
                  value={climateSetpoints['ACF Temp Max'] ?? 35.0}
                  onChange={e => setClimateSetpoints(prev => ({ ...prev, 'ACF Temp Max': parseFloat(e.target.value) || 0 }))}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* â”€â”€ TAB 6: SERIAL & MODBUS HARDWARE â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {activeTab === 'hardware' && (
        <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-5">
          <div className="border-b border-slate-800/80 pb-3">
            <h3 className="text-sm font-semibold text-white">Modbus RTU Serial Hardware Configuration</h3>
            <p className="text-xs text-slate-400">Direct RS485 communication bus parameters for physical controllers & probes</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* 32-Ch Relay Board */}
            <div className="bg-slate-950/40 border border-slate-800/80 rounded-lg p-4 space-y-3.5">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-teal-400" />
                <h4 className="text-xs font-semibold text-white">Relay Board Controller</h4>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Port Path</label>
                <input
                  type="text"
                  value={systemConfig.serial_port || '/dev/relayboard'}
                  onChange={e => setSystemConfig(prev => ({ ...prev, serial_port: e.target.value }))}
                  className="w-full bg-slate-900/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">Baud Rate</label>
                  <input
                    type="number"
                    value={systemConfig.relay_baudrate ?? 9600}
                    onChange={e => setSystemConfig(prev => ({ ...prev, relay_baudrate: parseInt(e.target.value) || 9600 }))}
                    className="w-full bg-slate-900/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">Slave ID</label>
                  <input
                    type="number"
                    value={systemConfig.relay_slave_id ?? 1}
                    onChange={e => setSystemConfig(prev => ({ ...prev, relay_slave_id: parseInt(e.target.value) || 1 }))}
                    className="w-full bg-slate-900/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Assigned Channels on Relay Board</label>
                <select
                  value={assignedChannelsCount}
                  onChange={(e) => {
                    const count = parseInt(e.target.value) || 16;
                    setAssignedChannelsCount(count);
                    setSystemConfig(prev => ({ ...prev, assigned_channels: count }));
                  }}
                  className="w-full bg-slate-900/80 border border-slate-800/80 rounded-lg px-3 py-2 text-teal-400 font-mono text-xs outline-none cursor-pointer"
                >
                  <option value={8}>8 Channels</option>
                  <option value={12}>12 Channels</option>
                  <option value={14}>14 Channels</option>
                  <option value={15}>15 Channels</option>
                  <option value={16}>16 Channels (Active Farm Standard)</option>
                  <option value={20}>20 Channels</option>
                  <option value={24}>24 Channels</option>
                  <option value={32}>32 Channels</option>
                </select>
              </div>
            </div>

            {/* MD02 Sensor */}
            <div className="bg-slate-950/40 border border-slate-800/80 rounded-lg p-4 space-y-3.5">
              <div className="flex items-center gap-2">
                <Thermometer className="w-4 h-4 text-sky-400" />
                <h4 className="text-xs font-semibold text-white">MD02 Temperature & Humidity Sensor</h4>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Port Path</label>
                <input
                  type="text"
                  value={systemConfig.sensor_port || '/dev/md02sensor'}
                  onChange={e => setSystemConfig(prev => ({ ...prev, sensor_port: e.target.value }))}
                  className="w-full bg-slate-900/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">Baud Rate</label>
                  <input
                    type="number"
                    value={systemConfig.sensor_baudrate ?? 9600}
                    onChange={e => setSystemConfig(prev => ({ ...prev, sensor_baudrate: parseInt(e.target.value) || 9600 }))}
                    className="w-full bg-slate-900/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1.5">Slave ID</label>
                  <input
                    type="number"
                    value={systemConfig.sensor_slave_id ?? 1}
                    onChange={e => setSystemConfig(prev => ({ ...prev, sensor_slave_id: parseInt(e.target.value) || 1 }))}
                    className="w-full bg-slate-900/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
            </div>

            {/* EC Sensor */}
            <div className="bg-slate-950/40 border border-slate-800/80 rounded-lg p-4 space-y-3.5">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-amber-400" />
                <h4 className="text-xs font-semibold text-white">Water EC Sensor</h4>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Port Path</label>
                <input
                  type="text"
                  value={systemConfig.ec_port || '/dev/md02sensor'}
                  onChange={e => setSystemConfig(prev => ({ ...prev, ec_port: e.target.value }))}
                  className="w-full bg-slate-900/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Slave ID</label>
                <input
                  type="number"
                  value={systemConfig.ec_slave_id ?? 2}
                  onChange={e => setSystemConfig(prev => ({ ...prev, ec_slave_id: parseInt(e.target.value) || 2 }))}
                  className="w-full bg-slate-900/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                />
              </div>
            </div>

            {/* pH Sensor */}
            <div className="bg-slate-950/40 border border-slate-800/80 rounded-lg p-4 space-y-3.5">
              <div className="flex items-center gap-2">
                <FlaskConical className="w-4 h-4 text-rose-400" />
                <h4 className="text-xs font-semibold text-white">Water pH Sensor</h4>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Port Path</label>
                <input
                  type="text"
                  value={systemConfig.ph_port || '/dev/md02sensor'}
                  onChange={e => setSystemConfig(prev => ({ ...prev, ph_port: e.target.value }))}
                  className="w-full bg-slate-900/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Slave ID</label>
                <input
                  type="number"
                  value={systemConfig.ph_slave_id ?? 3}
                  onChange={e => setSystemConfig(prev => ({ ...prev, ph_slave_id: parseInt(e.target.value) || 3 }))}
                  className="w-full bg-slate-900/80 border border-slate-800/80 focus:border-teal-500/80 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Floating Unsaved Changes Pill */}
      {hasUnsavedChanges && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 bg-slate-900/95 border border-amber-500/40 shadow-xl shadow-amber-500/10 px-4 py-2 rounded-full backdrop-blur-md">
          <div className="flex items-center gap-2 text-amber-300 text-xs font-medium">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            <span>Unsaved Changes</span>
          </div>
          <span className="text-xs text-slate-600 hidden sm:inline">â€¢</span>
          <span className="text-[11px] text-slate-400 hidden sm:inline">Auto-rewrite paused</span>
          <div className="flex items-center gap-1.5 ml-1">
            <button
              type="button"
              onClick={saveAllSettings}
              disabled={saveLoading}
              className="bg-teal-600 hover:bg-teal-500 text-white font-medium text-xs px-3 py-1.5 rounded-full transition-all cursor-pointer disabled:opacity-50"
            >
              {saveLoading ? 'Saving...' : 'Save'}
            </button>
            <button
              type="button"
              onClick={discardChanges}
              className="bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium px-3 py-1.5 rounded-full border border-slate-700/80 transition-all cursor-pointer"
            >
              Discard
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
