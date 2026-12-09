// Bảng định nghĩa thông số. Không phụ thuộc transport hay UI → có thể port sang Swift/Kotlin 1-1.
//
// kind: 'obd' = Mode 01 PID (gửi '01' + pid), 'at' = lệnh AT của adapter (vd ATRV).
// fast: true → đọc mỗi vòng; false → đọc thưa (theo settings.slowIntervalMs).
// f: hàm chuyển byte dữ liệu → giá trị.

export const PIDS = {
  rpm: {
    kind: 'obd', pid: 0x0c, bytes: 2, fast: true,
    name: 'Vòng tua máy', short: 'RPM', unit: 'rpm',
    min: 0, max: 8000, warnHigh: 6500, decimals: 0, color: '#39d0ff',
    f: (a, b) => (a * 256 + b) / 4,
  },
  speed: {
    kind: 'obd', pid: 0x0d, bytes: 1, fast: true,
    name: 'Tốc độ', short: 'Tốc độ', unit: 'km/h',
    min: 0, max: 220, warnHigh: 120, decimals: 0, color: '#7cf29a',
    f: (a) => a,
  },
  coolant: {
    kind: 'obd', pid: 0x05, bytes: 1,
    name: 'Nhiệt độ nước làm mát', short: 'Nước mát', unit: '°C',
    min: 40, max: 130, warnHigh: 105, decimals: 0, color: '#ffb347',
    f: (a) => a - 40,
  },
  throttle: {
    kind: 'obd', pid: 0x11, bytes: 1,
    name: 'Vị trí bướm ga', short: 'Bướm ga', unit: '%',
    min: 0, max: 100, decimals: 0, color: '#c792ea',
    f: (a) => (a * 100) / 255,
  },
  load: {
    kind: 'obd', pid: 0x04, bytes: 1,
    name: 'Tải động cơ', short: 'Tải', unit: '%',
    min: 0, max: 100, warnHigh: 90, decimals: 0, color: '#f78c6c',
    f: (a) => (a * 100) / 255,
  },
  iat: {
    kind: 'obd', pid: 0x0f, bytes: 1,
    name: 'Nhiệt độ khí nạp', short: 'Khí nạp', unit: '°C',
    min: -20, max: 80, warnHigh: 60, decimals: 0, color: '#89ddff',
    f: (a) => a - 40,
  },
  map: {
    kind: 'obd', pid: 0x0b, bytes: 1,
    name: 'Áp suất cổ hút (MAP)', short: 'MAP', unit: 'kPa',
    min: 0, max: 255, decimals: 0, color: '#82aaff',
    f: (a) => a,
  },
  maf: {
    kind: 'obd', pid: 0x10, bytes: 2,
    name: 'Lưu lượng khí nạp (MAF)', short: 'MAF', unit: 'g/s',
    min: 0, max: 200, decimals: 1, color: '#addb67',
    f: (a, b) => (a * 256 + b) / 100,
  },
  fuel: {
    kind: 'obd', pid: 0x2f, bytes: 1,
    name: 'Mức nhiên liệu', short: 'Xăng', unit: '%',
    min: 0, max: 100, warnLow: 15, decimals: 0, color: '#ffcb6b',
    f: (a) => (a * 100) / 255,
  },
  ecuv: {
    kind: 'obd', pid: 0x42, bytes: 2,
    name: 'Điện áp ECU (0142)', short: 'V ECU', unit: 'V',
    min: 10, max: 16, warnLow: 11.8, warnHigh: 15.2, decimals: 2, color: '#f07178',
    f: (a, b) => (a * 256 + b) / 1000,
  },
  fuelrate: {
    kind: 'obd', pid: 0x5e, bytes: 2,
    name: 'Lưu lượng nhiên liệu ECU (015E)', short: 'Nhiên liệu ECU', unit: 'L/h',
    min: 0, max: 30, decimals: 1, color: '#ffcb6b',
    f: (a, b) => (a * 256 + b) / 20,
  },
  odo: {
    kind: 'obd', pid: 0x31, bytes: 2,
    name: 'Quãng đường từ khi xoá lỗi (0131)', short: 'Km 0131', unit: 'km',
    min: 0, max: 65535, decimals: 0, color: '#89ddff',
    f: (a, b) => a * 256 + b,
  },
  vbat: {
    kind: 'at', cmd: 'ATRV',
    name: 'Điện áp ắc quy (ATRV)', short: 'Ắc quy', unit: 'V',
    min: 10, max: 16, warnLow: 11.8, warnHigh: 15.2, decimals: 1, color: '#f07178',
    parse: (text) => {
      const m = /(\d+(?:\.\d+)?)\s*V?/i.exec(text);
      return m ? parseFloat(m[1]) : null;
    },
  },

  // kind 'calc': số liệu tính toán của trip computer (spec 002, FR-120) – không gửi lệnh nào tới xe.
  trip_dist: { kind: 'calc', name: 'Quãng đường chuyến', short: 'Chuyến', unit: 'km', min: 0, max: 500, decimals: 1, color: '#7cf29a' },
  trip_fuel: { kind: 'calc', name: 'Nhiên liệu chuyến', short: 'Đã dùng', unit: 'L', min: 0, max: 50, decimals: 2, color: '#ffcb6b' },
  trip_avg: { kind: 'calc', name: 'Tiêu hao TB chuyến', short: 'TB chuyến', unit: 'L/100km', min: 0, max: 20, warnHigh: 12, decimals: 1, color: '#ffb347' },
  inst_cons: { kind: 'calc', name: 'Tiêu hao tức thời', short: 'Tức thời', unit: 'L/100km', min: 0, max: 30, decimals: 1, color: '#f78c6c' },
  fuel_lph: { kind: 'calc', name: 'Lưu lượng nhiên liệu', short: 'L/h', unit: 'L/h', min: 0, max: 20, decimals: 1, color: '#ffcb6b' },
  trip_time: { kind: 'calc', name: 'Thời gian chuyến', short: 'Thời gian', unit: 'phút', min: 0, max: 300, decimals: 0, color: '#82aaff' },
  trip_avgspeed: { kind: 'calc', name: 'Tốc độ TB chuyến', short: 'Tốc độ TB', unit: 'km/h', min: 0, max: 150, decimals: 0, color: '#7cf29a' },
  trip_cost: { kind: 'calc', name: 'Chi phí chuyến', short: 'Chi phí', unit: 'nghìn đ', min: 0, max: 500, decimals: 0, color: '#c792ea' },
};

// Gán key vào từng định nghĩa cho tiện.
for (const [k, v] of Object.entries(PIDS)) v.key = k;

// Độ dài dữ liệu (byte) theo mã PID Mode 01, để tách phản hồi gộp nhiều PID.
export const PID_LENGTH = { 0x00: 4, 0x20: 4, 0x40: 4, 0x60: 4, 0x80: 4, 0xa0: 4, 0xc0: 4 };
export const PID_BY_NUM = {};
for (const def of Object.values(PIDS)) {
  if (def.kind === 'obd') {
    PID_LENGTH[def.pid] = def.bytes;
    PID_BY_NUM[def.pid] = def;
  }
}

export const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');

// Giải mã bitmask PID hỗ trợ (phản hồi của 0100 / 0120 / 0140). base = 0x00 / 0x20 / 0x40.
export function decodeSupported(base, bytes, set = new Set()) {
  for (let i = 0; i < 32; i++) {
    const byte = bytes[i >> 3];
    if (byte & (0x80 >> (i & 7))) set.add(base + i + 1);
  }
  return set;
}
