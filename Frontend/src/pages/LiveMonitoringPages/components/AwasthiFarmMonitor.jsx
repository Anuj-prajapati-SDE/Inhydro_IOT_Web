import { Thermometer, Droplets } from 'lucide-react';
import StandardMetricGrid from './shared/StandardMetricGrid';
import { useClimateWaterMonitor } from './shared/useClimateWaterMonitor';

const AWASTHI_BASE_FIELDS = [
  { key: 'field5', label: 'Room Temp', icon: Thermometer, unit: '°C', type: 'temperature' },
  { key: 'field6', label: 'Room Humidity', icon: Droplets, unit: '%', type: 'moisture' },
];

/**
 * Dedicated monitor for Awasthi Farm (MD02 Climate Controller — Room Temp & Humidity only).
 */
const AwasthiFarmMonitor = ({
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
    baseFields: AWASTHI_BASE_FIELDS,
    includeEcPh: false,
  });

  return (
    <StandardMetricGrid
      allDevices={allDevices}
      selectedDeviceId={selectedDeviceId}
      onDeviceChange={onDeviceChange}
      deviceMeta={deviceMeta}
      monitorCategory="awasthi_farm"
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

export default AwasthiFarmMonitor;
