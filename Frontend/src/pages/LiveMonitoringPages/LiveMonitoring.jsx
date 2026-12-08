import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Cpu } from 'lucide-react';
import { SkeletonCard } from '../../components/Skeleton';
import DeviceErrorBoundary from './components/shared/DeviceErrorBoundary';
import { getDeviceMonitorCategory } from './components/shared/telemetryUtils';

import OfficeControlMonitor from './components/OfficeControlMonitor';
import ControllingMonitor from './components/ControllingMonitor';
import PolyhouseMonitor from './components/PolyhouseMonitor';
import ColdStorageMonitor from './components/ColdStorageMonitor';
import FertigationMonitor from './components/FertigationMonitor';
import BanarasMonitor from './components/BanarasMonitor';
import Rp4iotMonitor from './components/Rp4iotMonitor';
import AwasthiFarmMonitor from './components/AwasthiFarmMonitor';
import ReetikaFarmMonitor from './components/ReetikaFarmMonitor';
import AlmoraMonitor from './components/AlmoraMonitor';
import MonitMonitor from './components/MonitMonitor';
import StandardDeviceMonitor from './components/StandardDeviceMonitor';

const MONITOR_COMPONENTS = {
  office_control: OfficeControlMonitor,
  controlling: ControllingMonitor,
  itc_polyhouse: PolyhouseMonitor,
  cold_storage: ColdStorageMonitor,
  fertigation: FertigationMonitor,
  banaras: BanarasMonitor,
  rp4iot: Rp4iotMonitor,
  awasthi_farm: AwasthiFarmMonitor,
  reetika_farm: ReetikaFarmMonitor,
  almora: AlmoraMonitor,
  monit: MonitMonitor,
  standard: StandardDeviceMonitor,
};

const readInitialDevices = () => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = sessionStorage.getItem('devices_cache');
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const LiveMonitoring = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryParamDevice = searchParams.get('device') || '';

  const [initialDevices] = useState(readInitialDevices);
  const initialSelectedId =
    queryParamDevice || (initialDevices.length > 0 ? initialDevices[0]._id : '');

  const [allDevices, setAllDevices] = useState(initialDevices);
  const [selectedDeviceId, setSelectedDeviceId] = useState(initialSelectedId);
  const [initLoading, setInitLoading] = useState(initialDevices.length === 0);

  const selectedDeviceIdRef = useRef(selectedDeviceId);

  useEffect(() => {
    selectedDeviceIdRef.current = selectedDeviceId;
  }, [selectedDeviceId]);

  const token = localStorage.getItem('token');
  const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

  // Sync URL query param if user navigates directly with ?device=...
  useEffect(() => {
    if (queryParamDevice && queryParamDevice !== selectedDeviceIdRef.current) {
      setSelectedDeviceId(queryParamDevice);
    }
  }, [queryParamDevice]);

  // Fetch assigned devices once on mount / auth change
  useEffect(() => {
    let isMounted = true;
    const controller = new AbortController();

    const fetchDevices = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/devices`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: controller.signal,
        });
        const data = await res.json();
        if (data.success && isMounted) {
          const list = Array.isArray(data.data) ? data.data : [];
          setAllDevices(list);
          try {
            sessionStorage.setItem('devices_cache', JSON.stringify(list));
          } catch {
            // Ignore storage quota errors
          }
          if (!selectedDeviceIdRef.current && list.length > 0) {
            const firstConfigured = list.find((d) => d.mqttId) || list[0];
            if (firstConfigured) {
              setSelectedDeviceId(firstConfigured._id);
              setSearchParams({ device: firstConfigured._id });
            }
          }
        }
      } catch (err) {
        if (err?.name !== 'AbortError') {
          console.error('Failed to fetch devices', err);
        }
      } finally {
        if (isMounted) setInitLoading(false);
      }
    };

    fetchDevices();
    return () => {
      isMounted = false;
      controller.abort();
    };
  }, [token, API_BASE, setSearchParams]);

  const handleDeviceChange = useCallback(
    (newId) => {
      setSelectedDeviceId(newId);
      setSearchParams({ device: newId });
    },
    [setSearchParams]
  );

  const deviceMeta = useMemo(() => {
    if (allDevices.length === 0) return null;
    return (
      allDevices.find((d) => d._id === selectedDeviceId || d.id === selectedDeviceId) ||
      allDevices[0]
    );
  }, [allDevices, selectedDeviceId]);

  const activeId = deviceMeta?._id || selectedDeviceId;
  const monitorCategory = useMemo(() => getDeviceMonitorCategory(deviceMeta), [deviceMeta]);
  const ActiveMonitorComponent = MONITOR_COMPONENTS[monitorCategory] || StandardDeviceMonitor;

  if (initLoading) {
    return (
      <div className="space-y-6">
        <div className="space-y-4">
          {[...Array(4)].map((_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      </div>
    );
  }

  if (allDevices.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20">
        <div className="rounded-2xl border border-slate-700/60 bg-slate-800/40 p-8 text-center max-w-md">
          <Cpu className="h-12 w-12 text-slate-500 mx-auto mb-4" />
          <h3 className="text-lg font-semibold text-white mb-2">No Devices Assigned</h3>
          <p className="text-sm text-slate-400">
            SuperAdmin has not assigned any devices to your account yet. Please contact SuperAdmin.
          </p>
        </div>
      </div>
    );
  }

  return (
    <DeviceErrorBoundary deviceKey={activeId} deviceName={deviceMeta?.name}>
      <ActiveMonitorComponent
        key={activeId}
        allDevices={allDevices}
        selectedDeviceId={activeId}
        onDeviceChange={handleDeviceChange}
        deviceMeta={deviceMeta}
        apiBase={API_BASE}
        token={token}
      />
    </DeviceErrorBoundary>
  );
};

export default LiveMonitoring;
