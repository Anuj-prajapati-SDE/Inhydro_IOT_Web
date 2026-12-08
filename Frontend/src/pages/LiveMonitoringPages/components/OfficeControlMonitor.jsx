import { useState, useCallback } from 'react';
import { motion } from 'framer-motion';

const MotionDiv = motion.div;
import { Thermometer, Droplets, FlaskConical, Activity } from 'lucide-react';
import LiveChart from '../../../components/LiveChart';
import { SkeletonCard } from '../../../components/Skeleton';
import DeviceHeader from './shared/DeviceHeader';
import { BigMetric, EcMetricCard, ChartSkeletonGrid } from './shared/MetricCards';
import { useDeviceLiveStream } from './shared/useDeviceLiveStream';
import {
  formatChartTime,
  readLiveCache,
  resolveLiveDeviceFromAnalytics,
  writeLiveCache,
} from './shared/telemetryUtils';

const DEFAULT_OFFICE_ROOM_SETUPS = {
  1: 'Room 1 Hydroponics Setup',
  2: 'Room 2 Hydroponics Setup',
  3: 'Room 3 Climate Setup',
};

const EMPTY_HISTORY = {
  1: { soil_temp: [], moisture: [], ec: [], ph: [], room_temp: [], room_humi: [], orp: [], co2: [] },
  2: { soil_temp: [], moisture: [], ec: [], ph: [], room_temp: [], room_humi: [], orp: [], co2: [] },
  3: { md02_1_temp: [], md02_1_humi: [], md02_2_temp: [], md02_2_humi: [], co2: [] },
};

const OfficeControlMonitor = ({
  allDevices,
  selectedDeviceId,
  onDeviceChange,
  deviceMeta,
  apiBase,
  token,
}) => {
  const [initialCache] = useState(() => readLiveCache(selectedDeviceId));

  const [officeControlData, setOfficeControlData] = useState(
    initialCache?.officeControlData || { 1: null, 2: null, 3: null }
  );
  const [officeControlSetpoints, setOfficeControlSetpoints] = useState(
    initialCache?.officeControlSetpoints || { 1: null, 2: null, 3: null }
  );
  const [officeControlHistory, setOfficeControlHistory] = useState(
    initialCache?.officeControlHistory || EMPTY_HISTORY
  );
  const [activeRoomTab, setActiveRoomTab] = useState(1);

  const handleAnalyticsData = useCallback(
    (result, { isLiveStreamActive, setLiveDevice, setHasNewData }) => {
      const feeds = result?.feeds || [];
      const latestFeed = feeds[feeds.length - 1];

      setLiveDevice((prev) => resolveLiveDeviceFromAnalytics(deviceMeta, latestFeed, prev));
      if (!latestFeed) {
        setHasNewData(false);
        return;
      }
      if (isLiveStreamActive) return;

      const room1Feeds = feeds.filter((f) => f.room === 'room1' || !f.room);
      const room2Feeds = feeds.filter((f) => f.room === 'room2');
      const room3Feeds = feeds.filter((f) => f.room === 'room3');

      const latestR1 = room1Feeds[room1Feeds.length - 1];
      const latestR2 = room2Feeds[room2Feeds.length - 1];
      const latestR3 = room3Feeds[room3Feeds.length - 1];

      if (latestR1 || latestR2 || latestR3) {
        const nextData = {
          1: latestR1
            ? {
                soil: {
                  soil_temp: parseFloat(latestR1.field1) || 0,
                  moisture: parseFloat(latestR1.field2) || 0,
                  ec: parseFloat(latestR1.field3) || 0,
                  ph: parseFloat(latestR1.field4) || 0,
                },
                room: {
                  room_temp: parseFloat(latestR1.field5) || 0,
                  room_humi: parseFloat(latestR1.field6) || 0,
                },
                orp: parseFloat(latestR1.field7) || 0,
                co2: parseFloat(latestR1.field8) || 0,
              }
            : null,
          2: latestR2
            ? {
                soil: {
                  soil_temp: parseFloat(latestR2.field1) || 0,
                  moisture: parseFloat(latestR2.field2) || 0,
                  ec: parseFloat(latestR2.field3) || 0,
                  ph: parseFloat(latestR2.field4) || 0,
                },
                room: {
                  room_temp: parseFloat(latestR2.field5) || 0,
                  room_humi: parseFloat(latestR2.field6) || 0,
                },
                orp: parseFloat(latestR2.field7) || 0,
                co2: parseFloat(latestR2.field8) || 0,
              }
            : null,
          3: latestR3
            ? {
                md02_1: {
                  room_temp: parseFloat(latestR3.field1) || 0,
                  room_humi: parseFloat(latestR3.field2) || 0,
                },
                md02_2: {
                  room_temp: parseFloat(latestR3.field3) || 0,
                  room_humi: parseFloat(latestR3.field4) || 0,
                },
                co2: parseFloat(latestR3.field8) || 0,
              }
            : null,
        };

        const mapRoomHistory = (rFeeds, isRoom3 = false) => {
          if (isRoom3) {
            return {
              md02_1_temp: rFeeds.map((f) => ({ time: formatChartTime(f.created_at, false), value: parseFloat(f.field1) || 0 })),
              md02_1_humi: rFeeds.map((f) => ({ time: formatChartTime(f.created_at, false), value: parseFloat(f.field2) || 0 })),
              md02_2_temp: rFeeds.map((f) => ({ time: formatChartTime(f.created_at, false), value: parseFloat(f.field3) || 0 })),
              md02_2_humi: rFeeds.map((f) => ({ time: formatChartTime(f.created_at, false), value: parseFloat(f.field4) || 0 })),
              co2: rFeeds.map((f) => ({ time: formatChartTime(f.created_at, false), value: parseFloat(f.field8) || 0 })),
            };
          }
          return {
            soil_temp: rFeeds.map((f) => ({ time: formatChartTime(f.created_at, false), value: parseFloat(f.field1) || 0 })),
            moisture: rFeeds.map((f) => ({ time: formatChartTime(f.created_at, false), value: parseFloat(f.field2) || 0 })),
            ec: rFeeds.map((f) => ({ time: formatChartTime(f.created_at, false), value: parseFloat(f.field3) || 0 })),
            ph: rFeeds.map((f) => ({ time: formatChartTime(f.created_at, false), value: parseFloat(f.field4) || 0 })),
            room_temp: rFeeds.map((f) => ({ time: formatChartTime(f.created_at, false), value: parseFloat(f.field5) || 0 })),
            room_humi: rFeeds.map((f) => ({ time: formatChartTime(f.created_at, false), value: parseFloat(f.field6) || 0 })),
            orp: rFeeds.map((f) => ({ time: formatChartTime(f.created_at, false), value: parseFloat(f.field7) || 0 })),
            co2: rFeeds.map((f) => ({ time: formatChartTime(f.created_at, false), value: parseFloat(f.field8) || 0 })),
          };
        };

        const nextHistory = {
          1: mapRoomHistory(room1Feeds, false),
          2: mapRoomHistory(room2Feeds, false),
          3: mapRoomHistory(room3Feeds, true),
        };

        setOfficeControlData(nextData);
        setOfficeControlHistory(nextHistory);
        setHasNewData(true);
        writeLiveCache(selectedDeviceId, {
          officeControlData: nextData,
          officeControlHistory: nextHistory,
        });
      }
    },
    [deviceMeta, selectedDeviceId]
  );

  const handlePackets = useCallback((validPackets) => {
    let hasMatchingTelemetry = false;
    let hasLiveStreamPacket = false;
    let latestTelemetryTimestamp = null;

    const processRoom = (roomNum, roomPayload, timeStr, packet, packetDate) => {
      if (!roomPayload) return;

      const s = roomPayload.sensors || {};
      const soil = roomPayload.soil || {};
      const room = roomPayload.room || {};

      let normalizedRoomData = null;
      let metrics = {};

      if (roomNum === 3) {
        const md1 = roomPayload.md02_1 || {};
        const md2 = roomPayload.md02_2 || {};
        const md1_t = md1.room_temp ?? md1.temp ?? roomPayload.md02_1_temp ?? 0;
        const md1_h = md1.room_humi ?? md1.humi ?? roomPayload.md02_1_humi ?? 0;
        const md2_t = md2.room_temp ?? md2.temp ?? roomPayload.md02_2_temp ?? 0;
        const md2_h = md2.room_humi ?? md2.humi ?? roomPayload.md02_2_humi ?? 0;
        const co2Val = roomPayload.co2 ?? s.co2 ?? 0;

        normalizedRoomData = {
          md02_1: { room_temp: parseFloat(md1_t) || 0, room_humi: parseFloat(md1_h) || 0 },
          md02_2: { room_temp: parseFloat(md2_t) || 0, room_humi: parseFloat(md2_h) || 0 },
          co2: parseFloat(co2Val) || 0,
        };

        metrics = {
          md02_1_temp: normalizedRoomData.md02_1.room_temp,
          md02_1_humi: normalizedRoomData.md02_1.room_humi,
          md02_2_temp: normalizedRoomData.md02_2.room_temp,
          md02_2_humi: normalizedRoomData.md02_2.room_humi,
          co2: normalizedRoomData.co2,
        };
      } else {
        const st = soil.soil_temp ?? s.soil_temp ?? roomPayload.soil_temp ?? roomPayload.temp ?? 0;
        const sm = soil.moisture ?? s.soil_moisture ?? roomPayload.moisture ?? roomPayload.humidity ?? 0;
        const sec = soil.ec ?? s.soil_ec ?? roomPayload.ec ?? 0;
        const sph = soil.ph ?? s.soil_ph ?? roomPayload.ph ?? 0;
        const rt = room.room_temp ?? s.room_temp ?? roomPayload.room_temp ?? 0;
        const rh = room.room_humi ?? s.room_humi ?? roomPayload.room_humi ?? 0;
        const orpVal = roomPayload.orp ?? s.orp ?? 0;
        const co2Val = roomPayload.co2 ?? s.co2 ?? 0;

        normalizedRoomData = {
          soil: {
            soil_temp: parseFloat(st) || 0,
            moisture: parseFloat(sm) || 0,
            ec: parseFloat(sec) || 0,
            ph: parseFloat(sph) || 0,
          },
          room: {
            room_temp: parseFloat(rt) || 0,
            room_humi: parseFloat(rh) || 0,
          },
          orp: parseFloat(orpVal) || 0,
          co2: parseFloat(co2Val) || 0,
        };

        metrics = {
          soil_temp: normalizedRoomData.soil.soil_temp,
          moisture: normalizedRoomData.soil.moisture,
          ec: normalizedRoomData.soil.ec,
          ph: normalizedRoomData.soil.ph,
          room_temp: normalizedRoomData.room.room_temp,
          room_humi: normalizedRoomData.room.room_humi,
          orp: normalizedRoomData.orp,
          co2: normalizedRoomData.co2,
        };
      }

      hasMatchingTelemetry = true;
      if (!packet.isRetain) {
        hasLiveStreamPacket = true;
        latestTelemetryTimestamp = new Date();
      } else if (packetDate && (!latestTelemetryTimestamp || packetDate > latestTelemetryTimestamp)) {
        latestTelemetryTimestamp = packetDate;
      }

      setOfficeControlData((prev) => ({ ...prev, [roomNum]: normalizedRoomData }));
      setOfficeControlHistory((prev) => {
        const roomHist = { ...(prev[roomNum] || {}) };
        Object.keys(metrics).forEach((key) => {
          const val = metrics[key] !== undefined && metrics[key] !== null ? parseFloat(metrics[key]) : 0;
          roomHist[key] = [...(roomHist[key] || []), { time: timeStr, value: val }].slice(-24);
        });
        return { ...prev, [roomNum]: roomHist };
      });
    };

    validPackets.forEach(({ packet, rawPayload, topic, packetDate, timeStr }) => {
      if (rawPayload['Crop Name'] || rawPayload.crop_name || rawPayload['Setup Name'] || rawPayload.setup_name) {
        let roomNum = 1;
        if (topic.includes('room3')) roomNum = 3;
        else if (topic.includes('room2')) roomNum = 2;
        setOfficeControlSetpoints((prev) => ({
          ...prev,
          [roomNum]: { ...(prev[roomNum] || {}), ...rawPayload },
        }));
      }

      if (rawPayload.room1 || rawPayload.room2 || rawPayload.room3) {
        [1, 2, 3].forEach((rNum) => {
          const rObj = rawPayload[`room${rNum}`];
          if (rObj) {
            processRoom(rNum, rObj, timeStr, packet, packetDate);
            if (rObj['Crop Name'] || rObj.crop_name || rObj['Setup Name'] || rObj.setup_name) {
              setOfficeControlSetpoints((prev) => ({
                ...prev,
                [rNum]: { ...(prev[rNum] || {}), ...rObj },
              }));
            }
          }
        });
      } else {
        let roomNum = 1;
        if (topic.includes('room3')) roomNum = 3;
        else if (topic.includes('room2')) roomNum = 2;
        processRoom(roomNum, rawPayload, timeStr, packet, packetDate);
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
    analyticsQuery: 'live=true&limit=30&room=both',
    initialLiveDevice: initialCache?.liveDevice || null,
    initialHasSnapshot: Boolean(initialCache?.officeControlData),
    onAnalyticsData: handleAnalyticsData,
    onPackets: handlePackets,
  });

  const activeData = officeControlData[activeRoomTab];
  const activeHist = officeControlHistory[activeRoomTab] || {};

  return (
    <div className="space-y-6">
      <DeviceHeader
        allDevices={allDevices}
        selectedDeviceId={selectedDeviceId}
        onDeviceChange={onDeviceChange}
        deviceMeta={deviceMeta}
        monitorCategory="office_control"
        isDeviceOnline={isDeviceOnline}
        lastUpdated={liveDevice?.lastUpdated}
        loading={loading}
        hasNewData={hasNewData}
        onRefresh={handleRefresh}
      />

      {/* Room Selection Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-700/60 pb-px overflow-x-auto scrollbar-none gap-3">
        <div className="flex items-center">
          {[1, 2, 3].map((room) => {
            const isActive = activeRoomTab === room;
            const rSetup =
              officeControlSetpoints[room]?.setup_name ||
              officeControlSetpoints[room]?.['Setup Name'] ||
              DEFAULT_OFFICE_ROOM_SETUPS[room];

            return (
              <button
                key={room}
                onClick={() => setActiveRoomTab(room)}
                className={`relative px-5 py-3.5 text-sm font-semibold transition-all hover:text-white whitespace-nowrap flex items-center gap-2 ${
                  isActive ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                <span>{rSetup}</span>
                {isActive && (
                  <MotionDiv
                    layoutId="activeRoomTabIndicator"
                    className="absolute bottom-0 left-0 right-0 h-0.5 bg-emerald-500"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Sensor Grid and Trend Charts */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-1">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
            Live Readings
          </h3>
          {!activeData && loading ? (
            <div className="space-y-4">
              {[...Array(8)].map((_, i) => (
                <SkeletonCard key={i} />
              ))}
            </div>
          ) : !activeData ? (
            <div className="rounded-2xl border border-dashed border-slate-700/50 p-6 text-sm text-slate-400 text-center">
              <div className="animate-pulse mb-2 text-emerald-400 font-medium">
                Waiting for Live Device Stream...
              </div>
              <div className="text-xs text-slate-500">
                Please start control.py on your device to stream real-time data.
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-2 xl:grid-cols-1">
              {activeRoomTab === 3 ? (
                <>
                  <BigMetric label="MD02 #1 Temp" value={activeData?.md02_1?.room_temp} unit="°C" icon={Thermometer} type="temperature" isOnline={isDeviceOnline} />
                  <BigMetric label="MD02 #1 Humi" value={activeData?.md02_1?.room_humi} unit="%" icon={Droplets} type="moisture" isOnline={isDeviceOnline} />
                  <BigMetric label="MD02 #2 Temp" value={activeData?.md02_2?.room_temp} unit="°C" icon={Thermometer} type="temperature" isOnline={isDeviceOnline} />
                  <BigMetric label="MD02 #2 Humi" value={activeData?.md02_2?.room_humi} unit="%" icon={Droplets} type="moisture" isOnline={isDeviceOnline} />
                  <BigMetric label="CO2 Level" value={activeData?.co2} unit="ppm" icon={Activity} type="co2" isOnline={isDeviceOnline} />
                </>
              ) : (
                <>
                  <BigMetric label="Temp" value={activeData?.soil?.soil_temp} unit="°C" icon={Thermometer} type="temperature" isOnline={isDeviceOnline} />
                  <BigMetric label="Moisture" value={activeData?.soil?.moisture} unit="%" icon={Droplets} type="moisture" isOnline={isDeviceOnline} />
                  <EcMetricCard label="EC" ecVal={activeData?.soil?.ec} isOnline={isDeviceOnline} />
                  <BigMetric label="pH" value={activeData?.soil?.ph} unit="pH" icon={FlaskConical} type="ph" isOnline={isDeviceOnline} />
                  <BigMetric label="Room Temp" value={activeData?.room?.room_temp} unit="°C" icon={Thermometer} type="temperature" isOnline={isDeviceOnline} />
                  <BigMetric label="Room Humidity" value={activeData?.room?.room_humi} unit="%" icon={Droplets} type="moisture" isOnline={isDeviceOnline} />
                  <BigMetric label="ORP Level" value={activeData?.orp} unit="mV" icon={Activity} type="default" isOnline={isDeviceOnline} />
                  <BigMetric label="CO2 Level" value={activeData?.co2} unit="ppm" icon={Activity} type="co2" isOnline={isDeviceOnline} />
                </>
              )}
            </div>
          )}
        </div>

        <div className="space-y-4 xl:col-span-2">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
            Trend Charts
          </h3>
          {!activeData && loading ? (
            <ChartSkeletonGrid count={8} />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {activeRoomTab === 3 ? (
                <>
                  <LiveChart data={activeHist.md02_1_temp || []} type="Room temperature" title="MD02 #1 Temp Trend" unit="°C" />
                  <LiveChart data={activeHist.md02_1_humi || []} type="Room moisture" title="MD02 #1 Humi Trend" unit="%" />
                  <LiveChart data={activeHist.md02_2_temp || []} type="temperature" title="MD02 #2 Temp Trend" unit="°C" />
                  <LiveChart data={activeHist.md02_2_humi || []} type="moisture" title="MD02 #2 Humi Trend" unit="%" />
                  <LiveChart data={activeHist.co2 || []} type="moisture" title="CO2 Level Trend" unit="ppm" />
                </>
              ) : (
                <>
                  <LiveChart data={activeHist.soil_temp || []} type="temperature" title="Temperature Trend" unit="°C" />
                  <LiveChart data={activeHist.moisture || []} type="moisture" title="Moisture Trend" unit="%" />
                  <LiveChart data={activeHist.ec || []} type="ec" title="EC Trend" unit="mS/cm" />
                  <LiveChart data={activeHist.ph || []} type="ph" title="pH Trend" unit="pH" />
                  <LiveChart data={activeHist.room_temp || []} type="temperature" title="Room Temperature Trend" unit="°C" />
                  <LiveChart data={activeHist.room_humi || []} type="moisture" title="Room Humidity Trend" unit="%" />
                  <LiveChart data={activeHist.orp || []} type="temperature" title="ORP Level Trend" unit="mV" />
                  <LiveChart data={activeHist.co2 || []} type="moisture" title="CO2 Level Trend" unit="ppm" />
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default OfficeControlMonitor;
