// Hàm thuần tính nhiên liệu / quãng đường (spec 002). Không DOM, không trạng thái → port 1-1 sang native.

export const FUELS = {
  petrol: { name: 'Xăng', afr: 14.7, density: 745 }, // g/L
  diesel: { name: 'Dầu', afr: 14.5, density: 832 },
};

/** MAF (g/s) → lưu lượng nhiên liệu (L/h). FR-111.2 */
export function mafToLph(mafGs, fuelType = 'petrol') {
  const f = FUELS[fuelType] || FUELS.petrol;
  return (mafGs * 3600) / (f.afr * f.density);
}

/** Speed-density: ước lượng MAF (g/s) từ RPM, MAP (kPa), IAT (°C). FR-111.3 */
export function speedDensityMaf({ rpm, mapKpa, iatC, dispL = 1.5, ve = 0.85 }) {
  if (![rpm, mapKpa, iatC].every(Number.isFinite)) return null;
  return ((rpm / 120) * dispL * ve * mapKpa * 28.97) / (8.314 * (iatC + 273.15));
}

/**
 * Tích phân hình thang giữa hai mẫu {v, t(ms)}; v tính theo "đơn vị / giờ".
 * Trả { area, gapS }: area theo đơn vị (km, L); khoảng cách > maxGapS → không tích phân.
 */
export function trapezoid(prev, cur, maxGapS = 5) {
  if (!prev || !cur) return { area: 0, gapS: 0 };
  const dt = (cur.t - prev.t) / 1000;
  if (dt <= 0) return { area: 0, gapS: 0 };
  if (dt > maxGapS) return { area: 0, gapS: dt };
  return { area: (((prev.v + cur.v) / 2) * dt) / 3600, gapS: 0 };
}

/** Hiệu bộ đếm 0131 hợp lệ hay không (FR-108, FR-109). Trả km hoặc null. */
export function odoDelta(start, end, distInt) {
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const d = end - start;
  if (d < 0) return null; // bị xoá về 0 hoặc quay vòng 65535
  if (d > 2 * distInt + 5) return null; // nhảy bất thường
  return d;
}

/**
 * Quãng đường của chuyến (FR-108): ưu tiên bộ đếm 0131 nếu hiệu ≥ 2 km và hợp lệ.
 * 0131 chỉ đọc mỗi 60 s và có độ phân giải 1 km, nên phần trước lần đọc đầu và sau lần đọc cuối
 * được bù bằng quãng đường tích phân tương ứng.
 */
export function tripDistance({ distInt, odoStart, odoLast, distAtOdoStart = 0, distAtOdoLast = 0 }) {
  const d = odoDelta(odoStart, odoLast, distAtOdoLast - distAtOdoStart);
  if (d != null && d >= 2) return { km: distAtOdoStart + d + (distInt - distAtOdoLast), by: 'odo' };
  return { km: distInt, by: 'int' };
}

/** L/100 km; null nếu quãng đường quá ngắn. */
export function per100(liters, km, minKm = 0.5) {
  return km >= minKm ? (liters / km) * 100 : null;
}

/** Hệ số hiệu chỉnh đề xuất (FR-113) = lít thực tế / lít app tính (chưa hiệu chỉnh). */
export function suggestCalib(actualL, rawL) {
  if (!(actualL > 0) || !(rawL > 0)) return null;
  return Math.round((actualL / rawL) * 100) / 100;
}

/** Chọn nguồn nhiên liệu (FR-111). isSupported(key) → boolean. */
export function pickFuelSource(pref, isSupported) {
  const ok = {
    fuelrate: isSupported('fuelrate'),
    maf: isSupported('maf'),
    sd: isSupported('map') && isSupported('iat'),
  };
  if (pref && pref !== 'auto') return ok[pref] ? pref : null;
  return ['fuelrate', 'maf', 'sd'].find((k) => ok[k]) || null;
}

export const SOURCE_KEYS = { fuelrate: ['fuelrate'], maf: ['maf'], sd: ['map', 'iat'] };
export const SOURCE_LABEL = { fuelrate: '015E', maf: 'MAF', sd: 'MAP (speed-density)' };
