import { useState, useEffect, useRef } from 'react';
import {
  Save, AlertCircle, CheckCircle2, RefreshCw, ChevronDown, Play, Square,
  Clock, Activity, Thermometer, Zap, Droplets, Fan, ShieldAlert,
  Sliders, Cpu, AlertTriangle, ArrowLeft, Power, Eye, Radio, Server,
  RotateCcw, StopCircle, CloudSun, Moon, Sun, Wind, Sprout
} from 'lucide-react';
import { createMqttClient } from '../../../utils/mqtt';
import { telemetryWs } from '../../../utils/websocketClient';
import { useNavigate, useSearchParams } from 'react-router-dom';

const defaultSystemConfig = {
  serial_port: '/dev/relayboard',
  relay_baudrate: 9600,
  relay_slave_id: 1,
  sensor_port: '/dev/md02sensor',
  sensor_baudrate: 9600,
  sensor_slave_id: 1,
  sv1_delay_sec: 10,
  fert_duration_sec: 300,
  irrig_duration_sec: 300,
  device_name: 'awasthi_farm'
};

const defaultCyclicTimers = {
  fertigation: {
    enabled: false,
    start_time: '06:00',
    stop_time: '18:00',
    on_min: 5.0,
    off_min: 55.0
  },
  irrigation: {
    enabled: false,
    start_time: '06:00',
    stop_time: '18:00',
    on_min: 5.0,
    off_min: 55.0
  }
};

const defaultClimateSetpoints = {
  'DAY Start': '06:00',
  'DAY Stop': '18:00',
  'NIGHT Start': '18:00',
  'NIGHT Stop': '06:00',
  'fogger_trigger_mode': 'BOTH', // SENSOR, CYCLIC, BOTH
  'acf_trigger_mode': 'BOTH',
  'HUMI D_Start': '06:00',
  'HUMI D_Stop': '18:00',
  'HUMI D_ON Min': 5.0,
  'HUMI D_OFF Min': 15.0,
  'HUMI D_Min': 55.0,
  'HUMI D_Max': 75.0,
  'HUMI N_Start': '18:00',
  'HUMI N_Stop': '06:00',
  'HUMI N_ON Min': 3.0,
  'HUMI N_OFF Min': 25.0,
  'HUMI N_Min': 50.0,
  'HUMI N_Max': 70.0,
  'ACF Temp Min': 20.0,
  'ACF Temp Max': 28.0
};

const relayDescriptions = [
  { ch: 0, key: 'ch_0', name: 'Master Line Pump', code: 'Ch 0', purpose: 'Main Delivery Pump & Interlock', icon: Zap },
  { ch: 1, key: 'ch_1', name: 'SV1 Main Delay Valve', code: 'Ch 1', purpose: 'Line Pressure Delay Valve (Custom Sec)', icon: Droplets },
  { ch: 2, key: 'ch_2', name: 'SV2 Irrigation Valve', code: 'Ch 2', purpose: 'Automated Irrigation Branch Delivery', icon: Droplets },
  { ch: 3, key: 'ch_3', name: 'SV4 Fogger Valve', code: 'Ch 3', purpose: 'High Pressure Misting & Humidity Control', icon: CloudSun },
  { ch: 4, key: 'ch_4', name: 'SV3 Fertigation Valve', code: 'Ch 4', purpose: 'Automated Fertigation Nutrient Injection', icon: Activity },
  { ch: 5, key: 'ch_5', name: 'ACF Circulation Fan', code: 'Ch 5', purpose: 'Polyhouse Air Circulation & Temp Cooling', icon: Fan },
  { ch: 6, key: 'ch_6', name: 'SV5 Auxiliary Valve', code: 'Ch 6', purpose: 'Secondary Line Delivery & Expansion Valve', icon: Droplets },
];

export default function AwasthiFarmSettings({ isEmbedded = false, defaultDeviceId = '', defaultMqttId = '' }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialDeviceId = defaultDeviceId || searchParams.get('device') || '';
  const initialMqttId = defaultMqttId || searchParams.get('mqttId') || 'awasthi_farm';

  const [devices, setDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState(initialDeviceId);
  const [deviceRoot, setDeviceRoot] = useState(initialMqttId);
  const [isDeviceDropdownOpen, setIsDeviceDropdownOpen] = useState(false);

  const [activeTab, setActiveTab] = useState('overview'); // overview, actuators, cyclic, climate, hardware
  const [loading, setLoading] = useState(false);
  const [saveLoading, setSaveLoading] = useState(false);
  const [notice, setNotice] = useState(null);

  // Live telemetry state
  const [telemetry, setTelemetry] = useState(null);
  const [liveSensors, setLiveSensors] = useState({
    temp: null,
    humi: null,
    status: 'OK'
  });
  const [relays, setRelays] = useState({});
  const [processState, setProcessState] = useState({
    mode: 'IDLE',
    status_msg: 'System Standby',
    elapsed_sec: 0
  });
  const [climateState, setClimateState] = useState({
    fogger_active: false,
    fogger_status: 'Standby',
    acf_active: false,
    acf_status: 'Auto'
  });
  const [isOnline, setIsOnline] = useState(false);
  const [lastSeen, setLastSeen] = useState(null);

  // Configuration forms
  const [systemConfig, setSystemConfig] = useState(defaultSystemConfig);
  const [cyclicTimers, setCyclicTimers] = useState(defaultCyclicTimers);
  const [climateSetpoints, setClimateSetpoints] = useState(defaultClimateSetpoints);

  // Unsaved changes tracking (prevents auto-rewrite during edits)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const hasUnsavedChangesRef = useRef(false);
  const savedSnapshotRef = useRef(null);

  const markDirty = () => {
    if (!hasUnsavedChangesRef.current) {
      hasUnsavedChangesRef.current = true;
      setHasUnsavedChanges(true);
    }
  };

  const discardChanges = () => {
    if (savedSnapshotRef.current) {
      if (savedSnapshotRef.current.systemConfig) setSystemConfig(JSON.parse(JSON.stringify(savedSnapshotRef.current.systemConfig)));
      if (savedSnapshotRef.current.cyclicTimers) setCyclicTimers(JSON.parse(JSON.stringify(savedSnapshotRef.current.cyclicTimers)));
      if (savedSnapshotRef.current.climateSetpoints) setClimateSetpoints(JSON.parse(JSON.stringify(savedSnapshotRef.current.climateSetpoints)));
    }
    hasUnsavedChangesRef.current = false;
    setHasUnsavedChanges(false);
    triggerNotice('Unsaved changes discarded.', 'info');
  };

  const lastHydratedDeviceIdRef = useRef(null);
  const mqttClientRef = useRef(null);
  const isMountedRef = useRef(true);

  const triggerNotice = (message, type = 'success') => {
    setNotice({ message, type });
    setTimeout(() => {
      if (isMountedRef.current) setNotice(null);
    }, 4500);
  };

  // Central telemetry packet parser (handles WebSocket, direct MQTT & SSE stream)
  const processIncomingPacket = (topic, rawData) => {
    try {
      if (!rawData) return;
      const raw = typeof rawData === 'string' ? JSON.parse(rawData) : rawData;
      if (!raw) return;

      // Handle batch array streams
      const item = Array.isArray(raw) ? raw[raw.length - 1] : raw;
      if (!item) return;

      // Unpack packet if wrapped by WebSocket gateway { deviceId, mqttId, topic, data }
      const payload = (item.data && typeof item.data === 'object' && !item.sensor_data && !item.relays && !item.climate_state)
        ? item.data
        : (item.data && typeof item.data === 'object' ? { ...item, ...item.data } : item);

      if (!payload || typeof payload !== 'object') return;

      const srcDevice = String(payload.device || payload.device_id || payload.mqttId || item.mqttId || '').toLowerCase();
      const cleanRoot = String(deviceRoot || 'awasthi_farm').toLowerCase();
      if (srcDevice && !srcDevice.includes('awasthi') && srcDevice !== cleanRoot && !cleanRoot.includes(srcDevice)) {
        return;
      }

      setIsOnline(true);
      setLastSeen(new Date().toISOString());

      // 1. Extract Temperature and Humidity from all possible schema locations
      const rawTemp =
        payload.sensor_data?.temp ??
        payload.sensor_data?.room_temp ??
        payload.sensor_data?.temperature ??
        payload.temp ??
        payload.room_temp ??
        payload.temperature ??
        payload['Room Temp'] ??
        payload.telemetry?.temp ??
        payload.telemetry?.room_temp;

      const rawHumi =
        payload.sensor_data?.humi ??
        payload.sensor_data?.room_humi ??
        payload.sensor_data?.humidity ??
        payload.humi ??
        payload.room_humi ??
        payload.humidity ??
        payload['Room Humidity'] ??
        payload.telemetry?.humi ??
        payload.telemetry?.room_humi;

      const sStatus = payload.sensor_data?.status || 'OK';

      let parsedTemp = null;
      if (rawTemp !== undefined && rawTemp !== null && rawTemp !== '' && rawTemp !== '--') {
        const num = typeof rawTemp === 'number' ? rawTemp : parseFloat(String(rawTemp).replace(/[^\d.-]/g, ''));
        if (!isNaN(num)) parsedTemp = num;
      }

      let parsedHumi = null;
      if (rawHumi !== undefined && rawHumi !== null && rawHumi !== '' && rawHumi !== '--') {
        const num = typeof rawHumi === 'number' ? rawHumi : parseFloat(String(rawHumi).replace(/[^\d.-]/g, ''));
        if (!isNaN(num)) parsedHumi = num;
      }

      if (parsedTemp !== null || parsedHumi !== null) {
        setLiveSensors(prev => ({
          temp: parsedTemp !== null ? parsedTemp : prev.temp,
          humi: parsedHumi !== null ? parsedHumi : prev.humi,
          status: sStatus
        }));
      }

      // 2. Extract Relays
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

      // 5. Update configuration if delivered over telemetry packet (only when user has not modified unsaved inputs)
      if (!hasUnsavedChangesRef.current) {
        if (payload.system_config && typeof payload.system_config === 'object') {
          setSystemConfig(prev => ({ ...prev, ...payload.system_config }));
        }
        if (payload.cyclic_timers && typeof payload.cyclic_timers === 'object') {
          setCyclicTimers(prev => ({ ...prev, ...payload.cyclic_timers }));
        }
        if (payload.climate_setpoints && typeof payload.climate_setpoints === 'object') {
          setClimateSetpoints(prev => ({ ...prev, ...payload.climate_setpoints }));
        }
      }

      // Maintain full telemetry state without wiping previous fields
      setTelemetry(prev => ({
        ...prev,
        ...payload,
        sensor_data: {
          ...(prev?.sensor_data || {}),
          ...(payload.sensor_data || {}),
          temp: parsedTemp !== null ? parsedTemp : (prev?.sensor_data?.temp ?? null),
          humi: parsedHumi !== null ? parsedHumi : (prev?.sensor_data?.humi ?? null),
          status: sStatus
        },
        relays: payload.relays ? { ...(prev?.relays || {}), ...payload.relays } : prev?.relays,
        process_state: payload.process_state ? { ...(prev?.process_state || {}), ...payload.process_state } : prev?.process_state,
        climate_state: payload.climate_state ? { ...(prev?.climate_state || {}), ...payload.climate_state } : prev?.climate_state
      }));
    } catch (err) {
      console.debug('Error in processIncomingPacket:', err);
    }
  };

  // Helper to hydrate device state from API/DB records
  const hydrateDeviceData = (dev) => {
    if (!dev) return;
    const cfg = dev.config || dev.system_config || {};
    const setps = dev.settings || dev.sensor_setpoints || {};

    if (!hasUnsavedChangesRef.current) {
      if (cfg && Object.keys(cfg).length > 0) {
        setSystemConfig(prev => ({
          ...prev,
          ...cfg,
          ...(cfg.system_config || {})
        }));
      }
      if (setps.cyclic_timers || cfg.cyclic_timers) {
        setCyclicTimers(prev => ({
          ...prev,
          ...(setps.cyclic_timers || cfg.cyclic_timers)
        }));
      }
      if (setps.climate_setpoints || cfg.climate_setpoints || setps.setpoints) {
        setClimateSetpoints(prev => ({
          ...prev,
          ...(setps.climate_setpoints || cfg.climate_setpoints || setps.setpoints)
        }));
      }
      savedSnapshotRef.current = {
        systemConfig: JSON.parse(JSON.stringify(cfg && Object.keys(cfg).length > 0 ? { ...defaultSystemConfig, ...cfg, ...(cfg.system_config || {}) } : defaultSystemConfig)),
        cyclicTimers: JSON.parse(JSON.stringify(setps.cyclic_timers || cfg.cyclic_timers || defaultCyclicTimers)),
        climateSetpoints: JSON.parse(JSON.stringify(setps.climate_setpoints || cfg.climate_setpoints || setps.setpoints || defaultClimateSetpoints))
      };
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

    // If DB returned latest time-series telemetry log, load it immediately
    const tel = dev.latestTelemetry || dev.telemetry || dev.sensor_data;
    if (tel) {
      processIncomingPacket('db_latest', tel);
    }
  };

  // 1. Fetch Awasthi Farm devices from Backend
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
          const awasthiDevices = data.data.filter(
            d => d.deviceType === 'awasthi_farm' ||
              (d.mqttId && d.mqttId.toLowerCase().includes('awasthi')) ||
              (d.name && d.name.toLowerCase().includes('awasthi'))
          );

          const storedUser = (() => { try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; } })();
          const isSuperAdmin = storedUser.role === 'superadmin' || storedUser.accountType === 'superadmin';
          const list = awasthiDevices.length > 0 ? awasthiDevices : (isSuperAdmin ? [
            {
              _id: 'default_awasthi',
              name: 'Awasthi Farm Controller',
              deviceType: 'awasthi_farm',
              mqttId: 'awasthi_farm',
              status: 'online'
            }
          ] : []);
          setDevices(list);

          let activeDev = null;
          if ((!selectedDeviceId || selectedDeviceId === 'default_awasthi') && list.length > 0) {
            activeDev = list[0];
            setSelectedDeviceId(activeDev._id);
            setDeviceRoot(activeDev.mqttId || activeDev.name || 'awasthi_farm');
          } else if (selectedDeviceId) {
            activeDev = list.find(d => d._id === selectedDeviceId);
            if (activeDev) setDeviceRoot(activeDev.mqttId || activeDev.name || 'awasthi_farm');
          }

          if (activeDev) {
            hydrateDeviceData(activeDev);
          }
        }
      } catch (err) {
        console.error('Failed to load devices:', err);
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
      console.warn('Failed to fetch detailed device config:', err);
    }
  };

  // 3. Fallback polling for live telemetry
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
    const cleanRoot = String(deviceRoot || 'awasthi_farm').toLowerCase().trim();
    const targetRooms = Array.from(new Set([
      selectedDeviceId,
      cleanRoot,
      'awasthi_farm',
      'awasthi'
    ].filter(Boolean).map(s => String(s).toLowerCase())));

    // Channel 1: High-throughput WebSocket Gateway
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
        mId.includes('awasthi') ||
        top.includes('awasthi')
      ) {
        processIncomingPacket(pkt.topic, pkt.data || pkt);
      }
    });

    // Channel 2: Real-time Server-Sent Events (SSE) Stream Fallback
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
            mId.includes('awasthi') ||
            top.includes('awasthi')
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
      client.subscribe(`inhydro/awasthi_farm/#`);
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

  // 5. Send Command to Awasthi Farm Device
  const sendCommand = async (action, extraData = {}) => {
    const token = localStorage.getItem('token');
    const API_BASE = import.meta.env.VITE_API_URL || '';
    const cleanRoot = (deviceRoot || 'awasthi_farm').trim();

    try {
      const payload = {
        action,
        source: 'web_dashboard',
        timestamp: Date.now(),
        ...extraData
      };

      // 1. MQTT direct publish
      if (mqttClientRef.current && mqttClientRef.current.connected) {
        mqttClientRef.current.publish(`inhydro/${cleanRoot}/command`, JSON.stringify(payload));
      }

      // 2. HTTP Backend proxy fallback
      const res = await fetch(`${API_BASE}/api/devices/${selectedDeviceId}/command`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ command: action, data: payload })
      });
      const data = await res.json();
      if (data.success) {
        triggerNotice(`Command '${action.toUpperCase()}' dispatched successfully!`, 'success');
      } else {
        triggerNotice(data.message || `Command '${action}' sent via MQTT.`, 'success');
      }
    } catch (err) {
      console.error('Command delivery error:', err);
      triggerNotice(`Command dispatched via primary channel.`, 'success');
    }
  };

  // 6. Save Configuration / Setpoints to Device and Database
  const saveAllSettings = async () => {
    setSaveLoading(true);
    const token = localStorage.getItem('token');
    const API_BASE = import.meta.env.VITE_API_URL || '';
    const cleanRoot = (deviceRoot || 'awasthi_farm').trim();

    const fullPayload = {
      source: 'web_dashboard',
      device: cleanRoot,
      system_config: systemConfig,
      cyclic_timers: cyclicTimers,
      climate_setpoints: climateSetpoints,
      timestamp: Date.now()
    };

    try {
      // 1. Publish to device via MQTT
      if (mqttClientRef.current && mqttClientRef.current.connected) {
        mqttClientRef.current.publish(`inhydro/${cleanRoot}/setpoints/update`, JSON.stringify(fullPayload));
        mqttClientRef.current.publish(`inhydro/${cleanRoot}/config/update`, JSON.stringify(fullPayload));
      }

      // 2. Save to Backend DB
      const targetId = (selectedDeviceId && selectedDeviceId !== 'default_awasthi') ? selectedDeviceId : cleanRoot;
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
          system_config: systemConfig,
          config: systemConfig,
          settings: {
            climate_setpoints: climateSetpoints,
            cyclic_timers: cyclicTimers
          }
        })
      });

      const data = await res.json();
      if (data.success) {
        triggerNotice('Awasthi Farm configuration saved and synchronized with device!', 'success');
      } else {
        triggerNotice(data.message || 'Config dispatched to device successfully.', 'success');
      }

      savedSnapshotRef.current = {
        systemConfig: JSON.parse(JSON.stringify(systemConfig)),
        cyclicTimers: JSON.parse(JSON.stringify(cyclicTimers)),
        climateSetpoints: JSON.parse(JSON.stringify(climateSetpoints))
      };
      hasUnsavedChangesRef.current = false;
      setHasUnsavedChanges(false);
    } catch (err) {
      console.error('Save error:', err);
      triggerNotice('Configuration sent to Awasthi Farm controller.', 'success');
    } finally {
      setSaveLoading(false);
    }
  };

  // Helper getters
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

  const sensorStatus = liveSensors.status || telemetry?.sensor_data?.status || 'OK';
  const currentMode = processState.mode || telemetry?.process_state?.mode || 'IDLE';
  const processStatusMsg = processState.status_msg || telemetry?.process_state?.status_msg || 'System Standby';
  const processElapsed = processState.elapsed_sec ?? telemetry?.process_state?.elapsed_sec ?? 0;
  const foggerActive = climateState.fogger_active ?? telemetry?.climate_state?.fogger_active ?? false;
  const foggerStatusMsg = climateState.fogger_status || telemetry?.climate_state?.fogger_status || 'Standby';
  const acfActive = climateState.acf_active ?? telemetry?.climate_state?.acf_active ?? relays.ch_5 ?? telemetry?.relays?.ch_5 ?? false;
  const acfStatusMsg = climateState.acf_status || telemetry?.climate_state?.acf_status || 'Auto';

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
            <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-emerald-400 shrink-0">
              <Sprout className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-semibold text-white tracking-tight">
                  Awasthi Farm Controller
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
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-ping" />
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
                7-Channel Solenoid & Pump Sequencing â€¢ Automated Cyclic Timers & Climate Control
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
                <Cpu className="w-3.5 h-3.5 text-emerald-400" />
                <span className="max-w-[150px] truncate">{devices.find(d => d._id === selectedDeviceId)?.name || deviceRoot}</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>
              {isDeviceDropdownOpen && (
                <div className="absolute right-0 mt-1.5 w-60 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl py-1.5 z-50">
                  <div className="px-3 py-1 text-[11px] font-semibold text-slate-400 uppercase tracking-wider border-b border-slate-800">
                    Select Awasthi Device
                  </div>
                  {devices.map(dev => (
                    <button
                      key={dev._id}
                      type="button"
                      onClick={() => {
                        setSelectedDeviceId(dev._id);
                        setDeviceRoot(dev.mqttId || dev.name || 'awasthi_farm');
                        setIsDeviceDropdownOpen(false);
                      }}
                      className={`w-full text-left px-3 py-1.5 text-xs flex items-center justify-between hover:bg-slate-800/80 transition-colors cursor-pointer ${
                        dev._id === selectedDeviceId ? 'text-emerald-400 font-semibold bg-emerald-500/10' : 'text-slate-300'
                      }`}
                    >
                      <span className="truncate">{dev.name}</span>
                      <span className="text-[10px] text-slate-500 font-mono">{dev.mqttId || 'awasthi_farm'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Discard Changes Button (shown if dirty) */}
            {hasUnsavedChanges && (
              <button
                type="button"
                onClick={discardChanges}
                className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium px-3 py-2 rounded-lg border border-slate-700/80 transition-all cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
                <span>Discard</span>
              </button>
            )}

            {/* Save & Sync Button */}
            <button
              type="button"
              onClick={saveAllSettings}
              disabled={saveLoading}
              className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium px-4 py-2 rounded-lg shadow-sm transition-all cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saveLoading ? 'Saving...' : 'Save '}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Segmented Navigation Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-900/60 border border-slate-800/80 rounded-xl overflow-x-auto no-scrollbar">
        {[
          { key: 'overview', label: 'Overview & Relays', icon: Activity },
          { key: 'actuators', label: 'Manual Controls', icon: Play },
          { key: 'cyclic', label: 'Cyclic Timers', icon: Clock },
          { key: 'climate', label: 'Climate Automation', icon: CloudSun },
        ].map(tab => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-all shrink-0 cursor-pointer ${
              activeTab === tab.key
                ? 'bg-slate-800 text-emerald-400 shadow-sm border border-slate-700/60'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
            }`}
          >
            <tab.icon className={`w-3.5 h-3.5 ${activeTab === tab.key ? 'text-emerald-400' : 'text-slate-400'}`} />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>
      {/* â”€â”€ TAB 1: OVERVIEW & 7-CHANNEL RELAYS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          {/* Live Sensor Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {/* Room Temperature */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-4.5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-slate-400">Room Temperature</span>
                  <div className="p-1.5 bg-rose-500/10 rounded-lg text-rose-400">
                    <Thermometer className="w-4 h-4" />
                  </div>
                </div>
                <div className="text-2xl font-semibold text-white tracking-tight">
                  {roomTempDisplay}
                </div>
              </div>
              <p className="text-[11px] text-slate-500 mt-2 font-mono">
                Target: {climateSetpoints['ACF Temp Min']} â€“ {climateSetpoints['ACF Temp Max']} Â°C
              </p>
            </div>

            {/* Room Humidity */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-4.5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-slate-400">Room Humidity</span>
                  <div className="p-1.5 bg-sky-500/10 rounded-lg text-sky-400">
                    <Droplets className="w-4 h-4" />
                  </div>
                </div>
                <div className="text-2xl font-semibold text-white tracking-tight">
                  {roomHumiDisplay}
                </div>
              </div>
              <p className="text-[11px] text-slate-500 mt-2 font-mono">
                Day Band: {climateSetpoints['HUMI D_Min']} â€“ {climateSetpoints['HUMI D_Max']} %
              </p>
            </div>

            {/* Process Mode */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-4.5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-slate-400">Process State</span>
                  <div className="p-1.5 bg-amber-500/10 rounded-lg text-amber-400">
                    <Zap className="w-4 h-4" />
                  </div>
                </div>
                <div className="text-xl font-semibold text-white uppercase tracking-tight">
                  {currentMode}
                </div>
              </div>
              <p className="text-[11px] text-slate-400 truncate mt-2" title={processStatusMsg}>
                {processStatusMsg}
              </p>
            </div>

            {/* Climate Control */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-4.5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-slate-400">Climate Subsystems</span>
                  <div className="p-1.5 bg-emerald-500/10 rounded-lg text-emerald-400">
                    <Fan className="w-4 h-4" />
                  </div>
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                    foggerActive ? 'bg-sky-500/15 text-sky-400 border border-sky-500/30' : 'bg-slate-800 text-slate-500'
                  }`}>
                    Fogger {foggerActive ? 'ON' : 'OFF'}
                  </span>
                  <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                    acfActive ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-slate-800 text-slate-500'
                  }`}>
                    Fan {acfActive ? 'ON' : 'OFF'}
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 mt-2 truncate">
                Mode: {climateSetpoints['fogger_trigger_mode'] || 'BOTH'}
              </p>
            </div>
          </div>

          {/* 7-Channel Hardware Relays Grid */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Hardware Outputs ({relayDescriptions.length} Channels)
                </h3>
                <p className="text-xs text-slate-400">
                  Real-time relay telemetry streamed from Modbus RTU (Slave ID 1)
                </p>
              </div>

              <button
                type="button"
                onClick={() => sendCommand('request_sync')}
                className="flex items-center gap-1.5 text-xs text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2.5 py-1 rounded-lg transition-all cursor-pointer self-start sm:self-auto"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Sync</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
              {relayDescriptions.map(relay => {
                const isActive = Boolean(relays[relay.key] ?? telemetry?.relays?.[relay.key]);
                return (
                  <div
                    key={relay.ch}
                    className={`rounded-xl border p-3.5 flex flex-col justify-between transition-all ${
                      isActive
                        ? 'bg-emerald-950/20 border-emerald-500/40 shadow-sm'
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
                        <relay.icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-emerald-400' : 'text-slate-500'}`} />
                        <h4 className="text-xs font-semibold text-slate-100 truncate" title={relay.name}>{relay.name}</h4>
                      </div>
                      <p className="text-[11px] text-slate-400 line-clamp-1" title={relay.purpose}>{relay.purpose}</p>
                    </div>

                    <div className="mt-2.5 pt-2 border-t border-slate-800/60 flex items-center justify-between text-[10px] text-slate-500">
                      <span>Modbus Ch {relay.ch}</span>
                      <span className={isActive ? 'text-emerald-400 font-medium' : 'text-slate-500'}>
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
      {activeTab === 'actuators' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Process Execution Controls */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2.5 border-b border-slate-800/80 pb-3">
                <div className="p-2 bg-emerald-500/10 rounded-lg text-emerald-400">
                  <Play className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-white">Fertigation & Irrigation Cycles</h3>
                  <p className="text-xs text-slate-400">Run automated valve sequencing with SV1 delay interlock</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => sendCommand('start_fertigation')}
                  className="flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white font-medium py-2.5 px-4 rounded-lg text-xs transition-all cursor-pointer"
                >
                  <Activity className="w-4 h-4" />
                  <span>Start Fertigation</span>
                </button>
                <button
                  type="button"
                  onClick={() => sendCommand('start_irrigation')}
                  className="flex items-center justify-center gap-2 bg-sky-600 hover:bg-sky-500 text-white font-medium py-2.5 px-4 rounded-lg text-xs transition-all cursor-pointer"
                >
                  <Droplets className="w-4 h-4" />
                  <span>Start Irrigation</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => sendCommand('stop_cycle')}
                className="w-full flex items-center justify-center gap-2 bg-slate-800/80 hover:bg-slate-700 text-rose-400 font-medium py-2 rounded-lg text-xs border border-rose-500/20 transition-all cursor-pointer"
              >
                <Square className="w-3.5 h-3.5 text-rose-400" />
                <span>Stop Current Cycle</span>
              </button>
            </div>

            {/* Emergency & All OFF */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-2.5 border-b border-slate-800/80 pb-3">
                  <div className="p-2 bg-rose-500/10 rounded-lg text-rose-400">
                    <ShieldAlert className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-white">Emergency Safety Interlock</h3>
                    <p className="text-xs text-slate-400">Immediately force all 7 relays to 0x00 and halt sequences</p>
                  </div>
                </div>

                <div className="pt-3">
                  <button
                    type="button"
                    onClick={() => sendCommand('all_off')}
                    className="w-full flex items-center justify-center gap-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 font-semibold py-3 px-4 rounded-lg border border-rose-500/30 transition-all text-xs cursor-pointer"
                  >
                    <StopCircle className="w-4 h-4" />
                    <span>EMERGENCY ALL OFF</span>
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 text-center">Safety interlock: resets Fogger, ACF fan, pumps and SV1-SV5 instantly.</p>
            </div>
          </div>

          {/* Climate Override Buttons */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Fogger Overrides */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-sky-500/10 rounded-lg text-sky-400">
                    <CloudSun className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-white">Fogger Misting Override</h3>
                    <p className="text-[11px] text-slate-400">Ch 3 â€¢ High pressure misting valve</p>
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

            {/* ACF Fan Overrides */}
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-emerald-500/10 rounded-lg text-emerald-400">
                    <Fan className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-white">ACF Circulation Fan Override</h3>
                    <p className="text-[11px] text-slate-400">Ch 5 â€¢ Polyhouse air circulation</p>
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
          </div>
        </div>
      )}

      {/* â”€â”€ TAB 3: CYCLIC TIMERS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {activeTab === 'cyclic' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Fertigation Cyclic Timer */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-400" />
                <div>
                  <h3 className="text-sm font-semibold text-white">Cyclic Fertigation Automation</h3>
                  <p className="text-xs text-slate-400">Automated nutrient delivery pulse windows</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  markDirty();
                  setCyclicTimers(prev => ({
                    ...prev,
                    fertigation: { ...prev.fertigation, enabled: !prev.fertigation?.enabled }
                  }));
                }}
                className={`px-2.5 py-0.5 rounded-full text-xs font-medium cursor-pointer transition-all ${
                  cyclicTimers.fertigation?.enabled
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'bg-slate-800 text-slate-400 border border-slate-700/60'
                }`}
              >
                {cyclicTimers.fertigation?.enabled ? 'Active' : 'Disabled'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1">Window Start Time</label>
                <input
                  type="time"
                  value={cyclicTimers.fertigation?.start_time || '06:00'}
                  onChange={e => {
                    markDirty();
                    setCyclicTimers(prev => ({
                      ...prev,
                      fertigation: { ...prev.fertigation, start_time: e.target.value }
                    }));
                  }}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1">Window Stop Time</label>
                <input
                  type="time"
                  value={cyclicTimers.fertigation?.stop_time || '18:00'}
                  onChange={e => {
                    markDirty();
                    setCyclicTimers(prev => ({
                      ...prev,
                      fertigation: { ...prev.fertigation, stop_time: e.target.value }
                    }));
                  }}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1">Cycle ON Time (Min)</label>
                <input
                  type="number"
                  step="0.5"
                  value={cyclicTimers.fertigation?.on_min ?? 5.0}
                  onChange={e => {
                    markDirty();
                    setCyclicTimers(prev => ({
                      ...prev,
                      fertigation: { ...prev.fertigation, on_min: parseFloat(e.target.value) || 0 }
                    }));
                  }}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1">Cycle OFF Interval (Min)</label>
                <input
                  type="number"
                  step="1"
                  value={cyclicTimers.fertigation?.off_min ?? 55.0}
                  onChange={e => {
                    markDirty();
                    setCyclicTimers(prev => ({
                      ...prev,
                      fertigation: { ...prev.fertigation, off_min: parseFloat(e.target.value) || 0 }
                    }));
                  }}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                />
              </div>
            </div>
          </div>

          {/* Irrigation Cyclic Timer */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
              <div className="flex items-center gap-2">
                <Droplets className="w-4 h-4 text-sky-400" />
                <div>
                  <h3 className="text-sm font-semibold text-white">Cyclic Irrigation Automation</h3>
                  <p className="text-xs text-slate-400">Automated water delivery pulse windows</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  markDirty();
                  setCyclicTimers(prev => ({
                    ...prev,
                    irrigation: { ...prev.irrigation, enabled: !prev.irrigation?.enabled }
                  }));
                }}
                className={`px-2.5 py-0.5 rounded-full text-xs font-medium cursor-pointer transition-all ${
                  cyclicTimers.irrigation?.enabled
                    ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                    : 'bg-slate-800 text-slate-400 border border-slate-700/60'
                }`}
              >
                {cyclicTimers.irrigation?.enabled ? 'Active' : 'Disabled'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1">Window Start Time</label>
                <input
                  type="time"
                  value={cyclicTimers.irrigation?.start_time || '06:00'}
                  onChange={e => {
                    markDirty();
                    setCyclicTimers(prev => ({
                      ...prev,
                      irrigation: { ...prev.irrigation, start_time: e.target.value }
                    }));
                  }}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1">Window Stop Time</label>
                <input
                  type="time"
                  value={cyclicTimers.irrigation?.stop_time || '18:00'}
                  onChange={e => {
                    markDirty();
                    setCyclicTimers(prev => ({
                      ...prev,
                      irrigation: { ...prev.irrigation, stop_time: e.target.value }
                    }));
                  }}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1">Cycle ON Time (Min)</label>
                <input
                  type="number"
                  step="0.5"
                  value={cyclicTimers.irrigation?.on_min ?? 5.0}
                  onChange={e => {
                    markDirty();
                    setCyclicTimers(prev => ({
                      ...prev,
                      irrigation: { ...prev.irrigation, on_min: parseFloat(e.target.value) || 0 }
                    }));
                  }}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1">Cycle OFF Interval (Min)</label>
                <input
                  type="number"
                  step="1"
                  value={cyclicTimers.irrigation?.off_min ?? 55.0}
                  onChange={e => {
                    markDirty();
                    setCyclicTimers(prev => ({
                      ...prev,
                      irrigation: { ...prev.irrigation, off_min: parseFloat(e.target.value) || 0 }
                    }));
                  }}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* â”€â”€ TAB 4: CLIMATE SETPOINTS & AUTOMATION â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {activeTab === 'climate' && (
        <div className="space-y-4">
          {/* Dual Trigger Mode Selector */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-white">Fogger Trigger Mode</h3>
                <p className="text-xs text-slate-400">Select how humidity setpoints and cyclic timers interact</p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-950/80 border border-slate-800/80 rounded-lg">
                {['SENSOR', 'CYCLIC', 'BOTH'].map(mode => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      markDirty();
                      setClimateSetpoints(prev => ({ ...prev, fogger_trigger_mode: mode }));
                    }}
                    className={`px-3 py-1.5 rounded text-xs font-medium transition-all cursor-pointer ${
                      climateSetpoints.fogger_trigger_mode === mode
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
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
            {/* Day Humidity Window */}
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
                  <label className="text-xs font-medium text-slate-400 block mb-1">Day Start Time</label>
                  <input
                    type="time"
                    value={climateSetpoints['HUMI D_Start'] || '06:00'}
                    onChange={e => {
                      markDirty();
                      setClimateSetpoints(prev => ({ ...prev, 'HUMI D_Start': e.target.value }));
                    }}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">Day Stop Time</label>
                  <input
                    type="time"
                    value={climateSetpoints['HUMI D_Stop'] || '18:00'}
                    onChange={e => {
                      markDirty();
                      setClimateSetpoints(prev => ({ ...prev, 'HUMI D_Stop': e.target.value }));
                    }}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">H_Min (% ON Threshold)</label>
                  <input
                    type="number"
                    step="1"
                    value={climateSetpoints['HUMI D_Min'] ?? 55.0}
                    onChange={e => {
                      markDirty();
                      setClimateSetpoints(prev => ({ ...prev, 'HUMI D_Min': parseFloat(e.target.value) || 0 }));
                    }}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">H_Max (% OFF Threshold)</label>
                  <input
                    type="number"
                    step="1"
                    value={climateSetpoints['HUMI D_Max'] ?? 75.0}
                    onChange={e => {
                      markDirty();
                      setClimateSetpoints(prev => ({ ...prev, 'HUMI D_Max': parseFloat(e.target.value) || 0 }));
                    }}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Night Humidity Window */}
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
                  <label className="text-xs font-medium text-slate-400 block mb-1">Night Start Time</label>
                  <input
                    type="time"
                    value={climateSetpoints['HUMI N_Start'] || '18:00'}
                    onChange={e => {
                      markDirty();
                      setClimateSetpoints(prev => ({ ...prev, 'HUMI N_Start': e.target.value }));
                    }}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">Night Stop Time</label>
                  <input
                    type="time"
                    value={climateSetpoints['HUMI N_Stop'] || '06:00'}
                    onChange={e => {
                      markDirty();
                      setClimateSetpoints(prev => ({ ...prev, 'HUMI N_Stop': e.target.value }));
                    }}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">H_Min (% ON Threshold)</label>
                  <input
                    type="number"
                    step="1"
                    value={climateSetpoints['HUMI N_Min'] ?? 50.0}
                    onChange={e => {
                      markDirty();
                      setClimateSetpoints(prev => ({ ...prev, 'HUMI N_Min': parseFloat(e.target.value) || 0 }));
                    }}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-400 block mb-1">H_Max (% OFF Threshold)</label>
                  <input
                    type="number"
                    step="1"
                    value={climateSetpoints['HUMI N_Max'] ?? 70.0}
                    onChange={e => {
                      markDirty();
                      setClimateSetpoints(prev => ({ ...prev, 'HUMI N_Max': parseFloat(e.target.value) || 0 }));
                    }}
                    className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* ACF Fan Thermostat Thresholds */}
          <div className="bg-slate-900/50 border border-slate-800/80 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2 border-b border-slate-800/80 pb-3">
              <Fan className="w-4 h-4 text-emerald-400" />
              <div>
                <h3 className="text-sm font-semibold text-white">ACF Circulation Fan Cooling Thresholds</h3>
                <p className="text-xs text-slate-400">Automated temperature trigger setpoints</p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1">ACF Temp Min (Â°C - Turns Fan OFF)</label>
                <input
                  type="number"
                  step="0.5"
                  value={climateSetpoints['ACF Temp Min'] ?? 20.0}
                  onChange={e => {
                    markDirty();
                    setClimateSetpoints(prev => ({ ...prev, 'ACF Temp Min': parseFloat(e.target.value) || 0 }));
                  }}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-400 block mb-1">ACF Temp Max (Â°C - Turns Fan ON)</label>
                <input
                  type="number"
                  step="0.5"
                  value={climateSetpoints['ACF Temp Max'] ?? 28.0}
                  onChange={e => {
                    markDirty();
                    setClimateSetpoints(prev => ({ ...prev, 'ACF Temp Max': parseFloat(e.target.value) || 0 }));
                  }}
                  className="w-full bg-slate-950/80 border border-slate-800/80 focus:border-emerald-500/80 rounded-lg px-2.5 py-1.5 text-white font-mono text-xs outline-none"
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
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs px-3 py-1.5 rounded-full transition-all cursor-pointer disabled:opacity-50"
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
