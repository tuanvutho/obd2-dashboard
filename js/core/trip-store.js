// Lưu / nạp lịch sử chuyến, chuyến đang ghi, lần đổ xăng (spec 002, FR-140). Mọi truy cập bọc try/catch.

const K_TRIPS = 'obd2dash.trips.v1';
const K_ACTIVE = 'obd2dash.trip.active.v1';
const K_FUELUPS = 'obd2dash.fuelups.v1';
export const MAX_TRIPS = 1000;

function read(key, fallback) {
  try {
    const t = localStorage.getItem(key);
    return t ? JSON.parse(t) : fallback;
  } catch (e) {
    console.warn('Không đọc được', key, e);
    return fallback;
  }
}

function write(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    console.warn('Không lưu được', key, e);
    return false;
  }
}

const isTrip = (t) => t && typeof t.id === 'string' && Number.isFinite(t.startAt) && Number.isFinite(t.km);

export function loadTrips() {
  const a = read(K_TRIPS, []);
  return Array.isArray(a) ? a.filter(isTrip) : [];
}

/** Thêm (hoặc thay nếu trùng id) một chuyến đã tổng kết; giữ tối đa MAX_TRIPS chuyến mới nhất. */
export function saveTrip(summary) {
  const list = loadTrips().filter((t) => t.id !== summary.id);
  list.push(summary);
  list.sort((a, b) => a.startAt - b.startAt);
  if (list.length > MAX_TRIPS) list.splice(0, list.length - MAX_TRIPS);
  return write(K_TRIPS, list);
}

export function deleteTrip(id) {
  return write(K_TRIPS, loadTrips().filter((t) => t.id !== id));
}

export function replaceTrips(list) {
  return write(K_TRIPS, (Array.isArray(list) ? list : []).filter(isTrip).slice(-MAX_TRIPS));
}

export const loadActive = () => read(K_ACTIVE, null);
export const saveActive = (snap) => write(K_ACTIVE, snap);

export function loadFuelups() {
  const a = read(K_FUELUPS, []);
  return Array.isArray(a) ? a.filter((f) => f && Number.isFinite(f.t) && f.liters > 0) : [];
}

export function addFuelup(f) {
  const list = loadFuelups();
  list.push(f);
  return write(K_FUELUPS, list.slice(-500));
}

export function replaceFuelups(list) {
  return write(K_FUELUPS, Array.isArray(list) ? list.slice(-500) : []);
}

/** FR-123: CSV (dấu phẩy, UTF-8 có BOM để Excel đọc đúng tiếng Việt). */
export function tripsToCsv(trips) {
  const head = ['Bắt đầu', 'Kết thúc', 'Thời gian (phút)', 'Quãng đường (km)', 'Nguồn km', 'Nhiên liệu (L)', 'L/100km', 'Chi phí (đ)', 'Tốc độ TB (km/h)', 'Tốc độ max', 'Vòng tua max', 'Đứng yên (phút)', 'Nhiên liệu đứng yên (L)', 'Km không theo dõi', 'Nguồn nhiên liệu', 'Hệ số'];
  const iso = (t) => new Date(t).toLocaleString('sv-SE').replace(' ', 'T');
  const f = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '');
  const rows = trips.map((t) => [
    iso(t.startAt),
    iso(t.endAt),
    f(t.durationS / 60, 1),
    f(t.km, 2),
    t.kmBy === 'odo' ? '0131' : 'tích phân',
    f(t.liters, 3),
    f(t.l100, 2),
    f(t.cost, 0),
    f(t.avgSpeed, 1),
    f(t.maxSpeed, 0),
    f(t.maxRpm, 0),
    f(t.idleS / 60, 1),
    f(t.idleLiters, 3),
    f(t.untrackedKm, 0),
    t.source || '',
    f(t.calib, 2),
  ]);
  return '﻿' + [head, ...rows].map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(',')).join('\r\n');
}
