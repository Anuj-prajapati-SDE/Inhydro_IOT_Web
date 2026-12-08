import { Thermometer, Droplets, Zap, FlaskConical } from 'lucide-react';
import StandardMetricGrid from './shared/StandardMetricGrid';
import { useClimateWaterMonitor } from './shared/useClimateWaterMonitor';

const REETIKA_BASE_FIELDS = [
  { key: 'field1', label: 'Room Temp', icon: Thermometer, unit: '°C', type: 'temperature' },
  { key: 'field2', label: 'Room Humidity', icon: Droplets, unit: '%', type: 'moisture' },
  { key: 'field3', label: 'Water EC', icon: Zap, unit: 'mS/cm', type: 'ec' },
  { key: 'field4', label: 'Water pH', icon: FlaskConical, unit: 'pH', type: 'ph' },
];

/**
 * Dedicated monitor for Reetika / Ritika Farm (`reetika_farm` & `ritika_farm`).
 */
const ReetikaFarmMonitor = ({
  allDevices,
  selectedDeviceId,
  onDeviceChange,
  deviceMeta,
  apiBase,
  token,
}) => {
  const {
    loading,
    hasNewData,
    liveDevice,
    isDeviceOnline,
    handleRefresh,
    activeFields,
    activeMetrics,
    chartData,
  } = useClimateWaterMonitor({
    selectedDeviceId,
    deviceMeta,
    apiBase,
    token,
    baseFields: REETIKA_BASE_FIELDS,
    includeEcPh: true,
  });

  return (
    <StandardMetricGrid
      allDevices={allDevices}
      selectedDeviceId={selectedDeviceId}
      onDeviceChange={onDeviceChange}
      deviceMeta={deviceMeta}
      monitorCategory="reetika_farm"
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

export default ReetikaFarmMonitor;
