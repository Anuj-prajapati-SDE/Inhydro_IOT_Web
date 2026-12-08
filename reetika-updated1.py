import os
import sys
import time
import json
import datetime
import threading
import collections
import subprocess
import logging
import faulthandler
import signal
import uuid as _uuid
import queue
import copy
import tkinter as tk
from tkinter import messagebox, ttk

try:
    from PIL import Image, ImageTk
    PIL_AVAILABLE = True
except ImportError:
    PIL_AVAILABLE = False

try:
    import serial
    SERIAL_AVAILABLE = True
except ImportError:
    SERIAL_AVAILABLE = False

try:
    import paho.mqtt.client as mqtt
    MQTT_AVAILABLE = True
except ImportError:
    mqtt = None
    MQTT_AVAILABLE = False

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

import tempfile as _tempfile
_TMP_DIR = _tempfile.gettempdir()
os.makedirs(_TMP_DIR, exist_ok=True)
logging.basicConfig(
    filename=os.path.join(_TMP_DIR, "inhydro_hmi.log"),
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(threadName)s] %(message)s",
)
_thread_trace_file = None
try:
    _thread_trace_file = open(os.path.join(_TMP_DIR, "inhydro_thread_trace.log"), "a", buffering=1)
    faulthandler.enable(_thread_trace_file, all_threads=True)
    if hasattr(signal, "SIGUSR1"):
        faulthandler.register(signal.SIGUSR1, file=_thread_trace_file, all_threads=True, chain=False)
except Exception:
    logging.exception("Could not enable thread diagnostics")

ID_FILE = os.path.join(BASE_DIR, "device_id.txt")

def get_device_id():
    if os.path.exists(ID_FILE):
        try:
            with open(ID_FILE, "r") as f:
                val = f.read().strip()
                if val and val != "control123": return val
        except Exception: pass
    try:
        with open(ID_FILE, "w") as f:
            f.write("reetika_farm\n")
    except Exception: pass
    return "reetika_farm"

DEVICE_NAME = get_device_id()
CONFIG_FILE = os.path.join(BASE_DIR, f"config_{DEVICE_NAME}.json")
CLIMATE_CONFIG_FILE = os.path.join(BASE_DIR, "config_climate.json")
TIMERS_FILE = os.path.join(BASE_DIR, "config_timers.json")
LOGO_PATH = os.path.join(BASE_DIR, "logo.png")

running = True

LOG_DIR = os.path.join(BASE_DIR, "local_logs")
ACTIVE_LOG_FILE = os.path.join(LOG_DIR, "active.jsonl")
os.makedirs(LOG_DIR, exist_ok=True)
local_log_lock = threading.Lock()
mqtt_inbound_queue = queue.Queue(maxsize=250)
is_mqtt_connected = False
control_client = None

CONTROL_BROKER = os.getenv("INHYDRO_MQTT_BROKER", "147.93.106.142")
CONTROL_PORT = int(os.getenv("INHYDRO_MQTT_PORT", "1883"))
CONTROL_USER = "Inhydro@5598"
CONTROL_PASS = "MGPL@5598"

COLOR_INHYDRO_NAVY      = "#1E3A5F"
COLOR_INHYDRO_NAVY_DARK = "#14263E"
COLOR_INHYDRO_GREEN     = "#4CAF50"
COLOR_INHYDRO_GREEN_DARK= "#388E3C"
COLOR_INHYDRO_WATER     = "#42A5F5"
COLOR_INHYDRO_WATER_BG  = "#E3F2FD"
COLOR_BG_LIGHT          = "#F4F7FA"
COLOR_OFF               = "#64748B"
COLOR_DANGER            = "#DC2626"

class RelayMap:
    P_101_MAIN_PUMP  = 0   # Ch 1
    P_102_RECIRC     = 1   # Ch 2
    MV_101_IRRIG_VAL = 2   # Ch 3
    SV_A_VENTURI_A   = 3   # Ch 4
    SV_B_VENTURI_B   = 4   # Ch 5
    SV_C_VENTURI_PH  = 5   # Ch 6
    ZV_1_ZONE1       = 6   # Ch 7
    ZV_2_ZONE2       = 7   # Ch 8
    ZV_3_ZONE3       = 8   # Ch 9
    ZV_4_ZONE4       = 9   # Ch 10
    FOGGER           = 10  # Ch 11
    ACF_FAN          = 11  # Ch 12
    FAN_PAD_1        = 12  # Ch 13
    FAN_PAD_2        = 13  # Ch 14
    SPRINKLER        = 14  # Ch 15
    AUX_16           = 15  # Ch 16

RELAY_NAMES = {
    0: "Ch 1: Main Pump (P-101)",
    1: "Ch 2: Recirc Pump (P-102)",
    2: "Ch 3: Irrigation Valve (MV-101)",
    3: "Ch 4: Venturi A (SV-A)",
    4: "Ch 5: Venturi B (SV-B)",
    5: "Ch 6: Venturi pH (SV-C)",
    6: "Ch 7: Zone 1 (ZV-1)",
    7: "Ch 8: Zone 2 (ZV-2)",
    8: "Ch 9: Zone 3 (ZV-3)",
    9: "Ch 10: Zone 4 (ZV-4)",
    10: "Ch 11: Fogger",
    11: "Ch 12: ACF Fan",
    12: "Ch 13: Fan Pad 1",
    13: "Ch 14: Fan Pad 2",
    14: "Ch 15: Sprinkler",
    15: "Ch 16: Auxiliary Output (AUX-16)",
}
for i in range(16, 32):
    RELAY_NAMES[i] = f"Ch {i+1}: Auxiliary"

DEFAULT_CONFIG = {
    "assigned_channels": 16,
    "serial_port": "/dev/relayboard",
    "relay_slave_id": 1,
    "relay_baudrate": 9600,
    "sensor_port": "/dev/md02sensor",
    "sensor_slave_id": 1,
    "sensor_baudrate": 9600,
    "ec_port": "/dev/md02sensor",
    "ec_slave_id": 2,
    "ph_port": "/dev/md02sensor",
    "ph_slave_id": 3,
    "sv1_delay_sec": 10,
    "fert_duration_sec": 60,
    "irrig_duration_sec": 120,
    "target_ec": 1.8,
    "ec_tolerance": 0.1,
    "target_ph": 6.0,
    "ph_tolerance": 0.1,
    "injection_sec": 3.0,
    "mixing_sec": 15.0,
    "zone_mode": "SIMULTANEOUS",
    "zone_duration_min": 10.0,
    "simulation_mode": False,
    "active_crop": "cucumber"
}

DEFAULT_CYCLIC_TIMERS = {
    "fertigation": {
        "name": "Cyclic Fertigation",
        "enabled": False,
        "start_time": "06:00",
        "stop_time": "18:00",
        "on_min": 2.0,
        "off_min": 60.0
    },
    "irrigation": {
        "name": "Cyclic Irrigation",
        "enabled": False,
        "start_time": "06:00",
        "stop_time": "18:00",
        "on_min": 2.0,
        "off_min": 30.0
    },
    "sprinkler": {
        "name": "Cyclic Sprinkler",
        "enabled": False,
        "start_time": "06:00",
        "stop_time": "20:00",
        "on_min": 5.0,
        "off_min": 30.0
    }
}

DEFAULT_CLIMATE_SETPOINTS = {
    "fogger_trigger_mode": "BOTH",
    "acf_trigger_mode": "SENSOR",
    "HUMI Name": "FOGGER TIMER",
    "HUMI D_Start": "06:00",
    "HUMI D_Stop": "18:00",
    "HUMI D_ON Min": 10.0,
    "HUMI D_OFF Min": 20.0,
    "HUMI D_Max": 75.0,
    "HUMI D_Min": 55.0,
    "HUMI N_Start": "18:00",
    "HUMI N_Stop": "06:00",
    "HUMI N_ON Min": 5.0,
    "HUMI N_OFF Min": 40.0,
    "HUMI N_Max": 80.0,
    "HUMI N_Min": 60.0,
    "ACF Name": "AIR CIRCULATION FAN",
    "ACF Start": "06:00",
    "ACF Stop": "22:00",
    "ACF ON Min": 10.0,
    "ACF OFF Min": 20.0,
    "ACF Temp Min": 20.0,
    "ACF Temp Max": 35.0
}

def load_json(filepath, default_data):
    if os.path.exists(filepath):
        try:
            with open(filepath, "r") as f:
                data = json.load(f)
                if isinstance(data, dict):
                    for k, v in default_data.items():
                        if k not in data: data[k] = v
                    return data
        except Exception: pass
    save_json(filepath, default_data)
    import copy
    return copy.deepcopy(default_data)

def save_json(filepath, data):
    try:
        tmp = filepath + ".tmp"
        with open(tmp, "w") as f:
            json.dump(data, f, indent=4)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, filepath)
        return True
    except Exception as e:
        logging.exception("JSON save failed: %s", filepath)
        print(f"[JSON ERROR] {filepath}: {e}")
        return False

system_config = load_json(CONFIG_FILE, DEFAULT_CONFIG)
cyclic_timer_cfg = load_json(TIMERS_FILE, DEFAULT_CYCLIC_TIMERS)
climate_setpoints = load_json(CLIMATE_CONFIG_FILE, DEFAULT_CLIMATE_SETPOINTS)

_serial_lock = threading.Lock()

def _calc_crc16(data: bytes) -> bytes:
    crc = 0xFFFF
    for pos in data:
        crc ^= pos
        for _ in range(8):
            if (crc & 1) != 0:
                crc >>= 1
                crc ^= 0xA001
            else:
                crc >>= 1
    return bytes([crc & 0xFF, (crc >> 8) & 0xFF])

class HardwareController:
    def __init__(self):
        self.relays = {i: False for i in range(32)}
        self._relay_state_lock = threading.Lock()
        self._relay_queue = queue.Queue()
        self._relay_worker_started = False
        self.pv_room_temp = None
        self.pv_room_humi = None
        self.pv_ec = None
        self.pv_ph = None
        self.md02_error = True
        self.ec_error = True
        self.ph_error = True
        self.md02_last_seen = 0.0
        self.ec_last_seen = 0.0
        self.ph_last_seen = 0.0
        self.room_temp_history = collections.deque(maxlen=3)
        self.room_humi_history = collections.deque(maxlen=3)
        self.ec_history = collections.deque(maxlen=3)
        self.ph_history = collections.deque(maxlen=3)
        self._sensor_lock = threading.Lock()
        self._last_sensor_error_log = 0.0
        self.started = False
        self.startup_all_off_done = threading.Event()
        self.relay_startup_ok = False
        self.relay_last_error = "Startup ALL-OFF has not completed"

    def start(self):
        if self.started:
            return self.startup_all_off_done.wait(timeout=5.0) and self.relay_startup_ok
        self.started = True
        self._relay_worker_started = True
        self._relay_queue.put(("ALL_OFF", False))
        threading.Thread(target=self._relay_worker, daemon=False, name="RelayWorker").start()
        threading.Thread(target=self._sensor_polling_loop, daemon=True, name="SensorPoller").start()
        completed = self.startup_all_off_done.wait(timeout=5.0)
        if not completed:
            self.relay_last_error = "Timed out waiting for startup ALL-OFF"
            logging.error(self.relay_last_error)
            return False
        if not self.relay_startup_ok:
            logging.error("Startup ALL-OFF failed: %s", self.relay_last_error)
            return False
        logging.info("Hardware workers started; all 32 relays commanded OFF")
        return True

    def set_relay(self, ch: int, state: bool):
        if not isinstance(ch, int) or not (0 <= ch <= 31):
            logging.error("Rejected invalid relay channel: %r", ch)
            return
        state = bool(state)
        with self._relay_state_lock:
            if self.relays.get(ch) == state:
                return
            self.relays[ch] = state
        self._relay_queue.put((ch, state))

    def get_relay(self, ch: int) -> bool:
        with self._relay_state_lock:
            return bool(self.relays.get(ch, False))

    def emergency_all_off(self):
        with self._relay_state_lock:
            for ch in range(32):
                self.relays[ch] = False
        while True:
            try:
                self._relay_queue.get_nowait()
                self._relay_queue.task_done()
            except queue.Empty:
                break
        self._relay_queue.put(("ALL_OFF", False))
        logging.warning("Emergency ALL OFF queued")

    def _open_relay_serial(self):
        port = str(system_config.get("serial_port", "/dev/relayboard"))
        baud = int(system_config.get("relay_baudrate", 9600))
        if not SERIAL_AVAILABLE or not os.path.exists(port) or os.path.isdir(port):
            raise OSError(f"Relay serial port unavailable: {port}")
        return serial.Serial(port, baudrate=baud, bytesize=8, parity=serial.PARITY_NONE,
                             stopbits=1, timeout=0.15, write_timeout=0.25)

    def _write_coil(self, ser, slave_id, coil, state):
        value = 0xFF if state else 0x00
        frame = bytes([slave_id, 0x05, 0x00, coil, value, 0x00])
        request = frame + _calc_crc16(frame)
        ser.reset_input_buffer()
        ser.write(request)
        ser.flush()
        response = self._read_exact(ser, 8)
        if len(response) < 6 or response[0] != slave_id or response[1] != 0x05:
            raise IOError(f"Relay CH{coil} response invalid: {response.hex()}")
        if _calc_crc16(response[:-2]) != response[-2:]:
            raise IOError(f"Relay CH{coil} response CRC mismatch")

    def _relay_worker(self):
        while True:
            try:
                cmd = self._relay_queue.get(timeout=0.5)
            except queue.Empty:
                if not running:
                    break
                continue
            ch, state = cmd if cmd is not None else (None, False)
            command_ok = False
            try:
                if cmd is None:
                    break
                slave_id = int(system_config.get("relay_slave_id", 1))
                with _serial_lock:
                    ser = self._open_relay_serial()
                    try:
                        if ch == "ALL_OFF":
                            all_off_ok = True
                            assigned_ch = int(system_config.get("assigned_channels", 16))
                            for coil in range(assigned_ch):
                                try:
                                    self._write_coil(ser, slave_id, coil, False)
                                except Exception as coil_exc:
                                    all_off_ok = False
                                    logging.error("Startup ALL-OFF failed for CH%s: %s", coil, coil_exc)
                            command_ok = all_off_ok
                            if all_off_ok:
                                logging.warning("Relay board: %s assigned channels acknowledged OFF", assigned_ch)
                        else:
                            self._write_coil(ser, slave_id, int(ch), bool(state))
                            logging.info("Relay channel %s commanded %s", ch, "ON" if state else "OFF")
                        command_ok = True
                    finally:
                        ser.close()
                if ch == "ALL_OFF":
                    self.relay_startup_ok = command_ok
                    self.relay_last_error = "" if command_ok else "Startup ALL-OFF write failed"
            except Exception as exc:
                self.relay_last_error = str(exc)
                if ch == "ALL_OFF":
                    self.relay_startup_ok = False
                logging.exception("Relay command failed: %r", cmd)
                time.sleep(0.1)
            finally:
                if ch == "ALL_OFF":
                    self.startup_all_off_done.set()
                self._relay_queue.task_done()

    @staticmethod
    def _read_exact(ser, count):
        data = bytearray()
        deadline = time.monotonic() + max(0.5, float(getattr(ser, "timeout", 0.1)) * 3)
        while len(data) < count and time.monotonic() < deadline:
            chunk = ser.read(count - len(data))
            if chunk:
                data.extend(chunk)
        return bytes(data)

    def _read_modbus_registers(self, ser, slave_id, start_reg=0, count=2):
        request = bytes([slave_id, 0x03, (start_reg >> 8) & 0xFF, start_reg & 0xFF, (count >> 8) & 0xFF, count & 0xFF])
        ser.reset_input_buffer()
        ser.write(request + _calc_crc16(request))
        ser.flush()
        expected_bytes = 5 + (count * 2)
        response = self._read_exact(ser, expected_bytes)
        if len(response) != expected_bytes:
            raise IOError(f"Incomplete Modbus register response ({len(response)}/{expected_bytes} bytes)")
        if response[0] != slave_id or response[1] != 0x03 or response[2] != (count * 2):
            raise IOError(f"Unexpected Modbus response header: {response.hex()}")
        if _calc_crc16(response[:-2]) != response[-2:]:
            raise IOError("Modbus response CRC mismatch")
        vals = []
        for i in range(count):
            idx = 3 + (i * 2)
            vals.append((response[idx] << 8) | response[idx+1])
        return vals

    def _sensor_polling_loop(self):
        while running:
            try:
                port = str(system_config.get("sensor_port", "/dev/md02sensor"))
                slave_id = int(system_config.get("sensor_slave_id", 1))
                if SERIAL_AVAILABLE and os.path.exists(port) and not os.path.isdir(port):
                    with serial.Serial(port, baudrate=9600, bytesize=8, parity=serial.PARITY_NONE, stopbits=1, timeout=0.25, write_timeout=0.25) as ser:
                        with self._sensor_lock:
                            regs = self._read_modbus_registers(ser, slave_id, 0, 2)
                        raw_t, raw_h = regs[0], regs[1]
                        if raw_t > 32767: raw_t -= 65536
                        temp_c = raw_t / 10.0
                        humi_rh = raw_h / 10.0
                        if -40.0 <= temp_c <= 85.0 and 0.0 <= humi_rh <= 100.0:
                            self.room_temp_history.append(temp_c)
                            self.room_humi_history.append(humi_rh)
                            self.pv_room_temp = round(sum(self.room_temp_history) / len(self.room_temp_history), 1)
                            self.pv_room_humi = round(sum(self.room_humi_history) / len(self.room_humi_history), 1)
                            self.md02_last_seen = time.time()
                            self.md02_error = False
            except Exception:
                if time.time() - self.md02_last_seen > 5.0:
                    self.pv_room_temp = None
                    self.pv_room_humi = None
                    self.md02_error = True

            try:
                ec_port = str(system_config.get("ec_port", "/dev/md02sensor"))
                ec_slave = int(system_config.get("ec_slave_id", 2))
                if SERIAL_AVAILABLE and os.path.exists(ec_port) and not os.path.isdir(ec_port):
                    with serial.Serial(ec_port, baudrate=9600, bytesize=8, parity=serial.PARITY_NONE, stopbits=1, timeout=0.25, write_timeout=0.25) as ser:
                        with self._sensor_lock:
                            regs = self._read_modbus_registers(ser, ec_slave, 0, 1)
                        raw_ec = regs[0]
                        ec_val = raw_ec / 100.0
                        if 0.0 <= ec_val <= 20.0:
                            self.ec_history.append(ec_val)
                            self.pv_ec = round(sum(self.ec_history) / len(self.ec_history), 2)
                            self.ec_last_seen = time.time()
                            self.ec_error = False
            except Exception:
                if time.time() - self.ec_last_seen > 5.0:
                    self.pv_ec = None
                    self.ec_error = True

            try:
                ph_port = str(system_config.get("ph_port", "/dev/md02sensor"))
                ph_slave = int(system_config.get("ph_slave_id", 3))
                if SERIAL_AVAILABLE and os.path.exists(ph_port) and not os.path.isdir(ph_port):
                    with serial.Serial(ph_port, baudrate=9600, bytesize=8, parity=serial.PARITY_NONE, stopbits=1, timeout=0.25, write_timeout=0.25) as ser:
                        with self._sensor_lock:
                            regs = self._read_modbus_registers(ser, ph_slave, 0, 1)
                        raw_ph = regs[0]
                        ph_val = raw_ph / 100.0
                        if 0.0 <= ph_val <= 14.0:
                            self.ph_history.append(ph_val)
                            self.pv_ph = round(sum(self.ph_history) / len(self.ph_history), 2)
                            self.ph_last_seen = time.time()
                            self.ph_error = False
            except Exception:
                if time.time() - self.ph_last_seen > 5.0:
                    self.pv_ph = None
                    self.ph_error = True

            time.sleep(1.0)

hw = HardwareController()

class ProcessEngine:
    def __init__(self, hardware: HardwareController):
        self.hw = hardware
        self.current_mode = "IDLE"
        self.step = 0
        self.sub_step = "IDLE"
        self.start_time = 0.0
        self.step_timer = 0.0
        self.status_msg = "System Ready"
        self.selected_zones = [6, 7, 8, 9]
        self.zone_index = 0
        self.zone_start_time = 0.0
        self.dosing_state = "IDLE"
        self.dosing_timer = 0.0

    def start_fertigation(self, zones=None):
        if self.current_mode != "IDLE":
            return False, f"Cannot start: {self.current_mode} is active!"
        if zones is not None:
            self.selected_zones = zones

        if 'climate_engine' in globals() and climate_engine.fogger_active:
            climate_engine.fogger_active = False
            for ch in (RelayMap.FOGGER, RelayMap.ACF_FAN, RelayMap.SPRINKLER):
                self.hw.set_relay(ch, False)

        self.current_mode = "FERTIGATION"
        self.step = 1
        self.sub_step = "RECIRCULATION"
        self.start_time = time.time()
        self.step_timer = time.time()
        self.dosing_state = "WAITING_MIX"
        self.dosing_timer = time.time()

        self.hw.set_relay(RelayMap.P_101_MAIN_PUMP, True)
        self.hw.set_relay(RelayMap.P_102_RECIRC, True)
        self.hw.set_relay(RelayMap.MV_101_IRRIG_VAL, False)
        self.hw.set_relay(RelayMap.SV_A_VENTURI_A, False)
        self.hw.set_relay(RelayMap.SV_B_VENTURI_B, False)
        self.hw.set_relay(RelayMap.SV_C_VENTURI_PH, False)

        zone_names = [str(z-5) for z in self.selected_zones]
        self.status_msg = f"Fertigation Active (Zones: {', '.join(zone_names)}). Stabilizing EC & pH..."
        return True, "Fertigation started"

    def start_irrigation(self, zones=None):
        if self.current_mode != "IDLE":
            return False, f"Cannot start: {self.current_mode} is active!"
        if zones is not None:
            self.selected_zones = zones

        if 'climate_engine' in globals() and climate_engine.fogger_active:
            climate_engine.fogger_active = False
            for ch in (RelayMap.FOGGER, RelayMap.ACF_FAN, RelayMap.SPRINKLER):
                self.hw.set_relay(ch, False)

        self.current_mode = "IRRIGATION"
        self.step = 2
        self.sub_step = "ZONE_DELIVERY"
        self.start_time = time.time()
        self.zone_index = 0
        self.zone_start_time = time.time()

        self.hw.set_relay(RelayMap.P_101_MAIN_PUMP, True)
        self.hw.set_relay(RelayMap.P_102_RECIRC, False)
        self.hw.set_relay(RelayMap.MV_101_IRRIG_VAL, True)

        zone_mode = str(system_config.get("zone_mode", "SIMULTANEOUS")).upper()
        if zone_mode == "SIMULTANEOUS":
            for z in self.selected_zones:
                self.hw.set_relay(z, True)
            zone_names = [str(z-5) for z in self.selected_zones]
            self.status_msg = f"Irrigation: Delivering to Zones {', '.join(zone_names)} simultaneously."
        else:
            if self.selected_zones:
                self.hw.set_relay(self.selected_zones[0], True)
                self.status_msg = f"Irrigation: Delivering to Zone {self.selected_zones[0]-5} (Sequential)."

        return True, "Irrigation started"

    def stop_cycle(self, user_aborted=False):
        for ch in range(10):
            self.hw.set_relay(ch, False)
        prev = self.current_mode
        self.current_mode = "IDLE"
        self.step = 0
        self.sub_step = "IDLE"
        self.status_msg = f"{prev} aborted by operator." if user_aborted else f"{prev} cycle completed successfully."

    def process_tick(self):
        if self.current_mode == "IDLE":
            return

        now_sec = time.time()
        zone_mode = str(system_config.get("zone_mode", "SIMULTANEOUS")).upper()

        if self.current_mode == "FERTIGATION":
            target_ec = float(system_config.get("target_ec", 1.8))
            ec_tol = float(system_config.get("ec_tolerance", 0.1))
            target_ph = float(system_config.get("target_ph", 6.0))
            ph_tol = float(system_config.get("ph_tolerance", 0.1))
            injection_t = float(system_config.get("injection_sec", 3.0))
            mixing_t = float(system_config.get("mixing_sec", 15.0))
            total_run_dur = float(system_config.get("fert_duration_sec", 60.0))

            if self.step == 1:
                cur_ec = self.hw.pv_ec
                cur_ph = self.hw.pv_ph
                sim_mode = bool(system_config.get("simulation_mode", False))
                ec_ok = (cur_ec is not None and abs(cur_ec - target_ec) <= ec_tol) or (self.hw.ec_error and sim_mode)
                ph_ok = (cur_ph is not None and abs(cur_ph - target_ph) <= ph_tol) or (self.hw.ph_error and sim_mode)
                if (self.hw.ec_error or self.hw.ph_error) and not sim_mode:
                    self.status_msg = "Fertigation: Sensors offline! Waiting for sensor connection or enable Simulation Mode."

                if (ec_ok and ph_ok) or (now_sec - self.start_time >= 180.0):
                    self.step = 2
                    self.sub_step = "ZONE_DELIVERY"
                    self.zone_index = 0
                    self.zone_start_time = now_sec
                    self.hw.set_relay(RelayMap.P_102_RECIRC, False)
                    self.hw.set_relay(RelayMap.MV_101_IRRIG_VAL, True)

                    if zone_mode == "SIMULTANEOUS":
                        for z in self.selected_zones:
                            self.hw.set_relay(z, True)
                        zone_names = [str(z-5) for z in self.selected_zones]
                        self.status_msg = f"Fertigation: EC & pH Stable! Delivering to Zones {', '.join(zone_names)}."
                    else:
                        if self.selected_zones:
                            self.hw.set_relay(self.selected_zones[0], True)
                            self.status_msg = f"Fertigation: EC & pH Stable! Delivering to Zone {self.selected_zones[0]-5}."
                else:
                    elapsed_dosing = now_sec - self.dosing_timer
                    if self.dosing_state == "WAITING_MIX":
                        if elapsed_dosing >= mixing_t:
                            need_ec_dose = (cur_ec is not None and cur_ec < target_ec - ec_tol)
                            need_ph_dose = (cur_ph is not None and (cur_ph < target_ph - ph_tol or cur_ph > target_ph + ph_tol))

                            if need_ec_dose or need_ph_dose:
                                if need_ec_dose:
                                    self.hw.set_relay(RelayMap.SV_A_VENTURI_A, True)
                                    self.hw.set_relay(RelayMap.SV_B_VENTURI_B, True)
                                if need_ph_dose:
                                    self.hw.set_relay(RelayMap.SV_C_VENTURI_PH, True)

                                self.dosing_state = "INJECTING"
                                self.dosing_timer = now_sec
                                self.status_msg = f"Dosing: Injecting for {injection_t}s..."
                            else:
                                self.dosing_timer = now_sec
                                self.status_msg = f"Mixing (EC: {cur_ec}, pH: {cur_ph})..."
                    elif self.dosing_state == "INJECTING":
                        if elapsed_dosing >= injection_t:
                            self.hw.set_relay(RelayMap.SV_A_VENTURI_A, False)
                            self.hw.set_relay(RelayMap.SV_B_VENTURI_B, False)
                            self.hw.set_relay(RelayMap.SV_C_VENTURI_PH, False)

                            self.dosing_state = "WAITING_MIX"
                            self.dosing_timer = now_sec
                            self.status_msg = f"Injection done. Waiting {mixing_t}s for mixing..."

            elif self.step == 2:
                elapsed_total = now_sec - self.start_time
                zone_dur_sec = float(system_config.get("zone_duration_min", 10.0)) * 60.0

                if zone_mode == "SEQUENTIAL":
                    zone_elapsed = now_sec - self.zone_start_time
                    if zone_elapsed >= zone_dur_sec:
                        if self.zone_index < len(self.selected_zones):
                            self.hw.set_relay(self.selected_zones[self.zone_index], False)
                        self.zone_index += 1
                        if self.zone_index < len(self.selected_zones):
                            self.zone_start_time = now_sec
                            self.hw.set_relay(self.selected_zones[self.zone_index], True)
                            self.status_msg = f"Fertigation: Switching to Zone {self.selected_zones[self.zone_index]-5}."
                        else:
                            self.stop_cycle()
                            return
                else:
                    if elapsed_total >= total_run_dur:
                        self.stop_cycle()

        elif self.current_mode == "IRRIGATION":
            total_dur = float(system_config.get("irrig_duration_sec", 120.0))
            elapsed = now_sec - self.start_time
            zone_dur_sec = float(system_config.get("zone_duration_min", 10.0)) * 60.0

            if zone_mode == "SEQUENTIAL":
                zone_elapsed = now_sec - self.zone_start_time
                if zone_elapsed >= zone_dur_sec:
                    if self.zone_index < len(self.selected_zones):
                        self.hw.set_relay(self.selected_zones[self.zone_index], False)
                    self.zone_index += 1
                    if self.zone_index < len(self.selected_zones):
                        self.zone_start_time = now_sec
                        self.hw.set_relay(self.selected_zones[self.zone_index], True)
                        self.status_msg = f"Irrigation: Switching to Zone {self.selected_zones[self.zone_index]-5}."
                    else:
                        self.stop_cycle()
                        return
            else:
                if elapsed >= total_dur:
                    self.stop_cycle()

process_engine = ProcessEngine(hw)

class SprinklerAndCyclicTimerEngine:
    def __init__(self, hardware: HardwareController, engine: ProcessEngine):
        self.hw = hardware
        self.engine = engine
        self.timer_state = {
            "fertigation": {"state": "OFF", "last_toggle": 0.0},
            "irrigation":  {"state": "OFF", "last_toggle": 0.0},
            "sprinkler":   {"state": "OFF", "last_toggle": 0.0}
        }
        self.manual_sprinkler = None

    def set_manual_sprinkler(self, state):
        if state is None:
            self.timer_state["sprinkler"] = {"state": "OFF", "last_toggle": 0.0}
        self.manual_sprinkler = state
        if state is not None:
            self.hw.set_relay(RelayMap.SPRINKLER, bool(state))

    def process_tick(self):
        now_dt = datetime.datetime.now()
        cur_time = now_dt.time()
        now_sec = time.time()

        cfg = cyclic_timer_cfg.get("sprinkler", {})
        ts = self.timer_state["sprinkler"]

        if self.manual_sprinkler is not None:
            ts["state"] = f"MANUAL {'ON' if self.manual_sprinkler else 'OFF'}"
        elif not cfg.get("enabled", False):
            ts["state"] = "DISABLED"
            self.hw.set_relay(RelayMap.SPRINKLER, False)
        else:
            try:
                t_start = datetime.datetime.strptime(cfg.get("start_time", "06:00"), "%H:%M").time()
                t_stop  = datetime.datetime.strptime(cfg.get("stop_time", "20:00"), "%H:%M").time()
            except Exception:
                t_start, t_stop = datetime.time(0, 0), datetime.time(23, 59)

            in_window = (t_start <= cur_time <= t_stop) if t_start <= t_stop else (cur_time >= t_start or cur_time <= t_stop)
            on_sec = float(cfg.get("on_min", 5.0)) * 60.0
            off_sec = float(cfg.get("off_min", 30.0)) * 60.0

            if in_window:
                if ts["state"] in ["OFF", "WINDOW_CLOSED", "DISABLED"]:
                    if ts["last_toggle"] == 0.0 or (now_sec - ts["last_toggle"] >= off_sec):
                        ts["state"] = "ON"
                        ts["last_toggle"] = now_sec
                        self.hw.set_relay(RelayMap.SPRINKLER, True)
                    else:
                        ts["state"] = "OFF"
                        self.hw.set_relay(RelayMap.SPRINKLER, False)
                elif ts["state"] == "ON":
                    if now_sec - ts["last_toggle"] >= on_sec:
                        ts["state"] = "OFF"
                        ts["last_toggle"] = now_sec
                        self.hw.set_relay(RelayMap.SPRINKLER, False)
            else:
                ts["state"] = "WINDOW_CLOSED"
                ts["last_toggle"] = 0.0
                self.hw.set_relay(RelayMap.SPRINKLER, False)

        for mode_k in ["fertigation", "irrigation"]:
            c_cfg = cyclic_timer_cfg.get(mode_k, {})
            c_ts = self.timer_state[mode_k]
            if not c_cfg.get("enabled", False):
                continue
            try:
                t_start = datetime.datetime.strptime(c_cfg.get("start_time", "06:00"), "%H:%M").time()
                t_stop  = datetime.datetime.strptime(c_cfg.get("stop_time", "18:00"), "%H:%M").time()
            except Exception:
                continue
            in_window = (t_start <= cur_time <= t_stop) if t_start <= t_stop else (cur_time >= t_start or cur_time <= t_stop)
            on_sec = float(c_cfg.get("on_min", 2.0)) * 60.0
            off_sec = float(c_cfg.get("off_min", 30.0)) * 60.0

            if in_window:
                if c_ts["state"] in ["OFF", "WINDOW_CLOSED", "DISABLED"]:
                    if c_ts["last_toggle"] == 0.0 or (now_sec - c_ts["last_toggle"] >= off_sec):
                        if self.engine.current_mode == "IDLE":
                            c_ts["state"] = "ON"
                            c_ts["last_toggle"] = now_sec
                            if mode_k == "fertigation":
                                self.engine.start_fertigation()
                            else:
                                self.engine.start_irrigation()
                elif c_ts["state"] == "ON":
                    if now_sec - c_ts["last_toggle"] >= on_sec:
                        c_ts["state"] = "OFF"
                        c_ts["last_toggle"] = now_sec
                        if self.engine.current_mode.lower() == mode_k:
                            self.engine.stop_cycle()
            else:
                c_ts["state"] = "WINDOW_CLOSED"
                c_ts["last_toggle"] = 0.0
                if self.engine.current_mode.lower() == mode_k:
                    self.engine.stop_cycle()

cyclic_engine = SprinklerAndCyclicTimerEngine(hw, process_engine)

class ClimateAutomationEngine:
    def __init__(self, hardware: HardwareController):
        self.hw = hardware
        self.setpoints = climate_setpoints
        self.timer_state = {"fogger": {"state": "OFF", "last": 0.0}}
        self.humi_logic_active = False
        self.humi_logic_initialized = False
        self.acf_temp_state = False
        self.manual_fogger = None
        self.manual_acf = None
        self.fogger_active = False
        self.fogger_status_msg = "STARTUP SAFE: FOGGER OFF - SELECT AUTO"
        self.acf_status_msg = "STARTUP SAFE: ACF OFF - SELECT AUTO"

    def set_manual_fogger(self, state):
        if state is None:
            self.timer_state["fogger"] = {"state": "OFF", "last": 0.0}
            self.humi_logic_initialized = False
        self.manual_fogger = state

    def set_manual_acf(self, state):
        if state is None:
            self.acf_temp_state = False
        self.manual_acf = state

    def process_tick(self):
        now_dt = datetime.datetime.now()
        cur_time = now_dt.time()
        now_sec = time.time()
        room_humi = self.hw.pv_room_humi
        room_temp = self.hw.pv_room_temp
        sensor_ok = (room_humi is not None and room_temp is not None and not getattr(self.hw, "md02_error", True))

        def is_within(s_str, e_str):
            try:
                ts = datetime.datetime.strptime(str(s_str).strip(), "%H:%M").time()
                te = datetime.datetime.strptime(str(e_str).strip(), "%H:%M").time()
                return (ts <= cur_time <= te) if ts <= te else (cur_time >= ts or cur_time <= te)
            except Exception:
                return False

        d_start = str(self.setpoints.get("HUMI D_Start", "06:00"))
        d_stop = str(self.setpoints.get("HUMI D_Stop", "18:00"))
        n_start = str(self.setpoints.get("HUMI N_Start", "18:00"))
        n_stop = str(self.setpoints.get("HUMI N_Stop", "06:00"))
        in_day = is_within(d_start, d_stop)
        in_night = is_within(n_start, n_stop)
        in_window = in_day or in_night

        if in_night and not in_day:
            mode = "NIGHT"
            on_min = float(self.setpoints.get("HUMI N_ON Min", 5.0))
            off_min = float(self.setpoints.get("HUMI N_OFF Min", 40.0))
            h_max = float(self.setpoints.get("HUMI N_Max", 80.0))
            h_min = float(self.setpoints.get("HUMI N_Min", 60.0))
        else:
            mode = "DAY"
            on_min = float(self.setpoints.get("HUMI D_ON Min", 10.0))
            off_min = float(self.setpoints.get("HUMI D_OFF Min", 20.0))
            h_max = float(self.setpoints.get("HUMI D_Max", 75.0))
            h_min = float(self.setpoints.get("HUMI D_Min", 55.0))

        humidity_setpoint_ok = h_min < h_max
        if not humidity_setpoint_ok:
            self.humi_logic_active = False
            self.fogger_status_msg = f"SETPOINT ERROR: {mode} MIN MUST BE BELOW MAX"
        elif not sensor_ok:
            self.humi_logic_active = False
            self.fogger_status_msg = "SENSOR FAULT: FOGGER OFF"
        else:
            if not self.humi_logic_initialized:
                self.humi_logic_active = (room_humi <= h_min)
                self.humi_logic_initialized = True
            elif room_humi >= h_max:
                self.humi_logic_active = False
            elif room_humi <= h_min:
                self.humi_logic_active = True

        ts_fog = self.timer_state["fogger"]
        fogger_cyclic_on = False
        fogger_auto_selected = (self.manual_fogger is None)
        if not fogger_auto_selected:
            ts_fog["state"] = "OFF"
            ts_fog["last"] = 0.0
        elif on_min <= 0:
            ts_fog["state"] = "OFF"
            ts_fog["last"] = now_sec
        elif in_window and sensor_ok:
            run_sec = on_min * 60.0
            off_sec = max(0.0, off_min) * 60.0
            if ts_fog["state"] == "OFF":
                if ts_fog["last"] == 0.0 or (now_sec - ts_fog["last"] >= off_sec):
                    ts_fog["state"] = "ON"
                    ts_fog["last"] = now_sec
            elif ts_fog["state"] == "ON" and now_sec - ts_fog["last"] >= run_sec:
                ts_fog["state"] = "OFF"
                ts_fog["last"] = now_sec
            fogger_cyclic_on = (ts_fog["state"] == "ON")
        else:
            ts_fog["state"] = "OFF"
            ts_fog["last"] = now_sec

        fog_trigger_mode = str(self.setpoints.get("fogger_trigger_mode", "BOTH")).upper()
        if not sensor_ok:
            fogger_target = False
            self.fogger_status_msg = "SENSOR FAULT: FOGGER OFF"
        elif not humidity_setpoint_ok:
            fogger_target = False
        elif self.manual_fogger is not None:
            fogger_target = bool(self.manual_fogger)
            self.fogger_status_msg = f"MANUAL {'ON' if fogger_target else 'OFF'}"
        elif not in_window:
            fogger_target = False
            self.fogger_status_msg = f"{mode} WINDOW CLOSED"
        elif fog_trigger_mode == "SENSOR":
            fogger_target = bool(self.humi_logic_active)
            self.fogger_status_msg = f"SENSOR MODE: {'ACTIVE' if fogger_target else 'STANDBY'}"
        elif fog_trigger_mode == "CYCLIC":
            fogger_target = bool(fogger_cyclic_on)
            self.fogger_status_msg = f"CYCLIC {ts_fog['state']}"
        else:
            fogger_target = bool(self.humi_logic_active and fogger_cyclic_on)
            self.fogger_status_msg = f"{mode} BOTH: {'ACTIVE' if fogger_target else 'STANDBY'}"

        process_busy = process_engine.current_mode != "IDLE"
        if fogger_target and process_busy:
            self.fogger_status_msg = f"FOGGER WAITING FOR {process_engine.current_mode}"
            if self.fogger_active:
                self.fogger_active = False
        elif fogger_target:
            if not self.fogger_active:
                self.fogger_active = True
                self.hw.set_relay(RelayMap.FOGGER, True)
            self.fogger_status_msg = "FOGGER ON"
        else:
            if self.fogger_active:
                self.fogger_active = False
                self.hw.set_relay(RelayMap.FOGGER, False)

        acf_t_min = float(self.setpoints.get("ACF Temp Min", 20.0))
        acf_t_max = float(self.setpoints.get("ACF Temp Max", 35.0))
        acf_setpoint_ok = acf_t_min < acf_t_max
        if sensor_ok and acf_setpoint_ok:
            if room_temp >= acf_t_max:
                self.acf_temp_state = True
            elif room_temp <= acf_t_min:
                self.acf_temp_state = False
        else:
            self.acf_temp_state = False

        if not sensor_ok:
            acf_target = False
            self.acf_status_msg = "SENSOR FAULT: ACF OFF"
        elif not acf_setpoint_ok:
            acf_target = False
            self.acf_status_msg = "SETPOINT ERROR: TEMP MIN < MAX"
        elif self.fogger_active:
            acf_target = True
            self.acf_status_msg = "FOGGER INTERLOCK: ACF FORCED ON"
        elif self.manual_acf is not None:
            acf_target = bool(self.manual_acf)
            self.acf_status_msg = f"MANUAL {'ON' if acf_target else 'OFF'}"
        else:
            acf_target = bool(self.acf_temp_state)
            self.acf_status_msg = f"AUTO: TEMP {room_temp:.1f}°C"

        self.hw.set_relay(ReflectMap.ACF_FAN if 'ReflectMap' in globals() else RelayMap.ACF_FAN, acf_target)
        self.hw.set_relay(RelayMap.FAN_PAD_1, acf_target)
        self.hw.set_relay(RelayMap.FAN_PAD_2, acf_target)

climate_engine = ClimateAutomationEngine(hw)

def get_current_state_payload():
    now_dt = datetime.datetime.now()
    return {
        "source": "device", "device": DEVICE_NAME, "device_id": DEVICE_NAME,
        "timestamp": now_dt.isoformat(), "time": now_dt.strftime("%Y-%m-%d %H:%M:%S"),
        "sensor_data": {"temp": hw.pv_room_temp if not hw.md02_error else None,
                        "humi": hw.pv_room_humi if not hw.md02_error else None,
                        "ec": hw.pv_ec if not hw.ec_error else None,
                        "ph": hw.pv_ph if not hw.ph_error else None,
                        "status": "OK" if not hw.md02_error else "OFFLINE"},
        "system_config": copy.deepcopy(system_config),
        "cyclic_timers": copy.deepcopy(cyclic_timer_cfg),
        "climate_setpoints": copy.deepcopy(climate_setpoints),
        "process_state": {"mode": process_engine.current_mode,
                           "status_msg": process_engine.status_msg,
                           "elapsed_sec": int(time.time() - process_engine.start_time) if process_engine.current_mode != "IDLE" else 0},
        "climate_state": {
            "fogger_active": bool(hw.get_relay(RelayMap.FOGGER)),
            "fogger_status": climate_engine.fogger_status_msg,
            "manual_fogger": climate_engine.manual_fogger,
            "acf_active": bool(hw.get_relay(RelayMap.ACF_FAN)),
            "acf_status": climate_engine.acf_status_msg,
            "manual_acf": climate_engine.manual_acf,
            "fan_pad_1": bool(hw.get_relay(RelayMap.FAN_PAD_1)),
            "fan_pad_2": bool(hw.get_relay(RelayMap.FAN_PAD_2)),
        },
        "sprinkler_state": {
            "active": bool(hw.get_relay(RelayMap.SPRINKLER)),
            "manual_sprinkler": cyclic_engine.manual_sprinkler,
        },
        "assigned_channels": int(system_config.get("assigned_channels", 16)),
        "relays": {f"ch_{i+1}": bool(hw.get_relay(i)) for i in range(int(system_config.get("assigned_channels", 16)))}
    }

def broadcast_current_state():
    client = control_client
    if not is_mqtt_connected or client is None:
        return
    try:
        payload = json.dumps(get_current_state_payload(), separators=(",", ":"))
        client.publish(f"inhydro/{DEVICE_NAME}/state", payload, qos=1, retain=True)
        client.publish(f"inhydro/{DEVICE_NAME}/telemetry/live", payload, qos=0, retain=False)
    except Exception:
        logging.exception("MQTT state broadcast failed")

def save_local_telemetry():
    try:
        record = json.dumps(get_current_state_payload(), separators=(",", ":"))
        with local_log_lock:
            with open(ACTIVE_LOG_FILE, "a", encoding="utf-8") as stream:
                stream.write(record + "\n")
            if os.path.getsize(ACTIVE_LOG_FILE) >= 1_500_000:
                rotated = os.path.join(LOG_DIR, f"log_{int(time.time())}_{_uuid.uuid4().hex[:5]}.jsonl")
                os.replace(ACTIVE_LOG_FILE, rotated)
    except Exception:
        logging.exception("Local telemetry save failed")

def _mqtt_on_message(client, userdata, msg):
    try:
        mqtt_inbound_queue.put_nowait((str(msg.topic), bytes(msg.payload), bool(getattr(msg, "retain", False))))
    except queue.Full:
        logging.error("MQTT inbound queue full; message dropped: %s", msg.topic)

def _mqtt_on_connect(client, userdata, flags, reason_code, properties=None):
    global is_mqtt_connected
    try:
        rc = int(reason_code)
    except Exception:
        rc = 0 if str(reason_code).lower() in ("success", "0") else 1
    is_mqtt_connected = (rc == 0)
    if is_mqtt_connected:
        for suffix in ("command", "config/update", "setpoints/update", "request_sync"):
            client.subscribe(f"inhydro/{DEVICE_NAME}/{suffix}", qos=1)
        logging.info("MQTT connected; topics subscribed")
        broadcast_current_state()

def _mqtt_on_disconnect(client, userdata, *args):
    global is_mqtt_connected
    is_mqtt_connected = False

def start_mqtt_client():
    global control_client
    if not MQTT_AVAILABLE: return
    try:
        try:
            control_client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"InHydro_{DEVICE_NAME}_{_uuid.uuid4().hex[:6]}")
        except (AttributeError, TypeError):
            control_client = mqtt.Client(client_id=f"InHydro_{DEVICE_NAME}_{_uuid.uuid4().hex[:6]}")
        control_client.on_message = _mqtt_on_message
        control_client.on_connect = _mqtt_on_connect
        control_client.on_disconnect = _mqtt_on_disconnect
        if CONTROL_USER and CONTROL_PASS:
            control_client.username_pw_set(CONTROL_USER, CONTROL_PASS)
        control_client.reconnect_delay_set(min_delay=2, max_delay=60)
        control_client.connect_async(CONTROL_BROKER, CONTROL_PORT, keepalive=60)
        control_client.loop_start()
    except Exception:
        logging.exception("Unable to start MQTT client")

def _apply_mqtt_message(topic, payload_bytes, retained):
    global system_config, cyclic_timer_cfg, climate_setpoints
    if retained or topic.endswith(("/telemetry", "/live", "/heartbeat", "/status", "/state")):
        return
    try:
        raw = payload_bytes.decode("utf-8", errors="replace")
        data = json.loads(raw)
        if not isinstance(data, dict) or data.get("source") == "device": return

        # ── 1. COMMAND TOPIC ────────────────────────────────────────────────
        if topic.endswith("/command"):
            action = str(data.get("action", data.get("command", ""))).lower().strip()

            # Automation cycles
            if action in ("start_fertigation", "start_fert"):
                process_engine.start_fertigation()
            elif action in ("start_irrigation", "start_irrig"):
                process_engine.start_irrigation()
            elif action in ("stop", "stop_cycle", "abort"):
                process_engine.stop_cycle(user_aborted=True)
            elif action in ("all_off", "emergency_stop", "emergency_all_off"):
                process_engine.stop_cycle(user_aborted=True)
                hw.emergency_all_off()

            # Direct Relay Control (Ch 1..32, dynamic two-way sync)
            elif action in ("set_relay", "toggle_relay", "relay", "relay_control", "channel_control"):
                ch = data.get("channel", data.get("relay", data.get("ch")))
                ch_idx = None
                if isinstance(ch, str):
                    clean_ch = ch.lower().replace("ch_", "").replace("ch", "").strip()
                    try:
                        ch_idx = int(clean_ch) - 1
                    except Exception:
                        pass
                elif isinstance(ch, (int, float)):
                    ch_val = int(ch)
                    if 1 <= ch_val <= 32:
                        ch_idx = ch_val - 1
                    elif ch_val == 0:
                        ch_idx = 0

                if ch_idx is not None and 0 <= ch_idx < 32:
                    st = data.get("state", data.get("value", data.get("status")))
                    if st is None:
                        new_state = not hw.get_relay(ch_idx)
                    elif isinstance(st, bool):
                        new_state = st
                    elif isinstance(st, (int, float)):
                        new_state = bool(st)
                    elif isinstance(st, str):
                        new_state = st.lower() in ("1", "true", "on", "high", "active")
                    else:
                        new_state = True
                    hw.set_relay(ch_idx, new_state)
                    logging.info("MQTT manual relay override applied: Ch %d -> %s", ch_idx + 1, new_state)

            # Fogger Manual Overrides
            elif action in ("fogger_auto", "fogger_mode_auto"):
                climate_engine.set_manual_fogger(None)
            elif action in ("fogger_on", "fogger_force_on"):
                climate_engine.set_manual_fogger(True)
            elif action in ("fogger_off", "fogger_force_off"):
                climate_engine.set_manual_fogger(False)

            # ACF Fan Manual Overrides
            elif action in ("acf_auto", "acf_mode_auto"):
                climate_engine.set_manual_acf(None)
            elif action in ("acf_on", "acf_force_on"):
                climate_engine.set_manual_acf(True)
            elif action in ("acf_off", "acf_force_off"):
                climate_engine.set_manual_acf(False)

            # Sprinkler Manual Overrides
            elif action in ("sprinkler_auto", "sprinkler_mode_auto"):
                cyclic_engine.set_manual_sprinkler(None)
            elif action in ("sprinkler_on", "sprinkler_force_on"):
                cyclic_engine.set_manual_sprinkler(True)
            elif action in ("sprinkler_off", "sprinkler_force_off"):
                cyclic_engine.set_manual_sprinkler(False)

            broadcast_current_state()

        # ── 2. CONFIG & SETPOINTS UPDATE TOPICS ────────────────────────────
        elif topic.endswith(("/config/update", "/setpoints/update", "/setpoints/set", "/setpoints")):
            sys_cfg = data.get("system_config", data.get("config"))
            if isinstance(sys_cfg, dict) and sys_cfg:
                system_config.update(sys_cfg)
                save_json(CONFIG_FILE, system_config)
            else:
                root_keys = ("target_ec", "ec_tolerance", "target_ph", "ph_tolerance",
                             "injection_sec", "mixing_sec", "zone_mode", "zone_duration_min",
                             "fert_duration_sec", "irrig_duration_sec", "sv1_delay_sec")
                extracted = {k: data[k] for k in root_keys if k in data}
                if extracted:
                    system_config.update(extracted)
                    save_json(CONFIG_FILE, system_config)

            cyc_cfg = data.get("cyclic_timers", data.get("settings", {}).get("cyclic_timers") if isinstance(data.get("settings"), dict) else None)
            if isinstance(cyc_cfg, dict):
                for k, v in cyc_cfg.items():
                    if k in cyclic_timer_cfg and isinstance(v, dict):
                        cyclic_timer_cfg[k].update(v)
                save_json(TIMERS_FILE, cyclic_timer_cfg)

            clim_cfg = data.get("climate_setpoints", data.get("setpoints", data.get("settings", {}).get("climate_setpoints") if isinstance(data.get("settings"), dict) else None))
            if isinstance(clim_cfg, dict):
                climate_setpoints.update(clim_cfg)
                save_json(CLIMATE_CONFIG_FILE, climate_setpoints)

            logging.info("MQTT setpoints/config updated from remote broker")
            broadcast_current_state()

        # ── 3. TWO-WAY SYNC REQUEST ─────────────────────────────────────────
        elif topic.endswith(("/request_sync", "/setpoints/request_sync")):
            logging.info("MQTT sync requested by remote dashboard/backend")
            broadcast_current_state()

    except Exception:
        logging.exception("MQTT message processing failed")

def mqtt_inbound_dispatcher():
    while running:
        try:
            item = mqtt_inbound_queue.get(timeout=1.0)
            _apply_mqtt_message(*item)
            mqtt_inbound_queue.task_done()
        except queue.Empty:
            continue
        except Exception:
            logging.exception("Error in mqtt inbound dispatcher")

def process_mqtt_inbound_queue(max_messages=10):
    for _ in range(max_messages):
        try:
            item = mqtt_inbound_queue.get_nowait()
        except queue.Empty: break
        try: _apply_mqtt_message(*item)
        finally: mqtt_inbound_queue.task_done()

def mqtt_heartbeat_worker():
    while running:
        time.sleep(10)
        if not running: break
        if is_mqtt_connected and control_client:
            try:
                now = datetime.datetime.now()
                hb = {"device": DEVICE_NAME, "status": "online", "timestamp": now.isoformat()}
                control_client.publish(f"inhydro/{DEVICE_NAME}/heartbeat", json.dumps(hb), qos=0)
            except Exception: pass

def mqtt_telemetry_streamer():
    last_local = 0.0
    while running:
        time.sleep(5)
        if not running: break
        if is_mqtt_connected: broadcast_current_state()
        elif time.monotonic() - last_local >= 5:
            save_local_telemetry()
            last_local = time.monotonic()

def sync_offline_data_worker():
    while running:
        time.sleep(15)
        if not running or not is_mqtt_connected or control_client is None: continue
        try:
            with local_log_lock:
                if os.path.exists(ACTIVE_LOG_FILE) and os.path.getsize(ACTIVE_LOG_FILE) > 0:
                    rotated = os.path.join(LOG_DIR, f"log_{int(time.time())}_{_uuid.uuid4().hex[:5]}.jsonl")
                    os.replace(ACTIVE_LOG_FILE, rotated)
            files = sorted(f for f in os.listdir(LOG_DIR) if f.startswith("log_") and f.endswith(".jsonl"))
            for filename in files:
                path = os.path.join(LOG_DIR, filename)
                sent_all = True
                with local_log_lock:
                    if not os.path.exists(path): continue
                    with open(path, "r", encoding="utf-8") as stream:
                        while True:
                            lines = [stream.readline().strip() for _ in range(50)]
                            lines = [l for l in lines if l]
                            if not lines: break
                            if not is_mqtt_connected: sent_all = False; break
                            try:
                                batch = [json.loads(l) for l in lines]
                                info = control_client.publish(f"inhydro/{DEVICE_NAME}/telemetry/live", json.dumps(batch), qos=1)
                                if hasattr(info, "wait_for_publish"): info.wait_for_publish(timeout=5)
                            except Exception: sent_all = False; break
                if sent_all:
                    with local_log_lock:
                        if os.path.exists(path): os.remove(path)
        except Exception: pass

keypad_modal = None
def make_modal_fullscreen(win, root_win):
    win.configure(bg=COLOR_BG_LIGHT)
    if root_win:
        try: win.transient(root_win)
        except Exception: pass
    sw, sh = 1024, 600
    win.geometry(f"{sw}x{sh}+0+0")
    win.lift()
    win.update_idletasks()
    try: win.grab_set()
    except Exception: pass
    win.focus_force()

def open_almora_keypad(title_text, initial_value, callback_on_confirm, mode="numeric", root_window=None):
    global keypad_modal
    if root_window is None: root_window = app
    if keypad_modal and keypad_modal.winfo_exists():
        try: keypad_modal.destroy()
        except Exception: pass

    keypad_modal = tk.Toplevel(root_window)
    make_modal_fullscreen(keypad_modal, root_window)

    kp_main = tk.Frame(keypad_modal, bg=COLOR_BG_LIGHT)
    kp_main.pack(fill="both", expand=True, pady=(25, 10))
    entered_val = str(initial_value)

    tk.Label(kp_main, text=title_text.upper(), font=("Helvetica", 16, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_BG_LIGHT).pack(pady=(4, 2))
    lbl_disp = tk.Label(kp_main, text=entered_val, font=("Arial", 24, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_INHYDRO_WATER_BG, width=22, relief="sunken", bd=2)
    lbl_disp.pack(pady=4)

    def press(ch):
        nonlocal entered_val
        if len(entered_val) < 20: entered_val += str(ch); lbl_disp.config(text=entered_val)
    def back():
        nonlocal entered_val
        entered_val = entered_val[:-1]; lbl_disp.config(text=entered_val)
    def clear():
        nonlocal entered_val
        entered_val = ""; lbl_disp.config(text="")
    def set_time_value(value):
        nonlocal entered_val
        entered_val = str(value)
        lbl_disp.config(text=entered_val)
    def confirm():
        if keypad_modal and keypad_modal.winfo_exists(): keypad_modal.destroy()
        callback_on_confirm(entered_val.strip())
    def cancel():
        if keypad_modal and keypad_modal.winfo_exists(): keypad_modal.destroy()

    btns_f = tk.Frame(kp_main, bg=COLOR_BG_LIGHT)
    btns_f.pack(pady=6)

    if mode == "numeric":
        grid = [('7',0,0),('8',0,1),('9',0,2),('4',1,0),('5',1,1),('6',1,2),('1',2,0),('2',2,1),('3',2,2),('.',3,0),('0',3,1),('DEL',3,2)]
        for t, r, c in grid:
            cmd = back if t == 'DEL' else lambda x=t: press(x)
            bg_c = "#F97316" if t == 'DEL' else "white"
            tk.Button(btns_f, text=t, font=("Arial", 18, "bold"), width=7, height=1, bg=bg_c, fg="white" if t=='DEL' else COLOR_INHYDRO_NAVY, relief="raised", bd=1, command=cmd).grid(row=r, column=c, padx=6, pady=3)
    elif mode == "time":
        sf = tk.Frame(btns_f, bg=COLOR_BG_LIGHT); sf.grid(row=0, column=0, columnspan=4, pady=(0, 4))
        for ts in ["06:00", "08:00", "12:00", "15:00", "18:00", "21:00"]:
            tk.Button(sf, text=ts, font=("Helvetica", 11, "bold"), bg=COLOR_INHYDRO_WATER_BG, fg=COLOR_INHYDRO_NAVY, relief="flat", padx=8, pady=4, command=lambda x=ts: set_time_value(x)).pack(side="left", padx=3)
        time_grid = [('7',1,0),('8',1,1),('9',1,2),(':',1,3),('4',2,0),('5',2,1),('6',2,2),('00',2,3),('1',3,0),('2',3,1),('3',3,2),('CLR',3,3),('0',4,0),('0',4,1),(':',4,2),('DEL',4,3)]
        for t, r, c in time_grid:
            if t == 'CLR': cmd, bg, fg = clear, COLOR_DANGER, "white"
            elif t == 'DEL': cmd, bg, fg = back, "#F97316", "white"
            else: cmd, bg, fg = lambda x=t: press(x), "white", COLOR_INHYDRO_NAVY
            tk.Button(btns_f, text=t, font=("Arial", 16, "bold"), bg=bg, fg=fg, width=7, height=1, relief="raised", bd=1, command=cmd).grid(row=r, column=c, padx=6, pady=3)

    act_f = tk.Frame(kp_main, bg=COLOR_BG_LIGHT); act_f.pack(pady=10)
    tk.Button(act_f, text="CLEAR", font=("Helvetica", 12, "bold"), bg=COLOR_DANGER, fg="white", width=12, command=clear).pack(side="left", padx=6)
    tk.Button(act_f, text="SAVE", font=("Helvetica", 12, "bold"), bg=COLOR_INHYDRO_GREEN, fg="white", width=12, command=confirm).pack(side="left", padx=6)
    tk.Button(act_f, text="CANCEL", font=("Helvetica", 12, "bold"), bg=COLOR_OFF, fg="white", width=12, command=cancel).pack(side="left", padx=6)

class IntegratedHMIApp(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title("InHydro - 32-Channel Fertigation & Climate Controller")
        self.configure(bg=COLOR_BG_LIGHT)
        
       # self.attributes("-fullscreen", True)
       #self.bind("<Escape>", lambda e: self.attributes("-fullscreen", not self.attributes("-fullscreen")))
        self.geometry("1024x600+100+100")

        self.bind("<Escape>", lambda e: self.attributes("-fullscreen", not self.attributes("-fullscreen")))
        self.current_screen_key = "main_selector"
        self.screens = {}
        self._last_ui_refresh = 0.0
        self._tick_after_id = None
        self._closing = False

        self._build_header()
        self._build_bottom_dock()

        self.container = tk.Frame(self, bg=COLOR_BG_LIGHT)
        self.container.pack(fill="both", expand=True, padx=8, pady=2)

        self.screens["main_selector"]      = self._create_main_selector_screen(self.container)
        self.screens["fert_dashboard"]     = self._create_fert_dashboard_screen(self.container)
        self.screens["config_hub"]         = self._create_config_hub_screen(self.container)
        self.screens["fert_settings"]      = self._create_fert_settings_screen(self.container)
        self.screens["sprinkler_settings"] = self._create_sprinkler_settings_screen(self.container)
        self.screens["climate_monitoring"] = self._create_climate_monitoring_screen(self.container)
        self.screens["climate_settings"]   = self._create_climate_settings_screen(self.container)
        self.screens["sensor_settings"]    = self._create_sensor_settings_screen(self.container)

        self.show_screen("main_selector")
        self.after(200, self._tick)

    def _secret_exit_tap(self, event=None):
        now = time.time()
        if now - self._last_tap_time < 1.5:
            self._clock_taps += 1
        else:
            self._clock_taps = 1
        self._last_tap_time = now
        if self._clock_taps >= 5:
            self._clock_taps = 0
            try:
                subprocess.Popen(["sudo", "-n", "systemctl", "stop", "inhydro_hmi.service"])
            except Exception:
                pass
            os._exit(0)

    def _build_header(self):
        h = tk.Frame(self, bg="white", height=48); h.pack(fill="x", side="top", pady=(0, 1)); h.pack_propagate(False)
        self.lbl_clock = tk.Label(h, text="", font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", justify="left", padx=6, pady=2)
        self.lbl_clock.place(relx=0.0, rely=0.5, anchor="w", x=6)
        self._clock_taps = 0
        self._last_tap_time = 0.0
        self.lbl_clock.bind("<Button-1>", self._secret_exit_tap)

        self.lbl_header_sensors = tk.Label(
            h,
            text="T: -- °C | H: -- % | EC: -- mS | pH: --",
            font=("Helvetica", 9, "bold"),
            fg=COLOR_INHYDRO_NAVY_DARK,
            bg=COLOR_INHYDRO_WATER_BG,
            padx=10,
            pady=4,
            relief="groove",
            bd=1,
        )
        self.lbl_header_sensors.place(relx=0.13, rely=0.5, anchor="w")

        self.lbl_header_title = tk.Label(h, text="INHYDRO AUTOMATION & CLIMATE CONTROL", font=("Helvetica", 11, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white")
        self.lbl_header_title.place(relx=0.67, rely=0.5, anchor="center")

        if PIL_AVAILABLE and os.path.exists(LOGO_PATH):
            try:
                img = Image.open(LOGO_PATH)
                img.thumbnail((110, 34), Image.Resampling.LANCZOS)
                self.logo_img = ImageTk.PhotoImage(img)
                tk.Label(h, image=self.logo_img, bg="white").place(relx=1.0, rely=0.5, anchor="e", x=-12)
            except Exception: pass

    def _build_bottom_dock(self):
        self.dock = tk.Frame(self, bg="white", height=52, bd=1, relief="solid", padx=8); self.dock.pack(fill="x", side="bottom"); self.dock.pack_propagate(False)
        self.dock_nav_frame = tk.Frame(self.dock, bg="white")

        self.btn_dock_main = tk.Button(self.dock_nav_frame, text="🏠 MAIN MENU", font=("Helvetica", 11, "bold"), bg=COLOR_INHYDRO_NAVY, fg="white", padx=12, pady=4, command=lambda: self.show_screen("main_selector"))
        self.btn_dock_to_fert = tk.Button(self.dock_nav_frame, text="💧 FERT & IRRIG DASHBOARD", font=("Helvetica", 11, "bold"), bg=COLOR_INHYDRO_GREEN, fg="white", padx=12, pady=4, command=lambda: self.show_screen("fert_dashboard"))
        self.btn_dock_to_config = tk.Button(self.dock_nav_frame, text="⚙ CONFIGURATION", font=("Helvetica", 11, "bold"), bg=COLOR_INHYDRO_WATER, fg="white", padx=12, pady=4, command=lambda: self.show_screen("config_hub"))

        self.btn_dock_stop = tk.Button(self.dock, text="🛑 ALL OFF", font=("Helvetica", 11, "bold"), bg=COLOR_DANGER, fg="white", padx=16, pady=4, command=self.emergency_stop)

    def emergency_stop(self):
        process_engine.stop_cycle(user_aborted=True)
        climate_engine.set_manual_fogger(False)
        climate_engine.set_manual_acf(False)
        cyclic_engine.set_manual_sprinkler(False)
        hw.emergency_all_off()

    def show_screen(self, screen_key: str):
        if screen_key not in self.screens: return
        for s in self.screens.values(): s.pack_forget()
        self.screens[screen_key].pack(fill="both", expand=True)
        self.current_screen_key = screen_key

        self.dock_nav_frame.pack_forget()
        self.btn_dock_stop.pack_forget()
        for b in [self.btn_dock_main, self.btn_dock_to_fert, self.btn_dock_to_config]:
            b.pack_forget()

        if screen_key == "main_selector":
            self.lbl_header_title.config(text="INHYDRO 32-CHANNEL AUTOMATION & CLIMATE CONTROL")
            self.btn_dock_stop.pack(anchor="center", pady=4)
        else:
            self.lbl_header_title.config(text="INHYDRO AUTOMATION & CLIMATE CONTROL")
            self.btn_dock_stop.pack(side="right", padx=6, pady=4)
            self.dock_nav_frame.pack(side="left", anchor="w", fill="x", expand=True, padx=(4, 0), pady=4)
            for b in [self.btn_dock_main, self.btn_dock_to_fert, self.btn_dock_to_config]:
                b.pack(side="left", padx=4, pady=2)

    def _create_main_selector_screen(self, parent):
        f = tk.Frame(parent, bg=COLOR_BG_LIGHT)
        g = tk.Frame(f, bg=COLOR_BG_LIGHT); g.pack(fill="both", expand=True, padx=16, pady=12)
        g.columnconfigure(0, weight=1, uniform="sel"); g.columnconfigure(1, weight=1, uniform="sel"); g.rowconfigure(0, weight=1)

        c1 = tk.Frame(g, bg=COLOR_INHYDRO_NAVY, bd=4, relief="raised"); c1.grid(row=0, column=0, padx=10, pady=8, sticky="nsew")
        i1 = tk.Frame(c1, bg=COLOR_INHYDRO_NAVY); i1.pack(expand=True, fill="both", padx=16, pady=16)
        tk.Label(i1, text="FERTIGATION, EC/pH &\nIRRIGATION (32-CH)", font=("Helvetica", 20, "bold"), fg="white", bg=COLOR_INHYDRO_NAVY, justify="center").pack(anchor="center", pady=4)
        tk.Label(i1, text="• Tankless Closed-Loop Dosing (EC & pH Feedback)\n• 3-Sec Injection / 15-Sec Mixing Pause Loop\n• Zone Selection (Zone 1-4) & Simultaneous/Sequential\n• Sprinkler Cyclic Scheduler & 32-Relay Matrix", font=("Helvetica", 10), fg=COLOR_INHYDRO_WATER_BG, bg=COLOR_INHYDRO_NAVY, justify="left").pack(anchor="center", pady=4)
        b1 = tk.Label(i1, text="ENTER FERTIGATION & DOSING ▶", font=("Helvetica", 12, "bold"), fg="white", bg=COLOR_INHYDRO_GREEN, bd=2, relief="raised", padx=12, pady=6)
        b1.pack(side="bottom", fill="x")

        c2 = tk.Frame(g, bg=COLOR_INHYDRO_NAVY, bd=4, relief="raised"); c2.grid(row=0, column=1, padx=10, pady=8, sticky="nsew")
        i2 = tk.Frame(c2, bg=COLOR_INHYDRO_NAVY); i2.pack(expand=True, fill="both", padx=16, pady=16)
        tk.Label(i2, text="CLIMATE & SENSOR\nCONTROLLER", font=("Helvetica", 20, "bold"), fg="white", bg=COLOR_INHYDRO_NAVY, justify="center").pack(anchor="center", pady=(2, 4))

        m_box = tk.Frame(i2, bg=COLOR_INHYDRO_NAVY_DARK, bd=2, relief="sunken", padx=8, pady=4); m_box.pack(fill="x", pady=4)
        m_box.columnconfigure(0, weight=1, uniform="mcol"); m_box.columnconfigure(1, weight=1, uniform="mcol"); m_box.columnconfigure(2, weight=1, uniform="mcol"); m_box.columnconfigure(3, weight=1, uniform="mcol")

        tb = tk.Frame(m_box, bg=COLOR_INHYDRO_NAVY_DARK); tb.grid(row=0, column=0, padx=2, sticky="nsew")
        tk.Label(tb, text="TEMP", font=("Helvetica", 8, "bold"), fg=COLOR_INHYDRO_WATER, bg=COLOR_INHYDRO_NAVY_DARK).pack()
        self.lbl_main_temp = tk.Label(tb, text="-- °C", font=("Helvetica", 12, "bold"), fg="white", bg=COLOR_INHYDRO_NAVY_DARK); self.lbl_main_temp.pack()

        hb = tk.Frame(m_box, bg=COLOR_INHYDRO_NAVY_DARK); hb.grid(row=0, column=1, padx=2, sticky="nsew")
        tk.Label(hb, text="HUMIDITY", font=("Helvetica", 8, "bold"), fg=COLOR_INHYDRO_GREEN, bg=COLOR_INHYDRO_NAVY_DARK).pack()
        self.lbl_main_humi = tk.Label(hb, text="-- %", font=("Helvetica", 12, "bold"), fg="white", bg=COLOR_INHYDRO_NAVY_DARK); self.lbl_main_humi.pack()

        ecb = tk.Frame(m_box, bg=COLOR_INHYDRO_NAVY_DARK); ecb.grid(row=0, column=2, padx=2, sticky="nsew")
        tk.Label(ecb, text="EC", font=("Helvetica", 8, "bold"), fg="#F59E0B", bg=COLOR_INHYDRO_NAVY_DARK).pack()
        self.lbl_main_ec = tk.Label(ecb, text="-- mS", font=("Helvetica", 12, "bold"), fg="white", bg=COLOR_INHYDRO_NAVY_DARK); self.lbl_main_ec.pack()

        phb = tk.Frame(m_box, bg=COLOR_INHYDRO_NAVY_DARK); phb.grid(row=0, column=3, padx=2, sticky="nsew")
        tk.Label(phb, text="pH", font=("Helvetica", 8, "bold"), fg="#EC4899", bg=COLOR_INHYDRO_NAVY_DARK).pack()
        self.lbl_main_ph = tk.Label(phb, text="-- pH", font=("Helvetica", 12, "bold"), fg="white", bg=COLOR_INHYDRO_NAVY_DARK); self.lbl_main_ph.pack()

        tk.Label(i2, text="• Fogger & ACF Fan Hysteresis Control\n• Fan Pads & Sprinkler Cyclic Schedulers\n• Live Sensor Telemetry & MQTT Sync", font=("Helvetica", 10), fg=COLOR_INHYDRO_WATER_BG, bg=COLOR_INHYDRO_NAVY, justify="left").pack(anchor="center", pady=4)
        b2 = tk.Label(i2, text="ENTER CLIMATE MONITOR ▶", font=("Helvetica", 12, "bold"), fg="white", bg=COLOR_INHYDRO_GREEN, bd=2, relief="raised", padx=12, pady=6)
        b2.pack(side="bottom", fill="x")

        for w in [c1, i1, b1]: w.bind("<Button-1>", lambda e: self.show_screen("fert_dashboard"))
        for w in [c2, i2, b2, m_box]: w.bind("<Button-1>", lambda e: self.show_screen("climate_monitoring"))
        return f

    def _create_config_hub_screen(self, parent):
        f = tk.Frame(parent, bg=COLOR_BG_LIGHT)
        body = tk.LabelFrame(f, text=" SYSTEM CONFIGURATION HUB ", font=("Helvetica", 12, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", bd=2)
        body.pack(fill="both", expand=True, padx=16, pady=12)

        body.columnconfigure(0, weight=1, uniform="chub"); body.columnconfigure(1, weight=1, uniform="chub")
        body.rowconfigure(0, weight=1, uniform="rhub"); body.rowconfigure(1, weight=1, uniform="rhub")

        def make_hub_card(r, c, title, desc, screen_key, bg_color):
            card = tk.Frame(body, bg=bg_color, bd=3, relief="raised", cursor="hand2")
            card.grid(row=r, column=c, padx=10, pady=8, sticky="nsew")
            inner = tk.Frame(card, bg=bg_color); inner.pack(expand=True, fill="both", padx=12, pady=12)
            tk.Label(inner, text=title, font=("Helvetica", 14, "bold"), fg="white", bg=bg_color).pack(anchor="center", pady=2)
            tk.Label(inner, text=desc, font=("Helvetica", 10), fg=COLOR_INHYDRO_WATER_BG, bg=bg_color, justify="center").pack(anchor="center", pady=2)
            tk.Label(inner, text="OPEN SETTINGS ▶", font=("Helvetica", 11, "bold"), fg="white", bg=COLOR_INHYDRO_GREEN, padx=8, pady=4, relief="raised").pack(side="bottom", pady=4)
            
            for w in [card, inner]:
                w.bind("<Button-1>", lambda e, sk=screen_key: self.show_screen(sk))
            for child in inner.winfo_children():
                child.bind("<Button-1>", lambda e, sk=screen_key: self.show_screen(sk))

        make_hub_card(0, 0, "🎛 DOSING & TIMERS", "Target EC, pH, Tolerance, Injection/Mixing Time,\nSequence Durations & Zone Execution Modes", "fert_settings", COLOR_INHYDRO_NAVY)
        make_hub_card(0, 1, "🚿 SPRINKLER SETTINGS", "Independent Sprinkler Cyclic Scheduler,\nWindow Start/Stop, ON/OFF Duration & Manual Override", "sprinkler_settings", "#D97706")
        make_hub_card(1, 0, "🌤 CLIMATE SETTINGS", "Fogger Trigger Modes (Sensor/Cyclic/Both),\nDay/Night Windows, H_Min/Max & ACF Temp Min/Max", "climate_settings", COLOR_INHYDRO_GREEN_DARK)
        make_hub_card(1, 1, "📡 SENSOR & MODBUS", "Serial Port Paths & Modbus Slave IDs\nfor MD02 Sensor, EC Sensor & pH Sensor", "sensor_settings", COLOR_INHYDRO_NAVY_DARK)

        return f

    def _create_fert_dashboard_screen(self, parent):
        f = tk.Frame(parent, bg=COLOR_BG_LIGHT)
        b = tk.Frame(f, bg=COLOR_BG_LIGHT); b.pack(fill="both", expand=True, padx=8, pady=2)
        b.columnconfigure(0, weight=1, uniform="fcol"); b.columnconfigure(1, weight=1, uniform="fcol")

        col_l = tk.Frame(b, bg=COLOR_BG_LIGHT); col_l.grid(row=0, column=0, sticky="nsew", padx=4)
        c_status = tk.LabelFrame(col_l, text=" TANKLESS FERTIGATION PROCESS MONITOR ", font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", bd=2)
        c_status.pack(fill="x", pady=2)

        self.lbl_fert_mode = tk.Label(c_status, text="MODE: IDLE", font=("Helvetica", 14, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white")
        self.lbl_fert_mode.pack(anchor="w", padx=8, pady=(4, 1))
        self.lbl_fert_desc = tk.Label(c_status, text="System Standby", font=("Helvetica", 10), fg=COLOR_INHYDRO_NAVY_DARK, bg="white", justify="left", wraplength=400)
        self.lbl_fert_desc.pack(anchor="w", padx=8, pady=(0, 2))

        sens_bar = tk.Frame(c_status, bg=COLOR_INHYDRO_WATER_BG, padx=4, pady=4, relief="sunken", bd=1)
        sens_bar.pack(fill="x", padx=6, pady=2)
        self.lbl_dash_ec = tk.Label(sens_bar, text="EC: -- mS/cm", font=("Helvetica", 11, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_INHYDRO_WATER_BG)
        self.lbl_dash_ec.pack(side="left", padx=8)
        self.lbl_dash_ph = tk.Label(sens_bar, text="pH: --", font=("Helvetica", 11, "bold"), fg=COLOR_INHYDRO_GREEN_DARK, bg=COLOR_INHYDRO_WATER_BG)
        self.lbl_dash_ph.pack(side="right", padx=8)

        self.lbl_fert_elapsed = tk.Label(c_status, text="Elapsed: 0s", font=("Helvetica", 11, "bold"), fg="#D97706", bg="white")
        self.lbl_fert_elapsed.pack(anchor="w", padx=8, pady=(1, 4))

        zone_frame = tk.LabelFrame(col_l, text=" ZONE SELECTION (SELECT ZONES FOR RUN) ", font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_GREEN, bg="white", bd=2)
        zone_frame.pack(fill="x", pady=2, padx=2)

        self.zone_vars = {}
        z_inner = tk.Frame(zone_frame, bg="white"); z_inner.pack(fill="x", padx=4, pady=4)
        
        zone_mapping = [("Zone 1 (ZV-1)", 6), ("Zone 2 (ZV-2)", 7), ("Zone 3 (ZV-3)", 8), ("Zone 4 (ZV-4)", 9)]
        for z_label, z_ch in zone_mapping:
            var = tk.BooleanVar(value=True)
            self.zone_vars[z_ch] = var
            chk = tk.Checkbutton(z_inner, text=z_label, variable=var, font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", selectcolor=COLOR_INHYDRO_WATER_BG)
            chk.pack(side="left", expand=True, padx=1)

        btn_box = tk.Frame(col_l, bg=COLOR_BG_LIGHT)
        btn_box.pack(fill="x", pady=2)
        tk.Button(btn_box, text="▶ START FERTIGATION", font=("Helvetica", 10, "bold"), bg=COLOR_INHYDRO_NAVY, fg="white", height=2, command=self._start_fert_selected).pack(side="left", fill="x", expand=True, padx=2)
        tk.Button(btn_box, text="▶ START IRRIGATION", font=("Helvetica", 10, "bold"), bg=COLOR_INHYDRO_GREEN, fg="white", height=2, command=self._start_irrig_selected).pack(side="left", fill="x", expand=True, padx=2)
        tk.Button(col_l, text="⏹ STOP CURRENT CYCLE", font=("Helvetica", 10, "bold"), bg=COLOR_DANGER, fg="white", height=2, command=lambda: process_engine.stop_cycle(user_aborted=True)).pack(fill="x", pady=2)

        col_r = tk.Frame(b, bg=COLOR_BG_LIGHT); col_r.grid(row=0, column=1, sticky="nsew", padx=4)
        c_relays = tk.LabelFrame(col_r, text=" 32-CHANNEL RELAYS STATUS MATRIX ", font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", bd=2)
        c_relays.pack(fill="both", expand=True, pady=2)

        canvas = tk.Canvas(c_relays, bg="white", highlightthickness=0)
        scrollbar = ttk.Scrollbar(c_relays, orient="vertical", command=canvas.yview)
        self.relay_grid_frame = tk.Frame(canvas, bg="white")
        self.relay_grid_frame.bind("<Configure>", lambda e: canvas.configure(scrollregion=canvas.bbox("all")))
        canvas.create_window((0, 0), window=self.relay_grid_frame, anchor="nw")
        canvas.configure(yscrollcommand=scrollbar.set)
        canvas.pack(side="left", fill="both", expand=True, padx=2, pady=2)
        scrollbar.pack(side="right", fill="y")

        self.valves_badges = {}
        self.relay_grid_frame.columnconfigure(0, weight=1); self.relay_grid_frame.columnconfigure(1, weight=1)

        for ch_idx in range(32):
            box = tk.Frame(self.relay_grid_frame, bg=COLOR_BG_LIGHT, bd=1, relief="solid", padx=4, pady=2)
            box.grid(row=ch_idx//2, column=ch_idx%2, padx=2, pady=2, sticky="nsew")
            tk.Label(box, text=RELAY_NAMES.get(ch_idx, f"Ch {ch_idx+1}"), font=("Helvetica", 8, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_BG_LIGHT).pack(side="left")
            badge = tk.Label(box, text="OFF", font=("Helvetica", 8, "bold"), fg="white", bg=COLOR_OFF, width=4, relief="raised")
            badge.pack(side="right")
            self.valves_badges[ch_idx] = badge

        return f

    def _get_selected_zones(self):
        zones = [ch for ch, var in self.zone_vars.items() if var.get()]
        if not zones:
            zones = [6, 7, 8, 9]
        return zones

    def _start_fert_selected(self):
        zones = self._get_selected_zones()
        ok, msg = process_engine.start_fertigation(zones=zones)
        if not ok: messagebox.showwarning("Notice", msg)

    def _start_irrig_selected(self):
        zones = self._get_selected_zones()
        ok, msg = process_engine.start_irrigation(zones=zones)
        if not ok: messagebox.showwarning("Notice", msg)

    def _create_fert_settings_screen(self, parent):
        f = tk.Frame(parent, bg=COLOR_BG_LIGHT)
        body = tk.Frame(f, bg=COLOR_BG_LIGHT); body.pack(fill="both", expand=True, padx=8, pady=4)
        body.columnconfigure(0, weight=1, uniform="scol"); body.columnconfigure(1, weight=1, uniform="scol")

        col_l = tk.LabelFrame(body, text=" EC, pH & DOSING TIMERS ", font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", bd=2)
        col_l.grid(row=0, column=0, sticky="nsew", padx=4, pady=2)

        self.fert_setting_labels = {}
        for p_key, p_lbl, p_unit in [
            ("target_ec", "Target EC Setpoint:", "mS/cm"),
            ("ec_tolerance", "EC Tolerance (±):", "mS/cm"),
            ("target_ph", "Target pH Setpoint:", "pH"),
            ("ph_tolerance", "pH Tolerance (±):", "pH"),
            ("injection_sec", "Dosing Injection Time:", "sec"),
            ("mixing_sec", "Mixing / Stabilization Wait:", "sec"),
            ("fert_duration_sec", "Total Fertigation Duration:", "sec"),
            ("irrig_duration_sec", "Total Irrigation Duration:", "sec")
        ]:
            box = tk.Frame(col_l, bg=COLOR_BG_LIGHT, bd=1, relief="solid", padx=6, pady=4); box.pack(fill="x", padx=4, pady=3)
            tk.Label(box, text=p_lbl, font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_BG_LIGHT).pack(side="left")
            lbl_v = tk.Label(box, text=f"{system_config.get(p_key)} {p_unit}", font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_GREEN, bg="white", width=13,padx=4, relief="groove")
            lbl_v.pack(side="right", padx=2)
            self.fert_setting_labels[p_key] = (lbl_v, p_unit)
            box.bind("<Button-1>", lambda e, k=p_key, l=p_lbl: open_almora_keypad(f"EDIT {l}", system_config.get(k), lambda v: self._save_system_param(k, v), mode="numeric", root_window=self))

        col_r = tk.LabelFrame(body, text=" ZONE EXECUTION & CYCLIC SCHEDULERS ", font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_GREEN, bg="white", bd=2)
        col_r.grid(row=0, column=1, sticky="nsew", padx=4, pady=2)

        mode_box = tk.Frame(col_r, bg=COLOR_INHYDRO_WATER_BG, bd=1, relief="solid", padx=6, pady=4); mode_box.pack(fill="x", padx=6, pady=4)
        tk.Label(mode_box, text="Zone Execution Mode:", font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_INHYDRO_WATER_BG).pack(side="left")
        self.btn_zone_mode = tk.Button(mode_box, text=str(system_config.get("zone_mode", "SIMULTANEOUS")), font=("Helvetica", 10, "bold"), bg=COLOR_INHYDRO_GREEN, fg="white", width=12, command=self._toggle_zone_mode)
        self.btn_zone_mode.pack(side="right")

        for mode_k, title_text in [("fertigation", "Cyclic Fertigation"), ("irrigation", "Cyclic Irrigation")]:
            sec = tk.LabelFrame(col_r, text=f" {title_text.upper()} ", font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_GREEN, bg=COLOR_INHYDRO_WATER_BG)
            sec.pack(fill="x", padx=6, pady=4)
            cfg = cyclic_timer_cfg.get(mode_k, {})
            r_en = tk.Frame(sec, bg=COLOR_INHYDRO_WATER_BG); r_en.pack(fill="x", padx=4, pady=2)
            tk.Label(r_en, text="Automation Mode:", font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_INHYDRO_WATER_BG).pack(side="left")
            btn_en = tk.Button(r_en, text="ENABLED" if cfg.get("enabled", False) else "DISABLED", font=("Helvetica", 9, "bold"), bg=COLOR_INHYDRO_GREEN if cfg.get("enabled", False) else COLOR_DANGER, fg="white", width=9)
            btn_en.config(command=lambda m=mode_k, b=btn_en: self._toggle_cyclic(m, b))
            btn_en.pack(side="right")

            def make_time_row(parent_f, lbl_txt, p_sub_key, is_time=True):
                r_w = tk.Frame(parent_f, bg=COLOR_INHYDRO_WATER_BG); r_w.pack(fill="x", padx=4, pady=1)
                tk.Label(r_w, text=lbl_txt, font=("Helvetica", 8, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_INHYDRO_WATER_BG).pack(side="left")
                val_s = str(cfg.get(p_sub_key, "06:00" if is_time else "5.0"))
                l_cell = tk.Label(r_w, text=val_s, font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_GREEN, bg="white", width=7, relief="groove")
                l_cell.pack(side="right")
                l_cell.bind("<Button-1>", lambda e, m=mode_k, sk=p_sub_key, ls=val_s, lt=lbl_txt: open_almora_keypad(f"{title_text}: {lt}", ls, lambda nv: self._save_cyclic_param(m, sk, nv, l_cell), mode="time" if is_time else "numeric", root_window=self))

            make_time_row(sec, "Window Start Time:", "start_time", is_time=True)
            make_time_row(sec, "Window Stop Time:",  "stop_time",  is_time=True)
            make_time_row(sec, "Cycle ON (Min):",    "on_min",     is_time=False)
            make_time_row(sec, "Cycle OFF (Min):",   "off_min",    is_time=False)

        return f

    def _toggle_zone_mode(self):
        cur = str(system_config.get("zone_mode", "SIMULTANEOUS")).upper()
        new_mode = "SEQUENTIAL" if cur == "SIMULTANEOUS" else "SIMULTANEOUS"
        system_config["zone_mode"] = new_mode
        save_json(CONFIG_FILE, system_config)
        self.btn_zone_mode.config(text=new_mode)

    def _save_system_param(self, key, val_str):
        try:
            val = float(val_str) if "." in val_str or key in ("target_ec", "ec_tolerance", "target_ph", "ph_tolerance", "injection_sec", "mixing_sec") else int(val_str)
            system_config[key] = val
            save_json(CONFIG_FILE, system_config)
            if key in self.fert_setting_labels:
                lbl, unit = self.fert_setting_labels[key]
                lbl.config(text=f"{val} {unit}")
            broadcast_current_state()
        except Exception as e:
            messagebox.showerror("Error", f"Invalid numeric value: {e}")

    def _toggle_cyclic(self, mode_key, btn):
        cur = cyclic_timer_cfg.get(mode_key, {}).get("enabled", False)
        cyclic_timer_cfg[mode_key]["enabled"] = not cur
        save_json(TIMERS_FILE, cyclic_timer_cfg)
        btn.config(text="ENABLED" if not cur else "DISABLED", bg=COLOR_INHYDRO_GREEN if not cur else COLOR_DANGER)

    def _save_cyclic_param(self, mode_key, sub_key, val_str, lbl):
        try:
            val = str(val_str).strip() if "time" in sub_key else float(val_str)
            cyclic_timer_cfg[mode_key][sub_key] = val
            save_json(TIMERS_FILE, cyclic_timer_cfg)
            lbl.config(text=str(val))
        except Exception: pass

    def _create_sprinkler_settings_screen(self, parent):
        f = tk.Frame(parent, bg=COLOR_BG_LIGHT)
        body = tk.LabelField = tk.LabelFrame(f, text=" INDEPENDENT SPRINKLER CYCLIC SCHEDULER ", font=("Helvetica", 11, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", bd=2)
        body.pack(fill="both", expand=True, padx=16, pady=12)

        cfg = cyclic_timer_cfg.get("sprinkler", {})
        r_en = tk.Frame(body, bg=COLOR_INHYDRO_WATER_BG, padx=8, pady=8); r_en.pack(fill="x", padx=10, pady=6)
        tk.Label(r_en, text="Sprinkler Automation Mode:", font=("Helvetica", 11, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_INHYDRO_WATER_BG).pack(side="left")
        btn_en = tk.Button(r_en, text="ENABLED" if cfg.get("enabled", False) else "DISABLED", font=("Helvetica", 11, "bold"), bg=COLOR_INHYDRO_GREEN if cfg.get("enabled", False) else COLOR_DANGER, fg="white", width=10)
        btn_en.config(command=lambda: self._toggle_cyclic("sprinkler", btn_en))
        btn_en.pack(side="right")

        for skey, slbl, stype in [("start_time", "Window Start Time", "time"), ("stop_time", "Window Stop Time", "time"), ("on_min", "Cycle ON Duration (Min)", "numeric"), ("off_min", "Cycle OFF Duration (Min)", "numeric")]:
            box = tk.Frame(body, bg=COLOR_BG_LIGHT, bd=1, relief="solid", padx=8, pady=8); box.pack(fill="x", padx=10, pady=5)
            tk.Label(box, text=slbl, font=("Helvetica", 11, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_BG_LIGHT).pack(side="left")
            val_s = str(cfg.get(skey, "06:00" if stype=="time" else "5.0"))
            lbl = tk.Label(box, text=val_s, font=("Helvetica", 11, "bold"), fg=COLOR_INHYDRO_GREEN, bg="white", width=9, relief="groove")
            lbl.pack(side="right", padx=4)
            lbl.bind("<Button-1>", lambda e, k=skey, ls=val_s, lt=slbl, st=stype: open_almora_keypad(f"SPRINKLER: {lt}", ls, lambda nv: self._save_cyclic_param("sprinkler", k, nv, lbl), mode="time" if st=="time" else "numeric", root_window=self))

        man_box = tk.LabelFrame(body, text=" MANUAL SPRINKLER OVERRIDE ", font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", bd=2)
        man_box.pack(fill="x", padx=10, pady=10)
        tk.Button(man_box, text="AUTO (CYCLIC)", font=("Helvetica", 10, "bold"), bg=COLOR_INHYDRO_NAVY, fg="white", width=10, command=lambda: cyclic_engine.set_manual_sprinkler(None)).pack(side="left", expand=True, padx=3, pady=6)
        tk.Button(man_box, text="FORCE ON", font=("Helvetica", 10, "bold"), bg=COLOR_INHYDRO_GREEN, fg="white", width=10, command=lambda: cyclic_engine.set_manual_sprinkler(True)).pack(side="left", expand=True, padx=3, pady=6)
        tk.Button(man_box, text="FORCE OFF", font=("Helvetica", 10, "bold"), bg=COLOR_DANGER, fg="white", width=10, command=lambda: cyclic_engine.set_manual_sprinkler(False)).pack(side="left", expand=True, padx=3, pady=6)

        return f

    def _create_sensor_settings_screen(self, parent):
        f = tk.Frame(parent, bg=COLOR_BG_LIGHT)
        body = tk.LabelFrame(f, text=" SENSOR & MODBUS CONFIGURATION ", font=("Helvetica", 11, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", bd=2)
        body.pack(fill="both", expand=True, padx=16, pady=12)

        self.sensor_setting_labels = {}
        for p_key, p_lbl, p_mode in [
            ("sensor_port", "MD02 Temp/Humi Port Path:", "text"),
            ("sensor_slave_id", "MD02 Slave ID:", "numeric"),
            ("ec_port", "EC Sensor Port Path:", "text"),
            ("ec_slave_id", "EC Sensor Slave ID:", "numeric"),
            ("ph_port", "pH Sensor Port Path:", "text"),
            ("ph_slave_id", "pH Sensor Slave ID:", "numeric"),
            ("serial_port", "32-Ch Relay Board Port Path:", "text"),
            ("relay_slave_id", "Relay Board Slave ID:", "numeric")
        ]:
            box = tk.Frame(body, bg=COLOR_BG_LIGHT, bd=1, relief="solid", padx=8, pady=6); box.pack(fill="x", padx=10, pady=4)
            tk.Label(box, text=p_lbl, font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_BG_LIGHT).pack(side="left")
            lbl_v = tk.Label(box, text=str(system_config.get(p_key, "")), font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_GREEN, bg="white", width=12, relief="groove")
            lbl_v.pack(side="right", padx=4)
            self.sensor_setting_labels[p_key] = lbl_v
            box.bind("<Button-1>", lambda e, k=p_key, l=p_lbl, m=p_mode: open_almora_keypad(f"EDIT {l}", system_config.get(k), lambda v: self._save_sensor_param(k, v), mode=m, root_window=self))
        return f

    def _save_sensor_param(self, key, val_str):
        try:
            val = str(val_str).strip() if "port" in key else int(val_str)
            system_config[key] = val
            save_json(CONFIG_FILE, system_config)
            if key in self.sensor_setting_labels: self.sensor_setting_labels[key].config(text=str(val))
            broadcast_current_state()
            messagebox.showinfo("Saved", f"Updated {key} to {val}")
        except Exception as e: messagebox.showerror("Error", f"Invalid value: {e}")

    def _create_climate_dashboard_screen(self, parent):
        return self._create_climate_monitoring_screen(parent)

    def _create_climate_monitoring_screen(self, parent):
        f = tk.Frame(parent, bg=COLOR_BG_LIGHT)
        body = tk.Frame(f, bg=COLOR_BG_LIGHT); body.pack(fill="both", expand=True, padx=8, pady=2)
        body.columnconfigure(0, weight=1, uniform="cm"); body.columnconfigure(1, weight=1, uniform="cm")

        col_l = tk.Frame(body, bg=COLOR_BG_LIGHT); col_l.grid(row=0, column=0, sticky="nsew", padx=4, pady=2)

        card_sensor = tk.LabelField = tk.LabelFrame(col_l, text=" CLIMATE & WATER SENSORS LIVE ", font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", bd=2)
        card_sensor.pack(fill="x", pady=(0, 2))

        f_metrics = tk.Frame(card_sensor, bg="white"); f_metrics.pack(fill="x", padx=4, pady=2)
        f_metrics.columnconfigure(0, weight=1, uniform="m"); f_metrics.columnconfigure(1, weight=1, uniform="m")

        c_t = tk.Frame(f_metrics, bg=COLOR_INHYDRO_WATER_BG, bd=2, relief="sunken", padx=4, pady=4)
        c_t.grid(row=0, column=0, padx=2, sticky="nsew")
        tk.Label(c_t, text="TEMPERATURE", font=("Helvetica", 8, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_INHYDRO_WATER_BG).pack()
        self.lbl_clim_pv_temp = tk.Label(c_t, text="-- °C", font=("Helvetica", 16, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_INHYDRO_WATER_BG); self.lbl_clim_pv_temp.pack(pady=1)

        c_h = tk.Frame(f_metrics, bg="#E8F5E9", bd=2, relief="sunken", padx=4, pady=4)
        c_h.grid(row=0, column=1, padx=2, sticky="nsew")
        tk.Label(c_h, text="HUMIDITY", font=("Helvetica", 8, "bold"), fg=COLOR_INHYDRO_GREEN_DARK, bg="#E8F5E9").pack()
        self.lbl_clim_pv_humi = tk.Label(c_h, text="-- %", font=("Helvetica", 16, "bold"), fg=COLOR_INHYDRO_GREEN_DARK, bg="#E8F5E9"); self.lbl_clim_pv_humi.pack(pady=1)

        f_metrics2 = tk.Frame(card_sensor, bg="white"); f_metrics2.pack(fill="x", padx=4, pady=2)
        f_metrics2.columnconfigure(0, weight=1, uniform="m2"); f_metrics2.columnconfigure(1, weight=1, uniform="m2")

        c_ec = tk.Frame(f_metrics2, bg="#FEF3C7", bd=2, relief="sunken", padx=4, pady=4)
        c_ec.grid(row=0, column=0, padx=2, sticky="nsew")
        tk.Label(c_ec, text="WATER EC", font=("Helvetica", 8, "bold"), fg="#D97706", bg="#FEF3C7").pack()
        self.lbl_clim_pv_ec = tk.Label(c_ec, text="-- mS/cm", font=("Helvetica", 16, "bold"), fg="#D97706", bg="#FEF3C7"); self.lbl_clim_pv_ec.pack(pady=1)

        c_ph = tk.Frame(f_metrics2, bg="#FCE7F3", bd=2, relief="sunken", padx=4, pady=4)
        c_ph.grid(row=0, column=1, padx=2, sticky="nsew")
        tk.Label(c_ph, text="WATER pH", font=("Helvetica", 8, "bold"), fg="#DB2777", bg="#FCE7F3").pack()
        self.lbl_clim_pv_ph = tk.Label(c_ph, text="-- pH", font=("Helvetica", 16, "bold"), fg="#DB2777", bg="#FCE7F3"); self.lbl_clim_pv_ph.pack(pady=1)

        card_timers = tk.LabelFrame(col_l, text=" CLIMATE & SPRINKLER STATUS ", font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", bd=2)
        card_timers.pack(fill="both", expand=True, pady=2)

        f_fog = tk.Frame(card_timers, bg=COLOR_BG_LIGHT, bd=1, relief="solid", padx=6, pady=2); f_fog.pack(fill="x", padx=4, pady=2)
        tk.Label(f_fog, text="FOGGER STATUS", font=("Helvetica", 8, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_BG_LIGHT).pack(anchor="w")
        self.lbl_clim_timer_fog_phase = tk.Label(f_fog, text="IDLE / STANDBY", font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_WATER, bg=COLOR_BG_LIGHT)
        self.lbl_clim_timer_fog_phase.pack(anchor="w")

        f_acf = tk.Frame(card_timers, bg=COLOR_INHYDRO_WATER_BG, bd=1, relief="solid", padx=6, pady=2); f_acf.pack(fill="x", padx=4, pady=2)
        tk.Label(f_acf, text="ACF FAN & PADS STATUS", font=("Helvetica", 8, "bold"), fg=COLOR_INHYDRO_GREEN_DARK, bg=COLOR_INHYDRO_WATER_BG).pack(anchor="w")
        self.lbl_clim_timer_acf_phase = tk.Label(f_acf, text="IDLE / STANDBY", font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_GREEN_DARK, bg=COLOR_INHYDRO_WATER_BG)
        self.lbl_clim_timer_acf_phase.pack(anchor="w")

        col_r = tk.Frame(body, bg=COLOR_BG_LIGHT); col_r.grid(row=0, column=1, sticky="nsew", padx=4, pady=2)

        card_fog_act = tk.LabelFrame(col_r, text=" FOGGER MANUAL OVERRIDE ", font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", bd=2)
        card_fog_act.pack(fill="x", pady=(0, 2))
        top_f = tk.Frame(card_fog_act, bg="white"); top_f.pack(fill="x", padx=6, pady=2)
        tk.Label(top_f, text="STATE:", font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white").pack(side="left")
        self.lbl_fog_badge = tk.Label(top_f, text="OFF", font=("Helvetica", 9, "bold"), bg=COLOR_OFF, fg="white", width=7, relief="raised")
        self.lbl_fog_badge.pack(side="right")
        self.lbl_fog_status = tk.Label(card_fog_act, text="IDLE", font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_WATER, bg=COLOR_BG_LIGHT, relief="sunken", anchor="w")
        self.lbl_fog_status.pack(fill="x", padx=6, pady=2)
        f_fctrl = tk.Frame(card_fog_act, bg="white"); f_fctrl.pack(fill="x", padx=6, pady=2)
        tk.Button(f_fctrl, text="AUTO", font=("Helvetica", 9, "bold"), bg=COLOR_INHYDRO_NAVY, fg="white", width=7, command=lambda: (climate_engine.set_manual_fogger(None), broadcast_current_state())).pack(side="left", padx=2)
        tk.Button(f_fctrl, text="FORCE ON", font=("Helvetica", 9, "bold"), bg=COLOR_INHYDRO_GREEN, fg="white", width=8, command=lambda: (climate_engine.set_manual_fogger(True), broadcast_current_state())).pack(side="left", padx=2)
        tk.Button(f_fctrl, text="FORCE OFF", font=("Helvetica", 9, "bold"), bg=COLOR_DANGER, fg="white", width=8, command=lambda: (climate_engine.set_manual_fogger(False), broadcast_current_state())).pack(side="left", padx=2)

        card_acf_act = tk.LabelFrame(col_r, text=" AIR CIRCULATION FAN MANUAL ", font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_GREEN_DARK, bg="white", bd=2)
        card_acf_act.pack(fill="x", pady=2)
        top_a = tk.Frame(card_acf_act, bg="white"); top_a.pack(fill="x", padx=6, pady=2)
        tk.Label(top_a, text="STATE:", font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white").pack(side="left")
        self.lbl_acf_badge = tk.Label(top_a, text="OFF", font=("Helvetica", 9, "bold"), bg=COLOR_OFF, fg="white", width=7, relief="raised")
        self.lbl_acf_badge.pack(side="right")
        self.lbl_acf_status = tk.Label(card_acf_act, text="IDLE", font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_GREEN_DARK, bg=COLOR_BG_LIGHT, relief="sunken", anchor="w")
        self.lbl_acf_status.pack(fill="x", padx=6, pady=2)
        f_actrl = tk.Frame(card_acf_act, bg="white"); f_actrl.pack(fill="x", padx=6, pady=2)
        tk.Button(f_actrl, text="AUTO", font=("Helvetica", 9, "bold"), bg=COLOR_INHYDRO_NAVY, fg="white", width=7, command=lambda: (climate_engine.set_manual_acf(None), broadcast_current_state())).pack(side="left", padx=2)
        tk.Button(f_actrl, text="FORCE ON", font=("Helvetica", 9, "bold"), bg=COLOR_INHYDRO_GREEN, fg="white", width=8, command=lambda: (climate_engine.set_manual_acf(True), broadcast_current_state())).pack(side="left", padx=2)
        tk.Button(f_actrl, text="FORCE OFF", font=("Helvetica", 9, "bold"), bg=COLOR_DANGER, fg="white", width=8, command=lambda: (climate_engine.set_manual_acf(False), broadcast_current_state())).pack(side="left", padx=2)

        return f

    def _bind_click_recursively(self, widget, callback):
        widget.bind("<Button-1>", callback)
        for child in widget.winfo_children():
            self._bind_click_recursively(child, callback)

    def _create_climate_settings_screen(self, parent):
        f = tk.Frame(parent, bg=COLOR_BG_LIGHT)
        body = tk.Frame(f, bg=COLOR_BG_LIGHT); body.pack(fill="both", expand=True, padx=6, pady=2)
        body.columnconfigure(0, weight=5, uniform="cset"); body.columnconfigure(1, weight=4, uniform="cset")

        col_l = tk.LabelFrame(body, text=" FOGGER SETTINGS & 3-WAY TRIGGER MODE ", font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", bd=2)
        col_l.grid(row=0, column=0, sticky="nsew", padx=4, pady=2)

        f_fog_mode = tk.Frame(col_l, bg=COLOR_INHYDRO_WATER_BG, bd=1, relief="solid", padx=4, pady=4); f_fog_mode.pack(fill="x", padx=4, pady=2)
        tk.Label(f_fog_mode, text="Trigger Mode:", font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_INHYDRO_WATER_BG).pack(side="left", padx=2)

        self.btn_fog_modes = {}
        for m_val in ["SENSOR", "CYCLIC", "BOTH"]:
            btn_m = tk.Button(f_fog_mode, text=m_val, font=("Helvetica", 8, "bold"), width=7, relief="raised", command=lambda m=m_val: self._set_trigger_mode("fogger", m))
            btn_m.pack(side="left", padx=2)
            self.btn_fog_modes[m_val] = btn_m

        g_fog = tk.Frame(col_l, bg="white"); g_fog.pack(fill="both", expand=True, padx=4, pady=2)
        g_fog.columnconfigure(0, weight=4); g_fog.columnconfigure(1, weight=3); g_fog.columnconfigure(2, weight=3)

        tk.Label(g_fog, text="Parameter", font=("Helvetica", 8, "bold"), fg=COLOR_OFF, bg="white", anchor="w").grid(row=0, column=0, padx=2, pady=2, sticky="w")
        tk.Label(g_fog, text="DAY WIN", font=("Helvetica", 8, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_INHYDRO_WATER_BG, relief="groove", bd=1).grid(row=0, column=1, padx=2, pady=2, sticky="ew")
        tk.Label(g_fog, text="NIGHT WIN", font=("Helvetica", 8, "bold"), fg=COLOR_INHYDRO_NAVY_DARK, bg=COLOR_BG_LIGHT, relief="groove", bd=1).grid(row=0, column=2, padx=2, pady=2, sticky="ew")

        self.climate_sp_labels = {}
        def make_sp_row(parent_grid, row_idx, label_text, d_key, n_key, is_time=False):
            lbl_param = tk.Label(parent_grid, text=label_text, font=("Helvetica", 8, "bold"), fg=COLOR_INHYDRO_NAVY, bg="white", anchor="w")
            lbl_param.grid(row=row_idx, column=0, padx=2, pady=2, sticky="w")

            f_d = tk.Frame(parent_grid, bg=COLOR_INHYDRO_WATER_BG, bd=1, relief="sunken", cursor="hand2")
            f_d.grid(row=row_idx, column=1, padx=2, pady=2, sticky="ew")
            v_d = str(climate_setpoints.get(d_key, ""))
            lbl_d = tk.Label(f_d, text=v_d, font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_NAVY, bg=COLOR_INHYDRO_WATER_BG)
            lbl_d.pack(side="left", fill="both", expand=True, padx=4, pady=2)
            self.climate_sp_labels[d_key] = lbl_d
            _d_cb = lambda e, k=d_key, l=label_text, t=is_time: open_almora_keypad(f"DAY {l}", climate_setpoints.get(k), lambda nv: self._update_climate_sp(k, str(nv).strip() if t else float(nv)), mode="time" if t else "numeric", root_window=self)
            self._bind_click_recursively(f_d, _d_cb)

            f_n = tk.Frame(parent_grid, bg=COLOR_BG_LIGHT, bd=1, relief="sunken", cursor="hand2")
            f_n.grid(row=row_idx, column=2, padx=2, pady=2, sticky="ew")
            v_n = str(climate_setpoints.get(n_key, ""))
            lbl_n = tk.Label(f_n, text=v_n, font=("Helvetica", 9, "bold"), fg=COLOR_INHYDRO_NAVY_DARK, bg=COLOR_BG_LIGHT)
            lbl_n.pack(side="left", fill="both", expand=True, padx=4, pady=2)
            self.climate_sp_labels[n_key] = lbl_n
            _n_cb = lambda e, k=n_key, l=label_text, t=is_time: open_almora_keypad(f"NIGHT {l}", climate_setpoints.get(k), lambda nv: self._update_climate_sp(k, str(nv).strip() if t else float(nv)), mode="time" if t else "numeric", root_window=self)
            self._bind_click_recursively(f_n, _n_cb)

        make_sp_row(g_fog, 1, "Win Start", "HUMI D_Start",  "HUMI N_Start", is_time=True)
        make_sp_row(g_fog, 2, "Win Stop",  "HUMI D_Stop",   "HUMI N_Stop",  is_time=True)
        make_sp_row(g_fog, 3, "ON Min",    "HUMI D_ON Min", "HUMI N_ON Min", is_time=False)
        make_sp_row(g_fog, 4, "OFF Min",   "HUMI D_OFF Min","HUMI N_OFF Min", is_time=False)
        make_sp_row(g_fog, 5, "H_Min (%)", "HUMI D_Min",    "HUMI N_Min",     is_time=False)
        make_sp_row(g_fog, 6, "H_Max (%)", "HUMI D_Max",    "HUMI N_Max",     is_time=False)

        tk.Button(col_l, text="💾 SAVE FOGGER SETTINGS", font=("Helvetica", 10, "bold"), bg=COLOR_INHYDRO_GREEN, fg="white", pady=6, command=lambda: messagebox.showinfo("Saved", "Fogger settings saved successfully!")).pack(fill="x", padx=6, pady=4)

        col_r = tk.Frame(body, bg=COLOR_BG_LIGHT); col_r.grid(row=0, column=1, sticky="nsew", padx=4, pady=2)
        card_acf_sp = tk.LabelFrame(col_r, text=" ACF & FP TEMPERATURE THRESHOLDS ", font=("Helvetica", 10, "bold"), fg=COLOR_INHYDRO_GREEN_DARK, bg="white", bd=2)
        card_acf_sp.pack(fill="x", pady=(0, 4))
        g_acf = tk.Frame(card_acf_sp, bg="white"); g_acf.pack(fill="x", padx=4, pady=2)
        g_acf.columnconfigure(0, weight=1); g_acf.columnconfigure(1, weight=1)

        def make_acf_cell(r, c, lbl_txt, p_key):
            bx = tk.Frame(g_acf, bg="#E8F5E9", bd=1, relief="sunken", padx=6, pady=4, cursor="hand2")
            bx.grid(row=r, column=c, padx=2, pady=2, sticky="ew")
            lbl_title = tk.Label(bx, text=lbl_txt, font=("Helvetica", 8, "bold"), fg=COLOR_INHYDRO_GREEN_DARK, bg="#E8F5E9")
            lbl_title.pack(anchor="w")
            lbl_v = tk.Label(bx, text=str(climate_setpoints.get(p_key, "")), font=("Helvetica", 11, "bold"), fg=COLOR_INHYDRO_NAVY, bg="#E8F5E9")
            lbl_v.pack(anchor="center", pady=1)
            self.climate_sp_labels[p_key] = lbl_v
            _acf_cb = lambda e, k=p_key, l=lbl_txt: open_almora_keypad(f"ACF {l}", climate_setpoints.get(k), lambda nv: self._update_climate_sp(k, float(nv)), mode="numeric", root_window=self)
            self._bind_click_recursively(bx, _acf_cb)

        make_acf_cell(0, 0, "Temp Min (°C) - OFF", "ACF Temp Min")
        make_acf_cell(0, 1, "Temp Max (°C) - ON",  "ACF Temp Max")

        tk.Button(col_r, text="💾 SAVE CLIMATE SETTINGS", font=("Helvetica", 11, "bold"), bg=COLOR_INHYDRO_GREEN, fg="white", pady=6, command=lambda: messagebox.showinfo("Saved", "Climate settings saved successfully!")).pack(fill="x", pady=8)
        self._refresh_trigger_mode_buttons()
        return f

    def _set_trigger_mode(self, dev_type, mode):
        climate_setpoints["fogger_trigger_mode"] = mode
        save_json(CLIMATE_CONFIG_FILE, climate_setpoints)
        self._refresh_trigger_mode_buttons()
        broadcast_current_state()

    def _refresh_trigger_mode_buttons(self):
        f_mode = str(climate_setpoints.get("fogger_trigger_mode", "BOTH")).upper()
        if hasattr(self, "btn_fog_modes"):
            for m_key, btn in self.btn_fog_modes.items():
                is_sel = (m_key == f_mode)
                btn.config(bg=COLOR_INHYDRO_NAVY if is_sel else "white", fg="white" if is_sel else COLOR_INHYDRO_NAVY, relief="sunken" if is_sel else "raised")

    def _update_climate_sp(self, key, val):
        climate_setpoints[key] = val
        save_json(CLIMATE_CONFIG_FILE, climate_setpoints)
        if key in self.climate_sp_labels:
            self.climate_sp_labels[key].config(text=str(val))
        broadcast_current_state()

    def _refresh_visible_screen(self):
        now = datetime.datetime.now()
        self.lbl_clock.config(text=now.strftime("%d-%m-%Y\n%I:%M:%S %p"))

        t_txt = f"{hw.pv_room_temp:.1f} °C" if (hw.pv_room_temp is not None and not hw.md02_error) else "-- °C"
        h_txt = f"{hw.pv_room_humi:.1f} %" if (hw.pv_room_humi is not None and not hw.md02_error) else "-- %"
        ec_txt = f"{hw.pv_ec:.2f} mS" if (hw.pv_ec is not None and not hw.ec_error) else "-- mS"
        ph_txt = f"{hw.pv_ph:.2f} pH" if (hw.pv_ph is not None and not hw.ph_error) else "-- pH"
        if hasattr(self, "lbl_header_sensors"):
            self.lbl_header_sensors.config(text=f"T:{t_txt} | H:{h_txt} | EC:{ec_txt} | pH:{ph_txt}")
        screen = self.current_screen_key

        if screen == "main_selector":
            if hw.pv_room_temp is not None and not hw.md02_error:
                self.lbl_main_temp.config(text=f"{hw.pv_room_temp:.1f} °C", fg="white")
                self.lbl_main_humi.config(text=f"{hw.pv_room_humi:.1f} %", fg="white")
            else:
                self.lbl_main_temp.config(text="-- °C", fg="#FCA5A5")
                self.lbl_main_humi.config(text="-- %", fg="#FCA5A5")

            if hw.pv_ec is not None and not hw.ec_error:
                self.lbl_main_ec.config(text=f"{hw.pv_ec:.2f} mS", fg="white")
            else:
                self.lbl_main_ec.config(text="-- mS", fg="#FCA5A5")

            if hw.pv_ph is not None and not hw.ph_error:
                self.lbl_main_ph.config(text=f"{hw.pv_ph:.2f} pH", fg="white")
            else:
                self.lbl_main_ph.config(text="-- pH", fg="#FCA5A5")

        elif screen == "fert_dashboard":
            self.lbl_fert_mode.config(text=f"MODE: {process_engine.current_mode}")
            self.lbl_fert_desc.config(text=process_engine.status_msg)
            elapsed = int(time.time() - process_engine.start_time) if process_engine.current_mode != "IDLE" else 0
            self.lbl_fert_elapsed.config(text=f"Elapsed: {elapsed}s" if process_engine.current_mode != "IDLE" else "System Standby")

            if hw.pv_ec is not None: self.lbl_dash_ec.config(text=f"EC: {hw.pv_ec:.2f} mS/cm")
            if hw.pv_ph is not None: self.lbl_dash_ph.config(text=f"pH: {hw.pv_ph:.2f}")

            for ch_idx, badge in self.valves_badges.items():
                is_on = hw.get_relay(ch_idx)
                badge.config(text="ON" if is_on else "OFF", bg=COLOR_INHYDRO_GREEN if is_on else COLOR_OFF)

        elif screen == "climate_monitoring":
            is_fog = climate_engine.fogger_active
            self.lbl_fog_badge.config(text="ON" if is_fog else "OFF", bg=COLOR_INHYDRO_GREEN if is_fog else COLOR_OFF)
            self.lbl_fog_status.config(text=climate_engine.fogger_status_msg)
            self.lbl_clim_timer_fog_phase.config(text=f"Phase: {climate_engine.fogger_status_msg}")
            
            is_acf = hw.get_relay(RelayMap.ACF_FAN)
            self.lbl_acf_badge.config(text="ON" if is_acf else "OFF", bg=COLOR_INHYDRO_GREEN if is_acf else COLOR_OFF)
            self.lbl_acf_status.config(text=climate_engine.acf_status_msg)
            self.lbl_clim_timer_acf_phase.config(text=f"Phase: {climate_engine.acf_status_msg}")

            if hw.pv_room_temp is not None and not hw.md02_error:
                self.lbl_clim_pv_temp.config(text=f"{hw.pv_room_temp:.1f} °C", fg=COLOR_INHYDRO_NAVY)
                self.lbl_clim_pv_humi.config(text=f"{hw.pv_room_humi:.1f} %", fg=COLOR_INHYDRO_GREEN_DARK)
            else:
                self.lbl_clim_pv_temp.config(text="-- °C", fg=COLOR_DANGER)
                self.lbl_clim_pv_humi.config(text="-- %", fg=COLOR_DANGER)

            if hw.pv_ec is not None: self.lbl_clim_pv_ec.config(text=f"{hw.pv_ec:.2f} mS/cm")
            if hw.pv_ph is not None: self.lbl_clim_pv_ph.config(text=f"{hw.pv_ph:.2f} pH")

    def _tick(self):
        try:
            try: process_mqtt_inbound_queue(max_messages=10)
            except Exception: pass

            for engine_name, engine_method in (
                ("process", process_engine.process_tick),
                ("cyclic", cyclic_engine.process_tick),
                ("climate", climate_engine.process_tick),
            ):
                try: engine_method()
                except Exception: pass

            now_mono = time.monotonic()
            if now_mono - self._last_ui_refresh >= 0.5:
                try:
                    self._refresh_visible_screen()
                    self._last_ui_refresh = now_mono
                except Exception: pass
        finally:
            try:
                if not self._closing and self.winfo_exists():
                    self._tick_after_id = self.after(250, self._tick)
            except Exception: pass

    def shutdown(self):
        global running
        if self._closing: return
        self._closing = True
        running = False
        try:
            if self._tick_after_id is not None: self.after_cancel(self._tick_after_id)
        except Exception: pass
        try: hw.emergency_all_off()
        except Exception: pass
        try: self.destroy()
        except Exception: pass

if __name__ == "__main__":
    try:
        logging.info("Starting InHydro 32-Channel Fertigation & Climate Controller")
        threading.Thread(target=hw.start, daemon=True, name="AsyncHardwareStart").start()
        app = IntegratedHMIApp()
        app.protocol("WM_DELETE_WINDOW", app.shutdown)

        if MQTT_AVAILABLE:
            threading.Thread(target=start_mqtt_client, daemon=True, name="MQTTStarter").start()
            threading.Thread(target=mqtt_inbound_dispatcher, daemon=True, name="MQTTDispatcher").start()
            threading.Thread(target=mqtt_heartbeat_worker, daemon=True, name="MQTTHeartbeat").start()
            threading.Thread(target=mqtt_telemetry_streamer, daemon=True, name="MQTTTelemetry").start()
            threading.Thread(target=sync_offline_data_worker, daemon=True, name="MQTTOfflineSync").start()

        app.mainloop()
    except Exception:
        logging.exception("Fatal application error")
        try: hw.emergency_all_off()
        except Exception: pass
        sys.exit(1)
    finally:
        running = False
        try:
            if control_client is not None:
                control_client.disconnect()
                control_client.loop_stop()
        except Exception: pass
        logging.info("InHydro controller stopped")
