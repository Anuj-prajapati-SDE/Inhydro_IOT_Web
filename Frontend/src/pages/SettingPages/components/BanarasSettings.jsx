import { useState, useEffect, useRef } from 'react';
import {
  Save, AlertCircle, CheckCircle2, RefreshCw, ChevronDown, Play, Square,
  Clock, Activity, Thermometer, Zap, Droplets, Fan, Sliders, Cpu,
  RotateCcw, StopCircle, CloudSun, Moon, Sun, Wind, Sprout, FlaskConical, Layers, Power
} from 'lucide-react';
import { createMqttClient } from '../../../utils/mqtt';
import { telemetryWs } from '../../../utils/websocketClient';
import { useSearchParams } from 'react-router-dom';

// Exact defaults from Banaras.py
const defaultCropRecipes = {
  cucumber: {
    crop_name: 'Cucumber',
    ec_min: 1.80,
    ec_max: 2.20,
    ph_min: 5.40,
    ph_max: 6.40,
    dose_sec: 180.0,
    mix_sec: 30.0
  },
  tomato: {
    crop_name: 'Tomato',
    ec_min: 2.00,
    ec_max: 2.50,
    ph_min: 5.50,
    ph_max: 6.50,
    dose_sec: 180.0,
    mix_sec: 30.0
  },
  capsicum: {
    crop_name: 'Capsicum',
    ec_min: 1.80,
    ec_max: 2.20,
    ph_min: 5.80,
    ph_max: 6.60,
    dose_sec: 180.0,
    mix_sec: 30.0
  },
  strawberry: {
    crop_name: 'Strawberry',
    ec_min: 1.20,
    ec_max: 1.60,
    ph_min: 5.40,
    ph_max: 6.30,
    dose_sec: 180.0,
    mix_sec: 30.0
  },
  lettuce: {
    crop_name: 'Lettuce',
    ec_min: 1.10,
    ec_max: 1.40,
    ph_min: 5.40,
    ph_max: 6.30,
    dose_sec: 180.0,
    mix_sec: 30.0
  }
};

const defaultCyclicTimers = {
  dosing_motor: {
    name: 'Mix Motor',
    enabled: true,
    start_time: '06:00',
    stop_time: '18:00',
    on_min: 5.0,
    off_min: 15.0,
    relay_ch: 4
  },
  irrigation: {
    name: 'Irrigation',
    enabled: true,
    start_time: '06:00',
    stop_time: '18:00',
    on_min: 5.0,
    off_min: 15.0,
    relay_ch: 5
  },
  tank_filling: {
    name: 'Tank Filling',
    enabled: true,
    start_time: '06:00',
    stop_time: '18:00',
    on_min: 5.0,
    off_min: 60.0,
    relay_ch: 6
  },
  sprinkler: {
    name: 'Cyclic Sprinkler',
    enabled: false,
    start_time: '06:00',
    stop_time: '20:00',
    on_min: 5.0,
    off_min: 30.0,
    relay_ch: 13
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

const defaultSystemConfig = {
  relay_port: '/dev/ttyUSB2',
  relay_slave_id: 1,
  relay_baudrate: 9600,
  serial_port_sensor: '/dev/ttyUSB1',
  sensor_baudrate: 9600,
  sensor_slave_ec: 1,
  sensor_slave_ph: 65,
  climate_sensor_port: '/dev/ttyUSB0',
  climate_sensor_slave_id: 2,
  simulation_mode: false,
  active_crop: 'cucumber'
};

// Exact 16-Channel Relay Map matching ActuatorMap & ACTUATOR_NAMES in Banaras.py
const BANARAS_RELAYS = [
  { ch: 1, key: 'ch_1', name: 'EC1 (Nutrient 1)', code: 'Ch 1', purpose: 'Nutrient Dosing EC1 (Stock A)', category: 'Fertigation Dosing', icon: FlaskConical },
  { ch: 2, key: 'ch_2', name: 'EC2 (Nutrient 2)', code: 'Ch 2', purpose: 'Nutrient Dosing EC2 (Stock B)', category: 'Fertigation Dosing', icon: FlaskConical },
  { ch: 3, key: 'ch_3', name: 'pH Down (Acid)', code: 'Ch 3', purpose: 'pH Down Acid Dosing Valve', category: 'Fertigation Dosing', icon: FlaskConical },
  { ch: 4, key: 'ch_4', name: 'Fertigation Pump', code: 'Ch 4', purpose: 'Tank Mixing / Recirc Pump M1 (Timer 1)', category: 'Cyclic Pumps & Valves', icon: Activity },
  { ch: 5, key: 'ch_5', name: 'Irrigation Pump', code: 'Ch 5', purpose: 'Bypass / Irrigation Valve 2 (Timer 2)', category: 'Cyclic Pumps & Valves', icon: Droplets },
  { ch: 6, key: 'ch_6', name: 'Tank Fill', code: 'Ch 6', purpose: 'Tank Inlet Valve 1 (Timer 3)', category: 'Cyclic Pumps & Valves', icon: Droplets },
  { ch: 7, key: 'ch_7', name: 'Main Pump (M2)', code: 'Ch 7', purpose: 'Auto-activated when Ch 5 or Ch 6 is ON', category: 'Cyclic Pumps & Valves', icon: Zap },
  { ch: 8, key: 'ch_8', name: 'Nutrient Mixing', code: 'Ch 8', purpose: 'Post-Dose Mixing Relay (30s cycle)', category: 'Fertigation Dosing', icon: Activity },
  { ch: 9, key: 'ch_9', name: 'Fogger', code: 'Ch 9', purpose: 'Fogger High-Pressure Misting Valves', category: 'Climate & Sprinkler', icon: CloudSun },
  { ch: 10, key: 'ch_10', name: 'ACF Fan', code: 'Ch 10', purpose: 'Air Circulation Fan (ACF)', category: 'Climate & Sprinkler', icon: Fan },
  { ch: 11, key: 'ch_11', name: 'Fan Pad 1', code: 'Ch 11', purpose: 'Evaporative Cooling Fan Pad 1', category: 'Climate & Sprinkler', icon: Wind },
  { ch: 12, key: 'ch_12', name: 'Fan Pad 2', code: 'Ch 12', purpose: 'Evaporative Cooling Fan Pad 2', category: 'Climate & Sprinkler', icon: Wind },
  { ch: 13, key: 'ch_13', name: 'Sprinkler', code: 'Ch 13', purpose: 'Independent Cyclic Overhead Sprinkler', category: 'Climate & Sprinkler', icon: Droplets },
  { ch: 14, key: 'ch_14', name: 'Spare 1', code: 'Ch 14', purpose: 'Auxiliary / Spare Output 1', category: 'Spare Channels', icon: Layers },
  { ch: 15, key: 'ch_15', name: 'Spare 2', code: 'Ch 15', purpose: 'Auxiliary / Spare Output 2', category: 'Spare Channels', icon: Layers },
  { ch: 16, key: 'ch_16', name: 'Spare 3', code: 'Ch 16', purpose: 'Auxiliary / Spare Output 3', category: 'Spare Channels', icon: Layers }
];

const formatCountdown = (sec) => {
  const sTotal = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(sTotal / 60);
  const s = sTotal % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

export default function BanarasSettings({ isEmbedded = false, defaultDeviceId = '', defaultMqttId = '' }) {
  const [searchParams] = useSearchParams();
  const initialDeviceId = defaultDeviceId || searchParams.get('device') || '';
  const initialMqttId = defaultMqttId || searchParams.get('mqttId') || 'banaras_setup';

  const [devices, setDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState(initialDeviceId);
  const [deviceRoot, setDeviceRoot] = useState(initialMqttId);
  const [isDeviceDropdownOpen, setIsDeviceDropdownOpen] = useState(false);

  const [activeTab, setActiveTab] = useState('overview'); // overview, fertigation, irrigation, climate, hardware
  const [loading, setLoading] = useState(false);
  const [saveLoading, setSaveLoading] = useState(false);
  const [notice, setNotice] = useState(null);

  // Live telemetry state matching Banaras.py mqtt_telemetry_worker
  const [liveSensors, setLiveSensors] = useState({
    ec: null,
    tds: null,
    ph: null,
    water_temp: null,
    temp: null,
    humi: null,
    sensor_online: false,
    climate_online: false
  });
  const [relays, setRelays] = useState({});
  const [dosingState, setDosingState] = useState({
    state: 'STANDBY',
    status_msg: 'Dosing Ready (Standby)',
    ec_active: false,
    ph_active: false
  });
  const [climateState, setClimateState] = useState({
    fogger_active: false,
    fogger_status: 'Standby',
    acf_active: false,
    acf_status: 'Auto'
  });
  const [liveTimers, setLiveTimers] = useState({
    dosing_motor: { name: 'Mix Motor', state: 'OFF', time_left: 0, relay: 4 },
    irrigation: { name: 'Irrigation', state: 'OFF', time_left: 0, relay: 5 },
    tank_filling: { name: 'Tank Filling', state: 'OFF', time_left: 0, relay: 6 }
  });
  const [isOnline, setIsOnline] = useState(false);
  const [lastSeen, setLastSeen] = useState(null);

  // Configuration forms
  const [activeCrop, setActiveCropInternal] = useState('cucumber');
  const [cropRecipes, setCropRecipesInternal] = useState(defaultCropRecipes);
  const [cyclicTimers, setCyclicTimersInternal] = useState(defaultCyclicTimers);
  const [climateSetpoints, setClimateSetpointsInternal] = useState(defaultClimateSetpoints);
  const [systemConfig, setSystemConfigInternal] = useState(defaultSystemConfig);

  // Dirty-state protection against telemetry overwrites
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const hasUnsavedChangesRef = useRef(false);
  const savedSnapshotRef = useRef({
    activeCrop: 'cucumber',
    cropRecipes: defaultCropRecipes,
    cyclicTimers: defaultCyclicTimers,
    climateSetpoints: defaultClimateSetpoints,
    systemConfig: defaultSystemConfig
  });

  const markDirty = () => {
    if (!hasUnsavedChangesRef.current) {
      hasUnsavedChangesRef.current = true;
      setHasUnsavedChanges(true);
    }
  };

  const setActiveCrop = (val) => {
    markDirty();
    setActiveCropInternal(val);
    setSystemConfigInternal(prev => ({ ...prev, active_crop: val }));
  };

  const setCropRecipes = (updater) => {
    markDirty();
    setCropRecipesInternal(updater);
  };

  const setCyclicTimers = (updater) => {
    markDirty();
    setCyclicTimersInternal(updater);
  };

  const setClimateSetpoints = (updater) => {
    markDirty();
    setClimateSetpointsInternal(updater);
  };

  const setSystemConfig = (updater) => {
    markDirty();
    setSystemConfigInternal(updater);
  };

  const discardChanges = () => {
    if (savedSnapshotRef.current) {
      setActiveCropInternal(savedSnapshotRef.current.activeCrop || 'cucumber');
      setCropRecipesInternal(JSON.parse(JSON.stringify(savedSnapshotRef.current.cropRecipes)));
      setCyclicTimersInternal(JSON.parse(JSON.stringify(savedSnapshotRef.current.cyclicTimers)));
      setClimateSetpointsInternal(JSON.parse(JSON.stringify(savedSnapshotRef.current.climateSetpoints)));
      setSystemConfigInternal(JSON.parse(JSON.stringify(savedSnapshotRef.current.systemConfig)));
    }
    hasUnsavedChangesRef.current = false;
    setHasUnsavedChanges(false);
    triggerNotice('Unsaved changes discarded, restored to saved settings.', 'info');
  };

  const mqttClientRef = useRef(null);
  const isMountedRef = useRef(true);

  const triggerNotice = (message, type = 'success') => {
    setNotice({ message, type });
    setTimeout(() => {
      if (isMountedRef.current) setNotice(null);
    }, 4500);
  };

  const parseNum = (val) => {
    if (val === undefined || val === null || val === '' || val === '--') return null;
    const num = typeof val === 'number' ? val : parseFloat(String(val).replace(/[^\d.-]/g, ''));
    return isNaN(num) ? null : num;
  };

  // Central telemetry & setpoint sync parser
  const processIncomingPacket = (topic, rawData) => {
    try {
      if (!rawData) return;
      const raw = typeof rawData === 'string' ? JSON.parse(rawData) : rawData;
      if (!raw) return;

      const item = Array.isArray(raw) ? raw[raw.length - 1] : raw;
      if (!item) return;

      const payload = (item.data && typeof item.data === 'object' && !item.dosing && !item.relays && !item.climate)
        ? item.data
        : (item.data && typeof item.data === 'object' ? { ...item, ...item.data } : item);

      if (!payload || typeof payload !== 'object') return;
      if (payload.source === 'web_dashboard') return;

      const srcDevice = String(payload.device || payload.device_id || payload.mqttId || item.mqttId || '').toLowerCase();
      const cleanRoot = String(deviceRoot || 'banaras_setup').toLowerCase();
      if (
        srcDevice &&
        !srcDevice.includes('banaras') &&
        srcDevice !== cleanRoot &&
        !cleanRoot.includes(srcDevice)
      ) {
        return;
      }

      setIsOnline(true);
      setLastSeen(new Date().toISOString());

      // 1. Live sensors
      const hasTelemetryMetrics =
        payload.ec !== undefined ||
        payload.ph !== undefined ||
        payload.temp !== undefined ||
        payload.humi !== undefined ||
        payload.tds !== undefined ||
        payload.sensor_online !== undefined ||
        payload.climate_online !== undefined;

      if (hasTelemetryMetrics) {
        setLiveSensors(prev => ({
          ec: payload.ec !== undefined ? parseNum(payload.ec) : prev.ec,
          tds: payload.tds !== undefined ? parseNum(payload.tds) : prev.tds,
          ph: payload.ph !== undefined ? parseNum(payload.ph) : prev.ph,
          water_temp: payload.water_temp !== undefined ? parseNum(payload.water_temp) : prev.water_temp,
          temp: payload.temp !== undefined ? parseNum(payload.temp) : prev.temp,
          humi: payload.humi !== undefined ? parseNum(payload.humi) : prev.humi,
          sensor_online: payload.sensor_online !== undefined ? Boolean(payload.sensor_online) : prev.sensor_online,
          climate_online: payload.climate_online !== undefined ? Boolean(payload.climate_online) : prev.climate_online
        }));
      }

      // 2. Relays (ch_1..ch_16)
      if (payload.relays && typeof payload.relays === 'object') {
        setRelays(prev => ({ ...prev, ...payload.relays }));
      }

      // 3. Dosing Engine status
      if (payload.dosing && typeof payload.dosing === 'object') {
        setDosingState(prev => ({
          ...prev,
          state: payload.dosing.state || prev.state,
          status_msg: payload.dosing.status_msg || prev.status_msg,
          ec_active: payload.dosing.ec_active ?? prev.ec_active,
          ph_active: payload.dosing.ph_active ?? prev.ph_active
        }));
      }

      // 4. Climate status
      if (payload.climate && typeof payload.climate === 'object') {
        setClimateState(prev => ({
          ...prev,
          fogger_active: payload.climate.fogger_active ?? prev.fogger_active,
          fogger_status: payload.climate.fogger_status || prev.fogger_status,
          acf_active: payload.climate.acf_active ?? prev.acf_active,
          acf_status: payload.climate.acf_status || prev.acf_status
        }));
      }

      // 5. Live Cyclic Timers countdowns
      if (payload.timers && typeof payload.timers === 'object') {
        setLiveTimers(prev => ({
          dosing_motor: { ...prev.dosing_motor, ...(payload.timers.dosing_motor || {}) },
          irrigation: { ...prev.irrigation, ...(payload.timers.irrigation || {}) },
          tank_filling: { ...prev.tank_filling, ...(payload.timers.tank_filling || {}) }
        }));
      }

      // 6. Sync setpoints / recipes / timers from device if user is not editing
      if (!hasUnsavedChangesRef.current) {
        if (payload.active_crop) {
          setActiveCropInternal(payload.active_crop);
          setSystemConfigInternal(prev => ({ ...prev, active_crop: payload.active_crop }));
        }
        if (payload.crop_recipes && typeof payload.crop_recipes === 'object') {
          setCropRecipesInternal(prev => ({ ...prev, ...payload.crop_recipes }));
        }
        if (payload.cyclic_timers && typeof payload.cyclic_timers === 'object') {
          setCyclicTimersInternal(prev => ({ ...prev, ...payload.cyclic_timers }));
        }
        if (payload.climate_setpoints && typeof payload.climate_setpoints === 'object') {
          setClimateSetpointsInternal(prev => ({ ...prev, ...payload.climate_setpoints }));
        }
      }
    } catch (err) {
      console.debug('Error in Banaras processIncomingPacket:', err);
    }
  };

  // Hydrate device state from DB
  const hydrateDeviceData = (dev) => {
    if (!dev) return;
    const cfg = dev.config || dev.system_config || {};
    const setps = dev.settings || dev.sensor_setpoints || {};

    const mergedCfg = { ...defaultSystemConfig, ...cfg };
    const mergedCrop = setps.active_crop || cfg.active_crop || 'cucumber';
    const mergedRecipes = { ...defaultCropRecipes, ...(setps.crop_recipes || setps.fertigation?.crop_recipes || {}) };
    const mergedTimers = { ...defaultCyclicTimers, ...(setps.cyclic_timers || cfg.cyclic_timers || {}) };
    const mergedClimate = { ...defaultClimateSetpoints, ...(setps.climate_setpoints || cfg.climate_setpoints || {}) };

    if (!hasUnsavedChangesRef.current) {
      setActiveCropInternal(mergedCrop);
      setCropRecipesInternal(mergedRecipes);
      setCyclicTimersInternal(mergedTimers);
      setClimateSetpointsInternal(mergedClimate);
      setSystemConfigInternal(mergedCfg);

      savedSnapshotRef.current = {
        activeCrop: mergedCrop,
        cropRecipes: JSON.parse(JSON.stringify(mergedRecipes)),
        cyclicTimers: JSON.parse(JSON.stringify(mergedTimers)),
        climateSetpoints: JSON.parse(JSON.stringify(mergedClimate)),
        systemConfig: JSON.parse(JSON.stringify(mergedCfg))
      };
      setHasUnsavedChanges(false);
      hasUnsavedChangesRef.current = false;
    }

    if (setps.relays || dev.relays) {
      setRelays(prev => ({ ...prev, ...(setps.relays || dev.relays) }));
    }
    if (setps.dosing) {
      setDosingState(prev => ({ ...prev, ...setps.dosing }));
    }
    if (setps.climate) {
      setClimateState(prev => ({ ...prev, ...setps.climate }));
    }
    if (setps.timers) {
      setLiveTimers(prev => ({ ...prev, ...setps.timers }));
    }
    if (dev.status === 'online') setIsOnline(true);
    if (dev.lastUpdated || dev.latestPacketTime) setLastSeen(dev.lastUpdated || dev.latestPacketTime);

    const tel = dev.latestTelemetry || dev.telemetry;
    if (tel) {
      processIncomingPacket('db_latest', tel);
    }
  };

  // 1. Fetch Banaras Setup devices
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
            d => d.deviceType === 'banaras_setup' ||
              d.deviceType === 'banaras' ||
              (d.mqttId && d.mqttId.toLowerCase().includes('banaras')) ||
              (d.name && d.name.toLowerCase().includes('banaras'))
          );

          const storedUser = (() => { try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; } })();
          const isSuperAdmin = storedUser.role === 'superadmin' || storedUser.accountType === 'superadmin';
          const list = matched.length > 0 ? matched : (isSuperAdmin ? [
            {
              _id: 'default_banaras',
              name: 'Banaras Setup',
              deviceType: 'banaras_setup',
              mqttId: 'banaras_setup',
              status: 'offline'
            }
          ] : []);
          setDevices(list);

          let activeDev = null;
          if ((!selectedDeviceId || selectedDeviceId === 'default_banaras') && list.length > 0) {
            activeDev = list[0];
            setSelectedDeviceId(activeDev._id);
            setDeviceRoot(activeDev.mqttId || activeDev.name || 'banaras_setup');
          } else if (selectedDeviceId) {
            activeDev = list.find(d => d._id === selectedDeviceId);
            if (activeDev) setDeviceRoot(activeDev.mqttId || activeDev.name || 'banaras_setup');
          }

          if (activeDev) {
            hydrateDeviceData(activeDev);
          }
        }
      } catch (err) {
        console.error('Failed to load Banaras devices:', err);
      } finally {
        if (isMountedRef.current) setLoading(false);
      }
    };
    fetchDevices();
    return () => { isMountedRef.current = false; };
  }, [selectedDeviceId]);

  // 2. Fetch detailed device config + latest telemetry
  const fetchDeviceData = async (devId) => {
    if (!devId || devId === 'default_banaras') return;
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
      console.warn('Failed to fetch Banaras device details:', err);
    }
  };

  useEffect(() => {
    if (!selectedDeviceId) return;
    fetchDeviceData(selectedDeviceId);
    const interval = setInterval(() => {
      fetchDeviceData(selectedDeviceId);
    }, 10000);
    return () => clearInterval(interval);
  }, [selectedDeviceId]);

  // 3. Multi-channel Real-Time Ingestion (WebSocket + SSE + MQTT)
  useEffect(() => {
    const cleanRoot = String(deviceRoot || 'banaras_setup').toLowerCase().trim();
    const targetRooms = Array.from(new Set([
      selectedDeviceId,
      cleanRoot,
      'banaras_setup',
      'banaras'
    ].filter(Boolean).map(s => String(s).toLowerCase())));

    // Channel 1: WebSocket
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
        mId.includes('banaras') ||
        top.includes('banaras')
      ) {
        processIncomingPacket(pkt.topic, pkt.data || pkt);
      }
    });

    // Channel 2: SSE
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
            mId.includes('banaras') ||
            top.includes('banaras')
          ) {
            processIncomingPacket(pkt.topic, pkt.data || pkt);
          }
        } catch (_) {}
      };
    } catch (_) {}

    // Channel 3: Direct MQTT
    const client = createMqttClient();
    mqttClientRef.current = client;

    client.on('connect', () => {
      client.subscribe(`inhydro/${cleanRoot}/#`);
      if (cleanRoot !== 'banaras_setup') client.subscribe('inhydro/banaras_setup/#');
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

  // 4. Send Command to Banaras.py (handles Banaras.py exact action names)
  const sendCommand = async (action, extraData = {}) => {
    const token = localStorage.getItem('token');
    const API_BASE = import.meta.env.VITE_API_URL || '';
    const cleanRoot = String(deviceRoot || 'banaras_setup').trim();

    if (action === 'request_sync') {
      if (mqttClientRef.current && mqttClientRef.current.connected) {
        mqttClientRef.current.publish(`inhydro/${cleanRoot}/request_sync`, '1');
      }
      try {
        const targetId = (selectedDeviceId && selectedDeviceId !== 'default_banaras') ? selectedDeviceId : cleanRoot;
        await fetch(`${API_BASE}/api/devices/${targetId}/setpoints`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ action: 'sync' })
        });
        triggerNotice('Sync request sent to Banaras controller.', 'info');
      } catch (_) {}
      return;
    }

    try {
      const payload = {
        action,
        source: 'web_dashboard',
        timestamp: Date.now(),
        ...extraData
      };

      if (mqttClientRef.current && mqttClientRef.current.connected) {
        mqttClientRef.current.publish(`inhydro/${cleanRoot}/command`, JSON.stringify(payload));
      }

      const targetId = (selectedDeviceId && selectedDeviceId !== 'default_banaras') ? selectedDeviceId : cleanRoot;
      const res = await fetch(`${API_BASE}/api/devices/${targetId}/command`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (data.success) {
        triggerNotice(`Command '${action.toUpperCase()}' dispatched.`, 'success');
      } else {
        triggerNotice(data.message || `Command '${action}' sent via MQTT.`, 'success');
      }
    } catch (err) {
      console.error('Banaras command error:', err);
      triggerNotice(`Command '${action}' sent via MQTT.`, 'success');
    }
  };

  // Banaras.py uses action: "relay_toggle" with { channel, state }
  // Also mirrors hardware interlocks optimistically (Ch 5 <-> Ch 6 mutual exclusion + Ch 7 Main Pump linkage)
  const toggleRelay = async (chNumber, nextState) => {
    const key = `ch_${chNumber}`;
    setRelays(prev => {
      const next = { ...prev, [key]: nextState };
      if (nextState) {
        if (chNumber === 5) next.ch_6 = false;
        if (chNumber === 6) next.ch_5 = false;
      }
      if (chNumber === 5 || chNumber === 6) {
        next.ch_7 = Boolean(next.ch_5 || next.ch_6);
      }
      return next;
    });
    await sendCommand('relay_toggle', {
      channel: chNumber,
      state: nextState
    });
  };

  // 5. Save Setpoints & Config to Banaras.py + MongoDB
  const saveAllSettings = async () => {
    setSaveLoading(true);
    const token = localStorage.getItem('token');
    const API_BASE = import.meta.env.VITE_API_URL || '';
    const cleanRoot = String(deviceRoot || 'banaras_setup').trim();

    const mergedSysCfg = {
      ...systemConfig,
      active_crop: activeCrop
    };

    const mqttPayload = {
      source: 'web_dashboard',
      device: cleanRoot,
      active_crop: activeCrop,
      crop_recipes: cropRecipes,
      cyclic_timers: cyclicTimers,
      climate_setpoints: climateSetpoints,
      system_config: mergedSysCfg,
      timestamp: Date.now()
    };

    try {
      if (mqttClientRef.current && mqttClientRef.current.connected) {
        mqttClientRef.current.publish(`inhydro/${cleanRoot}/setpoints/update`, JSON.stringify(mqttPayload));
        mqttClientRef.current.publish(`inhydro/${cleanRoot}/config/update`, JSON.stringify(mqttPayload));
      }

      const targetId = (selectedDeviceId && selectedDeviceId !== 'default_banaras') ? selectedDeviceId : cleanRoot;
      const res = await fetch(`${API_BASE}/api/devices/${targetId}/setpoints`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          active_crop: activeCrop,
          crop_name: cropRecipes[activeCrop]?.crop_name || activeCrop,
          crop_recipes: cropRecipes,
          cyclic_timers: cyclicTimers,
          climate_setpoints: climateSetpoints,
          system_config: mergedSysCfg,
          config: mergedSysCfg
        })
      });

      const data = await res.json();
      if (data.success) {
        triggerNotice('Banaras Setup configuration saved and synced!', 'success');
      } else {
        triggerNotice(data.message || 'Configuration dispatched to controller.', 'success');
      }

      savedSnapshotRef.current = {
        activeCrop,
        cropRecipes: JSON.parse(JSON.stringify(cropRecipes)),
        cyclicTimers: JSON.parse(JSON.stringify(cyclicTimers)),
        climateSetpoints: JSON.parse(JSON.stringify(climateSetpoints)),
        systemConfig: JSON.parse(JSON.stringify(mergedSysCfg))
      };
      hasUnsavedChangesRef.current = false;
      setHasUnsavedChanges(false);
    } catch (err) {
      console.error('Save Banaras config error:', err);
      triggerNotice('Configuration sent to Banaras Setup controller.', 'success');
    } finally {
      setSaveLoading(false);
    }
  };

  // Derived values for UI
  const activeRecipe = cropRecipes[activeCrop] || defaultCropRecipes.cucumber;
  const updateActiveRecipe = (field, value) => {
    setCropRecipes(prev => ({
      ...prev,
      [activeCrop]: {
        ...(prev[activeCrop] || defaultCropRecipes[activeCrop] || {}),
        [field]: value
      }
    }));
  };

  const ecDisplay = liveSensors.ec !== null ? `${Number(liveSensors.ec).toFixed(3)} mS/cm` : '-- mS/cm';
  const tdsDisplay = liveSensors.tds !== null ? `${Math.round(Number(liveSensors.tds))} TDS` : 'Offline';
  const phDisplay = liveSensors.ph !== null ? `${Number(liveSensors.ph).toFixed(2)}` : '--';
  const roomTempDisplay = liveSensors.temp !== null ? `${Number(liveSensors.temp).toFixed(1)} Â°C` : '-- Â°C';
  const roomHumiDisplay = liveSensors.humi !== null ? `${Number(liveSensors.humi).toFixed(1)} %` : '-- %';

  const foggerActive = climateState.fogger_active ?? Boolean(relays.ch_9);
  const acfActive = climateState.acf_active ?? Boolean(relays.ch_10);
  const sprinklerActive = Boolean(relays.ch_13);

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

      {/* Header Bar */}
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 sm:p-6 backdrop-blur-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="p-2.5 bg-cyan-500/10 border border-cyan-500/20 rounded-xl text-cyan-400 shrink-0">
              <Sprout className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-semibold text-white tracking-tight">
                  Banaras Setup 
                </h1>

                <div className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-800/80 border border-slate-700/60">
                  <span className={`w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
                  <span className={isOnline ? 'text-emerald-400' : 'text-slate-400'}>
                    {isOnline ? 'Online' : 'Offline'}
                  </span>
                </div>

                {hasUnsavedChanges ? (
                  <button
                    type="button"
                    onClick={saveAllSettings}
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
                16-CH Fertigation (EC/pH), Cyclic Timers &amp; Climate Automation (Fogger, ACF, Pads, Sprinkler)
                {lastSeen && <span className="hidden sm:inline"> â€¢ Active {new Date(lastSeen).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>}
              </p>
            </div>
          </div>

          {/* Header Controls */}
          <div className="flex items-center gap-2.5 flex-wrap">
            {/* Device Selector */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsDeviceDropdownOpen(!isDeviceDropdownOpen)}
                className="flex items-center gap-2 bg-slate-800/90 hover:bg-slate-800 border border-slate-700/80 rounded-lg px-3 py-2 text-xs font-medium text-slate-200 hover:text-white transition-all cursor-pointer"
              >
                <Cpu className="w-3.5 h-3.5 text-cyan-400" />
                <span className="max-w-[160px] truncate">{devices.find(d => d._id === selectedDeviceId)?.name || deviceRoot}</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>
              {isDeviceDropdownOpen && (
                <div className="absolute right-0 mt-1.5 w-64 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl py-1.5 z-50">
                  <div className="px-3 py-1 text-[11px] font-semibold text-slate-400 uppercase tracking-wider border-b border-slate-800">
                    Select Banaras Controller
                  </div>
                  {devices.map(dev => (
                    <button
                      key={dev._id}
                      type="button"
                      onClick={() => {
                        setSelectedDeviceId(dev._id);
                        setDeviceRoot(dev.mqttId || dev.name || 'banaras_setup');
                        setIsDeviceDropdownOpen(false);
                      }}
                      className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between hover:bg-slate-800 transition-colors cursor-pointer ${
                        dev._id === selectedDeviceId ? 'text-cyan-400 font-semibold bg-cyan-500/10' : 'text-slate-300'
                      }`}
                    >
                      <span className="truncate">{dev.name}</span>
                      <span className="text-[10px] text-slate-500 font-mono ml-2 shrink-0">{dev.mqttId || 'banaras_setup'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {hasUnsavedChanges && (
              <button
                type="button"
                onClick={discardChanges}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-200 hover:bg-slate-800 border border-slate-700/80 transition-all cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Discard</span>
              </button>
            )}

            <button
              type="button"
              onClick={saveAllSettings}
              disabled={saveLoading || loading}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium shadow-sm transition-all cursor-pointer disabled:opacity-50 ${
                hasUnsavedChanges
                  ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold'
                  : 'bg-cyan-600 hover:bg-cyan-500 text-white'
              }`}
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saveLoading ? 'Saving...' : hasUnsavedChanges ? 'Save Changes' : 'Save & Sync'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1.5 p-1 bg-slate-900/60 border border-slate-800/80 rounded-xl overflow-x-auto no-scrollbar">
        {[
          { key: 'overview', label: 'Overview & 16-CH Relays', icon: Activity },
          { key: 'fertigation', label: 'Fertigation & Recipes', icon: FlaskConical },
          { key: 'irrigation', label: 'Cyclic Timers', icon: Clock },
          { key: 'climate', label: 'Climate & Sprinkler', icon: CloudSun },
          { key: 'hardware', label: 'Sensor & Port Setup', icon: Sliders }
        ].map(tab => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-all shrink-0 cursor-pointer ${
              activeTab === tab.key
                ? 'bg-slate-800 text-cyan-400 border border-slate-700/80 shadow-sm font-semibold'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40 border border-transparent'
            }`}
          >
            <tab.icon className="w-3.5 h-3.5 shrink-0" />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {/* â”€â”€ TAB 1: OVERVIEW & 16-CH RELAY OVERRIDE MATRIX â”€â”€ */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {/* 4 Live Sensor Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-400">Water EC &amp; TDS</span>
                <Zap className="w-4 h-4 text-amber-400" />
              </div>
              <div className="text-2xl font-semibold text-white tracking-tight">{ecDisplay}</div>
              <div className="flex items-center justify-between mt-1.5 text-[11px]">
                <span className="text-slate-400">Target: {Number(activeRecipe.ec_min).toFixed(2)} â€“ {Number(activeRecipe.ec_max).toFixed(2)}</span>
                <span className={liveSensors.sensor_online ? 'text-emerald-400 font-mono' : 'text-slate-500 font-mono'}>{tdsDisplay}</span>
              </div>
            </div>

            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-400">Water pH</span>
                <FlaskConical className="w-4 h-4 text-pink-400" />
              </div>
              <div className="text-2xl font-semibold text-white tracking-tight">{phDisplay}</div>
              <div className="flex items-center justify-between mt-1.5 text-[11px]">
                <span className="text-slate-400">Target: {Number(activeRecipe.ph_min).toFixed(2)} â€“ {Number(activeRecipe.ph_max).toFixed(2)}</span>
                <span className={liveSensors.sensor_online ? 'text-emerald-400' : 'text-rose-400'}>
                  {liveSensors.sensor_online ? 'Probe OK' : 'Offline'}
                </span>
              </div>
            </div>

            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-400">Room Temp (MD02)</span>
                <Thermometer className="w-4 h-4 text-rose-400" />
              </div>
              <div className="text-2xl font-semibold text-white tracking-tight">{roomTempDisplay}</div>
              <div className="flex items-center justify-between mt-1.5 text-[11px]">
                <span className="text-slate-400">ACF: {climateSetpoints['ACF Temp Min']} â€“ {climateSetpoints['ACF Temp Max']} Â°C</span>
                <span className={liveSensors.climate_online ? 'text-emerald-400' : 'text-rose-400'}>
                  {liveSensors.climate_online ? 'MD02 OK' : 'Offline'}
                </span>
              </div>
            </div>

            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-4 sm:p-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium uppercase tracking-wider text-slate-400">Room Humidity</span>
                <Droplets className="w-4 h-4 text-sky-400" />
              </div>
              <div className="text-2xl font-semibold text-white tracking-tight">{roomHumiDisplay}</div>
              <div className="flex items-center justify-between mt-1.5 text-[11px]">
                <span className="text-slate-400">Day: {climateSetpoints['HUMI D_Min']} â€“ {climateSetpoints['HUMI D_Max']} %</span>
                <span className="text-cyan-400 font-mono">{climateSetpoints.fogger_trigger_mode || 'BOTH'}</span>
              </div>
            </div>
          </div>

          {/* Dosing Engine & Climate Status Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-cyan-500/10 rounded-lg text-cyan-400">
                    <FlaskConical className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Closed-Loop Fertigation ({activeRecipe.crop_name || activeCrop})
                    </h3>
                    <p className="text-xs text-slate-400">{dosingState.status_msg}</p>
                  </div>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                  dosingState.ec_active || dosingState.ph_active
                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                    : 'bg-slate-800 text-slate-300'
                }`}>
                  {dosingState.state}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  { key: 'dosing_motor', label: cyclicTimers.dosing_motor?.name || 'Mix Motor (Ch 4)', state: liveTimers.dosing_motor?.state, rem: liveTimers.dosing_motor?.time_left },
                  { key: 'irrigation', label: cyclicTimers.irrigation?.name || 'Irrigation (Ch 5)', state: liveTimers.irrigation?.state, rem: liveTimers.irrigation?.time_left },
                  { key: 'tank_filling', label: cyclicTimers.tank_filling?.name || 'Tank Filling (Ch 6)', state: liveTimers.tank_filling?.state, rem: liveTimers.tank_filling?.time_left }
                ].map(t => (
                  <div key={t.key} className="p-3 rounded-lg bg-slate-950/50 border border-slate-800/80 flex items-center justify-between">
                    <div className="min-w-0 pr-2">
                      <p className="text-xs font-medium text-slate-300 truncate">{t.label}</p>
                      <p className="text-[11px] font-mono text-slate-500">Rem: {formatCountdown(t.rem)}</p>
                    </div>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                      t.state === 'ON' ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-slate-800 text-slate-400'
                    }`}>
                      {t.state || 'OFF'}
                    </span>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => sendCommand('start_fertigation')}
                  className="flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-medium py-2 rounded-lg text-xs transition-all cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Start Auto Fertigation</span>
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand('stop_fertigation')}
                  className="flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 font-medium py-2 rounded-lg text-xs border border-amber-500/20 transition-all cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Stop / Abort Fertigation</span>
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand('all_off')}
                  className="flex items-center justify-center gap-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 font-semibold py-2 rounded-lg border border-rose-500/30 transition-all text-xs cursor-pointer"
                >
                  <StopCircle className="w-3.5 h-3.5" />
                  <span>Emergency ALL OFF</span>
                </button>
              </div>
            </div>

            {/* Climate Quick Panel */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">Climate &amp; Sprinkler</h3>
                <button
                  type="button"
                  onClick={() => sendCommand('request_sync')}
                  className="flex items-center gap-1 text-[11px] text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2 py-1 rounded-md cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Sync</span>
                </button>
              </div>
              <div className="space-y-2">
                <div className="p-2.5 rounded-lg bg-slate-950/40 border border-slate-800/80">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-300 flex items-center gap-2"><CloudSun className="w-4 h-4 text-sky-400" /> Fogger (Ch 9)</span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${foggerActive ? 'bg-sky-500/15 text-sky-400' : 'bg-slate-800 text-slate-500'}`}>
                      {foggerActive ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1 truncate">{climateState.fogger_status}</p>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950/40 border border-slate-800/80">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-300 flex items-center gap-2"><Fan className="w-4 h-4 text-emerald-400" /> ACF &amp; Pads (Ch 10â€“12)</span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${acfActive ? 'bg-emerald-500/15 text-emerald-400' : 'bg-slate-800 text-slate-500'}`}>
                      {acfActive ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1 truncate">{climateState.acf_status}</p>
                </div>

                <div className="p-2.5 rounded-lg bg-slate-950/40 border border-slate-800/80 flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-300 flex items-center gap-2"><Droplets className="w-4 h-4 text-amber-400" /> Sprinkler (Ch 13)</span>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${sprinklerActive ? 'bg-amber-500/15 text-amber-400' : 'bg-slate-800 text-slate-500'}`}>
                    {sprinklerActive ? 'ON' : 'OFF'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* 16-Channel Interactive Relay Matrix */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-white">16-Channel Relay Status &amp; Touch Override</h3>
                <p className="text-xs text-slate-400">
                  Ch 1â€“8: Fertigation/Irrigation â€¢ Ch 9â€“13: Climate &amp; Sprinkler â€¢ Ch 14â€“16: Spare (Ch 5 &amp; Ch 6 are interlocked; Ch 7 auto-follows)
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              {BANARAS_RELAYS.map(relay => {
                const isActive = Boolean(relays[relay.key]);
                return (
                  <div
                    key={relay.ch}
                    className={`rounded-xl border p-3.5 flex flex-col justify-between transition-all ${
                      isActive
                        ? 'bg-emerald-950/25 border-emerald-500/40 shadow-sm'
                        : 'bg-slate-950/40 border-slate-800/80 hover:border-slate-700/80'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[11px] font-mono text-slate-400 font-medium">{relay.code}</span>
                        <button
                          type="button"
                          onClick={() => toggleRelay(relay.ch, !isActive)}
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-all ${
                            isActive
                              ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                              : 'bg-slate-800 text-slate-300 border border-slate-700 hover:bg-slate-700'
                          }`}
                        >
                          <Power className="w-3 h-3" />
                          {isActive ? 'ON' : 'OFF'}
                        </button>
                      </div>

                      <div className="flex items-center gap-2 my-1">
                        <relay.icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-emerald-400' : 'text-slate-500'}`} />
                        <h4 className="text-xs font-semibold text-slate-100 truncate" title={relay.name}>{relay.name}</h4>
                      </div>
                      <p className="text-[11px] text-slate-400 line-clamp-1" title={relay.purpose}>{relay.purpose}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* â”€â”€ TAB 2: FERTIGATION & CROP RECIPES â”€â”€ */}
      {activeTab === 'fertigation' && (
        <div className="space-y-5">
          {/* Active Crop Selector & Recipe Editor */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Crop Nutrient &amp; pH Dosing Setpoints</h3>
                <p className="text-xs text-slate-400">Matches `crop_recipes.json` in Banaras.py (5 crops)</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-400">Active Crop:</span>
                <select
                  value={activeCrop}
                  onChange={e => setActiveCrop(e.target.value)}
                  className="bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-semibold text-cyan-400 outline-none cursor-pointer"
                >
                  {Object.keys(cropRecipes).map(key => (
                    <option key={key} value={key} className="bg-slate-900 text-white">
                      {cropRecipes[key]?.crop_name || key}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Crop Name</label>
                <input
                  type="text"
                  value={activeRecipe.crop_name || ''}
                  onChange={e => updateActiveRecipe('crop_name', e.target.value)}
                  className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-2 text-white text-xs outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">EC Min (Dose Start, mS/cm)</label>
                <input
                  type="number"
                  step="0.05"
                  value={activeRecipe.ec_min ?? 1.80}
                  onChange={e => updateActiveRecipe('ec_min', parseFloat(e.target.value) || 0)}
                  className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">EC Max (Dose Stop, mS/cm)</label>
                <input
                  type="number"
                  step="0.05"
                  value={activeRecipe.ec_max ?? 2.20}
                  onChange={e => updateActiveRecipe('ec_max', parseFloat(e.target.value) || 0)}
                  className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">pH Low (Acid Stop)</label>
                <input
                  type="number"
                  step="0.05"
                  value={activeRecipe.ph_min ?? 5.40}
                  onChange={e => updateActiveRecipe('ph_min', parseFloat(e.target.value) || 0)}
                  className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">pH High (Acid Start)</label>
                <input
                  type="number"
                  step="0.05"
                  value={activeRecipe.ph_max ?? 6.40}
                  onChange={e => updateActiveRecipe('ph_max', parseFloat(e.target.value) || 0)}
                  className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-2 text-rose-300 font-mono text-xs outline-none focus:border-rose-500"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Dose Time (sec)</label>
                <input
                  type="number"
                  step="5"
                  value={activeRecipe.dose_sec ?? 180.0}
                  onChange={e => updateActiveRecipe('dose_sec', parseFloat(e.target.value) || 0)}
                  className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">Mixing Pause (sec)</label>
                <input
                  type="number"
                  step="1"
                  value={activeRecipe.mix_sec ?? 30.0}
                  onChange={e => updateActiveRecipe('mix_sec', parseFloat(e.target.value) || 0)}
                  className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none focus:border-cyan-500"
                />
              </div>
            </div>
          </div>

          {/* 5-Channel Dosing Status Table */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Dosing Engine Channels &amp; Live Status</h3>
                <p className="text-xs text-slate-400">{dosingState.status_msg}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => sendCommand('start_fertigation')}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" /> Start
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand('stop_fertigation')}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" /> Stop / Abort
                </button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-800">
              <table className="w-full text-left text-xs min-w-[520px]">
                <thead className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="p-3 font-semibold">Dosing Channel</th>
                    <th className="p-3 font-semibold">Dosing Trigger</th>
                    <th className="p-3 font-semibold">Target Cutoff</th>
                    <th className="p-3 font-semibold text-right">Relay Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  <tr>
                    <td className="p-3 font-semibold text-white">Ch 1: EC 1 (Stock A)</td>
                    <td className="p-3 font-mono text-cyan-300">EC &lt; {Number(activeRecipe.ec_min).toFixed(2)}</td>
                    <td className="p-3 font-mono text-emerald-400">EC &ge; {Number(activeRecipe.ec_max).toFixed(2)} (or {activeRecipe.dose_sec}s)</td>
                    <td className="p-3 text-right">
                      <span className={`px-2.5 py-1 rounded text-[11px] font-bold ${relays.ch_1 ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-400'}`}>
                        {relays.ch_1 ? 'DOSING' : 'OFF'}
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td className="p-3 font-semibold text-white">Ch 2: EC 2 (Stock B)</td>
                    <td className="p-3 font-mono text-cyan-300">EC &lt; {Number(activeRecipe.ec_min).toFixed(2)}</td>
                    <td className="p-3 font-mono text-emerald-400">EC &ge; {Number(activeRecipe.ec_max).toFixed(2)} (or {activeRecipe.dose_sec}s)</td>
                    <td className="p-3 text-right">
                      <span className={`px-2.5 py-1 rounded text-[11px] font-bold ${relays.ch_2 ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-400'}`}>
                        {relays.ch_2 ? 'DOSING' : 'OFF'}
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td className="p-3 font-semibold text-white">Ch 3: pH Down (Acid)</td>
                    <td className="p-3 font-mono text-rose-400">pH &ge; {Number(activeRecipe.ph_max).toFixed(2)}</td>
                    <td className="p-3 font-mono text-emerald-400">pH &le; {Number(activeRecipe.ph_min).toFixed(2)} (or {activeRecipe.dose_sec}s)</td>
                    <td className="p-3 text-right">
                      <span className={`px-2.5 py-1 rounded text-[11px] font-bold ${relays.ch_3 ? 'bg-rose-600 text-white' : 'bg-slate-800 text-slate-400'}`}>
                        {relays.ch_3 ? 'DOSING' : 'OFF'}
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td className="p-3 font-semibold text-white">Ch 4: Fertigation Motor</td>
                    <td className="p-3 text-slate-300">Timer Schedule</td>
                    <td className="p-3 text-slate-400">Interval Pause</td>
                    <td className="p-3 text-right">
                      <span className={`px-2.5 py-1 rounded text-[11px] font-bold ${relays.ch_4 ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-400'}`}>
                        {relays.ch_4 ? 'ON' : 'OFF'}
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td className="p-3 font-semibold text-white">Ch 8: Mixing Relay</td>
                    <td className="p-3 text-slate-300">Post-Dose</td>
                    <td className="p-3 text-slate-400">{activeRecipe.mix_sec}s Mixing</td>
                    <td className="p-3 text-right">
                      <span className={`px-2.5 py-1 rounded text-[11px] font-bold ${relays.ch_8 ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-400'}`}>
                        {relays.ch_8 ? 'MIXING' : 'OFF'}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* â”€â”€ TAB 3: CYCLIC TIMERS (MIX MOTOR, IRRIGATION, TANK FILLING) â”€â”€ */}
      {activeTab === 'irrigation' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              {
                key: 'dosing_motor',
                title: 'Timer 1: Fertigation Motor',
                subtitle: 'Ch 4 â€¢ Tank Mixing / Recirc Pump M1',
                startCmd: 'start_dosing_motor',
                stopCmd: 'stop_dosing_motor',
                icon: Activity,
                accent: 'text-cyan-400'
              },
              {
                key: 'irrigation',
                title: 'Timer 2: Irrigation',
                subtitle: 'Ch 5 â€¢ Valve 2 (Auto-runs Main Pump Ch 7)',
                startCmd: 'start_irrigation',
                stopCmd: 'stop_irrigation',
                icon: Droplets,
                accent: 'text-sky-400'
              },
              {
                key: 'tank_filling',
                title: 'Timer 3: Tank Filling',
                subtitle: 'Ch 6 â€¢ Valve 1 (Auto-runs Main Pump Ch 7)',
                startCmd: 'start_tank_filling',
                stopCmd: 'stop_tank_filling',
                icon: Layers,
                accent: 'text-emerald-400'
              }
            ].map(item => {
              const cfg = cyclicTimers[item.key] || {};
              const live = liveTimers[item.key] || {};
              const isRunning = live.state === 'ON';
              return (
                <div key={item.key} className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
                  <div className="flex items-start justify-between border-b border-slate-800/80 pb-3">
                    <div>
                      <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                        <item.icon className={`w-4 h-4 ${item.accent}`} />
                        {item.title}
                      </h3>
                      <p className="text-[11px] text-slate-400 mt-0.5">{item.subtitle}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCyclicTimers(prev => ({
                        ...prev,
                        [item.key]: { ...prev[item.key], enabled: !cfg.enabled }
                      }))}
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer ${
                        cfg.enabled
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                          : 'bg-slate-800 text-slate-400 border border-slate-700'
                      }`}
                    >
                      {cfg.enabled ? 'ENABLED' : 'DISABLED'}
                    </button>
                  </div>

                  <div>
                    <label className="text-xs font-medium text-slate-400 block mb-1">Timer Name</label>
                    <input
                      type="text"
                      value={cfg.name || ''}
                      onChange={e => setCyclicTimers(prev => ({
                        ...prev,
                        [item.key]: { ...prev[item.key], name: e.target.value }
                      }))}
                      className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white text-xs outline-none focus:border-cyan-500"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-xs font-medium text-slate-400 block mb-1">Window Start</label>
                      <input
                        type="time"
                        value={cfg.start_time || '06:00'}
                        onChange={e => setCyclicTimers(prev => ({
                          ...prev,
                          [item.key]: { ...prev[item.key], start_time: e.target.value }
                        }))}
                        className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-400 block mb-1">Window Stop</label>
                      <input
                        type="time"
                        value={cfg.stop_time || '18:00'}
                        onChange={e => setCyclicTimers(prev => ({
                          ...prev,
                          [item.key]: { ...prev[item.key], stop_time: e.target.value }
                        }))}
                        className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-400 block mb-1">ON Min</label>
                      <input
                        type="number"
                        step="0.5"
                        value={cfg.on_min ?? 5.0}
                        onChange={e => setCyclicTimers(prev => ({
                          ...prev,
                          [item.key]: { ...prev[item.key], on_min: parseFloat(e.target.value) || 0 }
                        }))}
                        className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-slate-400 block mb-1">OFF Min</label>
                      <input
                        type="number"
                        step="1"
                        value={cfg.off_min ?? 15.0}
                        onChange={e => setCyclicTimers(prev => ({
                          ...prev,
                          [item.key]: { ...prev[item.key], off_min: parseFloat(e.target.value) || 0 }
                        }))}
                        className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                      />
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between">
                    <div>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        isRunning ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
                      }`}>
                        {live.state || 'OFF'}
                      </span>
                      <span className="ml-2 text-xs font-mono text-slate-400">{formatCountdown(live.time_left)}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => sendCommand(isRunning ? item.stopCmd : item.startCmd)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                        isRunning
                          ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25'
                          : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25'
                      }`}
                    >
                      {isRunning ? 'Stop' : 'Start'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* â”€â”€ TAB 4: CLIMATE & SPRINKLER AUTOMATION â”€â”€ */}
      {activeTab === 'climate' && (
        <div className="space-y-4">
          {/* Fogger 3-Way Trigger Mode & Override */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Fogger Trigger Mode &amp; Manual Override (Ch 9)</h3>
              <p className="text-xs text-slate-400">{climateState.fogger_status}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-950/80 border border-slate-800 rounded-lg">
                {['SENSOR', 'CYCLIC', 'BOTH'].map(mode => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setClimateSetpoints(prev => ({ ...prev, fogger_trigger_mode: mode }))}
                    className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer ${
                      climateSetpoints.fogger_trigger_mode === mode
                        ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={() => sendCommand('fogger_auto')} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer">AUTO</button>
                <button type="button" onClick={() => sendCommand('fogger_on')} className="px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-xs font-medium cursor-pointer">FORCE ON</button>
                <button type="button" onClick={() => sendCommand('fogger_off')} className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-medium cursor-pointer">FORCE OFF</button>
              </div>
            </div>
          </div>

          {/* Day / Night Humidity Grids */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-800/80 pb-3">
                <Sun className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-white">Daytime Fogger Window &amp; RH%</h3>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {[
                  { label: 'Win Start', key: 'HUMI D_Start', type: 'time' },
                  { label: 'Win Stop', key: 'HUMI D_Stop', type: 'time' },
                  { label: 'ON Min', key: 'HUMI D_ON Min', type: 'number' },
                  { label: 'OFF Min', key: 'HUMI D_OFF Min', type: 'number' },
                  { label: 'H_Min (%)', key: 'HUMI D_Min', type: 'number' },
                  { label: 'H_Max (%)', key: 'HUMI D_Max', type: 'number' }
                ].map(f => (
                  <div key={f.key}>
                    <label className="text-xs font-medium text-slate-400 block mb-1">{f.label}</label>
                    <input
                      type={f.type}
                      step="0.5"
                      value={climateSetpoints[f.key] ?? ''}
                      onChange={e => setClimateSetpoints(prev => ({
                        ...prev,
                        [f.key]: f.type === 'number' ? (parseFloat(e.target.value) || 0) : e.target.value
                      }))}
                      className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-1.5 text-white font-mono text-xs outline-none"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-800/80 pb-3">
                <Moon className="w-4 h-4 text-indigo-400" />
                <h3 className="text-sm font-semibold text-white">Nighttime Fogger Window &amp; RH%</h3>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {[
                  { label: 'Win Start', key: 'HUMI N_Start', type: 'time' },
                  { label: 'Win Stop', key: 'HUMI N_Stop', type: 'time' },
                  { label: 'ON Min', key: 'HUMI N_ON Min', type: 'number' },
                  { label: 'OFF Min', key: 'HUMI N_OFF Min', type: 'number' },
                  { label: 'H_Min (%)', key: 'HUMI N_Min', type: 'number' },
                  { label: 'H_Max (%)', key: 'HUMI N_Max', type: 'number' }
                ].map(f => (
                  <div key={f.key}>
                    <label className="text-xs font-medium text-slate-400 block mb-1">{f.label}</label>
                    <input
                      type={f.type}
                      step="0.5"
                      value={climateSetpoints[f.key] ?? ''}
                      onChange={e => setClimateSetpoints(prev => ({
                        ...prev,
                        [f.key]: f.type === 'number' ? (parseFloat(e.target.value) || 0) : e.target.value
                      }))}
                      className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-1.5 text-white font-mono text-xs outline-none"
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* ACF & Fan Pads + Sprinkler Scheduler */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                <div className="flex items-center gap-2">
                  <Fan className="w-4 h-4 text-emerald-400" />
                  <div>
                    <h3 className="text-sm font-semibold text-white">ACF Fan &amp; Cooling Pads (Ch 10â€“12)</h3>
                    <p className="text-[11px] text-slate-400">{climateState.acf_status}</p>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">Temp Min (Â°C - OFF)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={climateSetpoints['ACF Temp Min'] ?? 20.0}
                    onChange={e => setClimateSetpoints(prev => ({ ...prev, 'ACF Temp Min': parseFloat(e.target.value) || 0 }))}
                    className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">Temp Max (Â°C - ON)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={climateSetpoints['ACF Temp Max'] ?? 35.0}
                    onChange={e => setClimateSetpoints(prev => ({ ...prev, 'ACF Temp Max': parseFloat(e.target.value) || 0 }))}
                    className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
              <div className="flex items-center gap-1.5 pt-1">
                <button type="button" onClick={() => sendCommand('acf_auto')} className="flex-1 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer">AUTO</button>
                <button type="button" onClick={() => sendCommand('acf_on')} className="flex-1 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-xs font-medium cursor-pointer">FORCE ON</button>
                <button type="button" onClick={() => sendCommand('acf_off')} className="flex-1 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-medium cursor-pointer">FORCE OFF</button>
              </div>
            </div>

            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                <div className="flex items-center gap-2">
                  <Droplets className="w-4 h-4 text-sky-400" />
                  <h3 className="text-sm font-semibold text-white">Sprinkler Cyclic Scheduler (Ch 13)</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setCyclicTimers(prev => ({
                    ...prev,
                    sprinkler: { ...prev.sprinkler, enabled: !prev.sprinkler?.enabled }
                  }))}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold cursor-pointer ${
                    cyclicTimers.sprinkler?.enabled
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                      : 'bg-slate-800 text-slate-400 border border-slate-700'
                  }`}
                >
                  {cyclicTimers.sprinkler?.enabled ? 'ENABLED' : 'DISABLED'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">Start Time</label>
                  <input
                    type="time"
                    value={cyclicTimers.sprinkler?.start_time || '06:00'}
                    onChange={e => setCyclicTimers(prev => ({ ...prev, sprinkler: { ...prev.sprinkler, start_time: e.target.value } }))}
                    className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">Stop Time</label>
                  <input
                    type="time"
                    value={cyclicTimers.sprinkler?.stop_time || '20:00'}
                    onChange={e => setCyclicTimers(prev => ({ ...prev, sprinkler: { ...prev.sprinkler, stop_time: e.target.value } }))}
                    className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">ON Min</label>
                  <input
                    type="number"
                    step="0.5"
                    value={cyclicTimers.sprinkler?.on_min ?? 5.0}
                    onChange={e => setCyclicTimers(prev => ({ ...prev, sprinkler: { ...prev.sprinkler, on_min: parseFloat(e.target.value) || 0 } }))}
                    className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">OFF Min</label>
                  <input
                    type="number"
                    step="1"
                    value={cyclicTimers.sprinkler?.off_min ?? 30.0}
                    onChange={e => setCyclicTimers(prev => ({ ...prev, sprinkler: { ...prev.sprinkler, off_min: parseFloat(e.target.value) || 0 } }))}
                    className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
              <div className="flex items-center gap-1.5 pt-1">
                <button type="button" onClick={() => sendCommand('sprinkler_auto')} className="flex-1 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer">AUTO</button>
                <button type="button" onClick={() => sendCommand('sprinkler_on')} className="flex-1 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-xs font-medium cursor-pointer">FORCE ON</button>
                <button type="button" onClick={() => sendCommand('sprinkler_off')} className="flex-1 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-medium cursor-pointer">FORCE OFF</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* â”€â”€ TAB 5: SENSOR & MODBUS PORT SETTINGS â”€â”€ */}
      {activeTab === 'hardware' && (
        <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-white">Modbus RTU Serial Port &amp; Slave Configuration</h3>
              <p className="text-xs text-slate-400">Matches Screen 7 (`SENSOR &amp; PORT SETTINGS`) in Banaras.py</p>
            </div>
            <button
              type="button"
              onClick={() => sendCommand('restart')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-medium cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Restart Controller App
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              { key: 'relay_port', label: '16-Ch Relay Port', type: 'text' },
              { key: 'relay_slave_id', label: 'Relay Slave ID', type: 'number' },
              { key: 'relay_baudrate', label: 'Relay Baud Rate', type: 'number' },
              { key: 'serial_port_sensor', label: 'EC/pH Sensor Port', type: 'text' },
              { key: 'sensor_slave_ec', label: 'EC Slave ID', type: 'number' },
              { key: 'sensor_slave_ph', label: 'pH Slave ID', type: 'number' },
              { key: 'climate_sensor_port', label: 'MD02 Climate Port', type: 'text' },
              { key: 'climate_sensor_slave_id', label: 'MD02 Slave ID', type: 'number' },
              { key: 'sensor_baudrate', label: 'Sensors Baud Rate', type: 'number' }
            ].map(item => (
              <div key={item.key}>
                <label className="text-xs font-medium text-slate-400 block mb-1.5">{item.label}</label>
                <input
                  type={item.type}
                  value={systemConfig[item.key] ?? ''}
                  onChange={e => setSystemConfig(prev => ({
                    ...prev,
                    [item.key]: item.type === 'number' ? (parseInt(e.target.value, 10) || 0) : e.target.value
                  }))}
                  className="w-full bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-2 text-white font-mono text-xs outline-none focus:border-cyan-500"
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
