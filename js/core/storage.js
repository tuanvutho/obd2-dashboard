// Lưu / nạp cấu hình (dashboard + cài đặt) trong localStorage. Mọi truy cập đều bọc try/catch
// vì localStorage có thể bị chặn (chế độ riêng tư, Bluefy, hết dung lượng...).
import { PIDS } from '../obd/pids.js';

const KEY = 'obd2dash.config.v1';

// Kích thước ô: [số cột, số hàng] trên lưới. 'f' = hết chiều ngang.
export const SIZES = {
  t: [2, 1],
  s: [2, 2],
  m: [3, 3],
  l: [4, 4],
  w: [4, 2],
  f: [99, 2],
};
export const SIZE_LABELS = {
  t: 'Mỏng (2×1)',
  s: 'Nhỏ (2×2)',
  m: 'Vừa (3×3)',
  l: 'Lớn (4×4)',
  w: 'Ngang (4×2)',
  f: 'Hết chiều ngang',
};
export const TYPE_LABELS = { dial: 'Kim tròn', bar: 'Thanh', number: 'Số' };

export const DEFAULT_SETTINGS = {
  customUuids: '',          // UUID service bổ sung, cách nhau bởi dấu phẩy / khoảng trắng
  writeMode: 'auto',        // auto | with | without (BLE write with/without response)
  chunkSize: 20,            // số byte mỗi lần ghi BLE (MTU mặc định 23 → 20 byte payload)
  autoReconnect: true,
  slowIntervalMs: 1000,     // chu kỳ đọc PID chậm
  multiPid: true,           // thử gộp nhiều PID / lệnh (chỉ khi xe dùng CAN)
  respCount: true,          // thêm hậu tố số phản hồi (vd 010C1)
  smoothingMs: 120,         // hằng số thời gian nội suy kim
  mirror: false,            // chế độ gương HUD
  wakeLock: true,           // giữ màn hình sáng
  autoHideBar: true,        // tự ẩn thanh trên khi đang chạy
  lastDevice: null,         // { id, name } thiết bị BLE dùng lần trước
  adapterCaps: {},          // điều đã học theo adapter: { "<tên>|<ATI>": { maxPids, respCount } }
  // Trip computer (spec 002, FR-130; mặc định D1–D4)
  tripEnabled: true,        // ghi chuyến + đọc nền rpm/tốc độ/nguồn nhiên liệu
  fuelType: 'petrol',       // petrol | diesel
  engineL: 1.5,             // dung tích động cơ (L) cho speed-density
  fuelSource: 'auto',       // auto | fuelrate | maf | sd
  fuelCalib: 1,             // hệ số hiệu chỉnh nhiên liệu
  fuelPrice: 20000,         // đ/L
  tripMergeMin: 5,          // nổ lại trong N phút → cùng chuyến
  tripAutoSummary: true,    // tự hiện bảng tổng kết khi chuyến kết thúc
};

let counter = Date.now() % 1e6;
export const uid = () => (counter++).toString(36) + Math.random().toString(36).slice(2, 5);

export function makeWidget(pid, type = 'dial', size = 's') {
  const d = PIDS[pid];
  return {
    id: uid(),
    pid,
    type,
    size,
    label: '',
    color: d.color || '#39d0ff',
    min: d.min,
    max: d.max,
    warnHigh: d.warnHigh ?? null,
    warnLow: d.warnLow ?? null,
    decimals: d.decimals ?? 0,
  };
}

export function defaultConfig() {
  return {
    version: 1,
    pages: [
      {
        id: uid(),
        name: 'Chính',
        widgets: [
          makeWidget('rpm', 'dial', 'l'),
          makeWidget('speed', 'dial', 'l'),
          makeWidget('coolant', 'bar', 'w'),
          makeWidget('vbat', 'number', 's'),
          makeWidget('throttle', 'number', 's'),
        ],
      },
      {
        id: uid(),
        name: 'Động cơ',
        widgets: [
          makeWidget('load', 'dial', 'm'),
          makeWidget('map', 'dial', 'm'),
          makeWidget('maf', 'number', 's'),
          makeWidget('iat', 'number', 's'),
          makeWidget('fuel', 'bar', 'w'),
          makeWidget('ecuv', 'number', 's'),
          makeWidget('coolant', 'number', 's'),
        ],
      },
      {
        id: uid(),
        name: 'Chuyến',
        widgets: [
          makeWidget('trip_dist', 'number', 'w'),
          makeWidget('trip_fuel', 'number', 'w'),
          makeWidget('inst_cons', 'bar', 'w'),
          makeWidget('trip_avg', 'number', 's'),
          makeWidget('trip_time', 'number', 's'),
          makeWidget('trip_avgspeed', 'number', 's'),
          makeWidget('trip_cost', 'number', 's'),
        ],
      },
    ],
    settings: { ...DEFAULT_SETTINGS },
  };
}

const num = (v, fallback) => (typeof v === 'number' && isFinite(v) ? v : fallback);
const numOrNull = (v) => (typeof v === 'number' && isFinite(v) ? v : null);

function sanitizeWidget(w) {
  if (!w || !PIDS[w.pid]) return null;
  const base = makeWidget(w.pid);
  const out = {
    ...base,
    id: typeof w.id === 'string' ? w.id : base.id,
    type: TYPE_LABELS[w.type] ? w.type : 'number',
    size: SIZES[w.size] ? w.size : 's',
    label: typeof w.label === 'string' ? w.label.slice(0, 40) : '',
    color: /^#[0-9a-f]{6}$/i.test(w.color) ? w.color : base.color,
    min: num(w.min, base.min),
    max: num(w.max, base.max),
    warnHigh: 'warnHigh' in w ? numOrNull(w.warnHigh) : base.warnHigh,
    warnLow: 'warnLow' in w ? numOrNull(w.warnLow) : base.warnLow,
    decimals: Math.max(0, Math.min(3, Math.round(num(w.decimals, base.decimals)))),
  };
  // FR-042: thang tốc độ mặc định cũ 0–220 → 0–200 (chỉ đổi khi người dùng chưa tự sửa max).
  if (out.pid === 'speed' && out.max === 220) out.max = 200;
  if (out.max <= out.min) out.max = out.min + 1;
  return out;
}

export function sanitizeConfig(raw) {
  const def = defaultConfig();
  if (!raw || typeof raw !== 'object') return def;
  const pages = Array.isArray(raw.pages)
    ? raw.pages
        .filter((p) => p && typeof p === 'object')
        .map((p) => ({
          id: typeof p.id === 'string' ? p.id : uid(),
          name: typeof p.name === 'string' && p.name.trim() ? p.name.slice(0, 30) : 'Trang',
          widgets: Array.isArray(p.widgets) ? p.widgets.map(sanitizeWidget).filter(Boolean) : [],
        }))
    : [];
  const settings = { ...DEFAULT_SETTINGS, ...(raw.settings && typeof raw.settings === 'object' ? raw.settings : {}) };
  if (!settings.adapterCaps || typeof settings.adapterCaps !== 'object') settings.adapterCaps = {};
  return {
    version: 1,
    pages: pages.length ? pages : def.pages,
    settings,
  };
}

export function loadConfig() {
  try {
    const text = localStorage.getItem(KEY);
    if (text) return sanitizeConfig(JSON.parse(text));
  } catch (e) {
    console.warn('Không đọc được cấu hình, dùng mặc định', e);
  }
  return defaultConfig();
}

export function saveConfig(cfg) {
  try {
    localStorage.setItem(KEY, JSON.stringify(cfg));
    return true;
  } catch (e) {
    console.warn('Không lưu được cấu hình', e);
    return false;
  }
}
