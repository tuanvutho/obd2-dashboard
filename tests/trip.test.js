// Kiểm thử không cần thư viện: mở tests/index.html qua static server.
import { mafToLph, speedDensityMaf, trapezoid, odoDelta, tripDistance, per100, suggestCalib, pickFuelSource } from '../js/obd/fuel.js';
import { TripRecorder, summarize } from '../js/obd/trip.js';
import { parseMode01 } from '../js/obd/elm327.js';
import { parseFrameLine, describeDiag, BusStats, looksLikeObd } from '../js/obd/bus-monitor.js';

const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (e) {
    results.push({ name, ok: false, err: e.message });
  }
}
function eq(a, b, msg = '') {
  if (a !== b) throw new Error(`${msg} mong đợi ${JSON.stringify(b)}, nhận ${JSON.stringify(a)}`);
}
function near(a, b, tol, msg = '') {
  if (!(Math.abs(a - b) <= tol)) throw new Error(`${msg} mong đợi ≈${b} (±${tol}), nhận ${a}`);
}

// ---------------------------------------------------------------- fuel.js

test('MAF 3,53 g/s (xăng) ≈ 1,16 L/h', () => near(mafToLph(3.53, 'petrol'), 1.1604, 0.001));
test('MAF dầu dùng AFR 14,5 / 832 g/L', () => near(mafToLph(10, 'diesel'), (10 * 3600) / (14.5 * 832), 1e-9));
test('Speed-density 800 rpm, 30 kPa, 30 °C, 1,5 L ≈ 2,93 g/s', () =>
  near(speedDensityMaf({ rpm: 800, mapKpa: 30, iatC: 30, dispL: 1.5, ve: 0.85 }), 2.931, 0.002));
test('Speed-density thiếu dữ liệu → null', () => eq(speedDensityMaf({ rpm: 800, mapKpa: NaN, iatC: 30 }), null));
test('Tích phân 60 km/h trong 1 s = 1/60 km', () => near(trapezoid({ v: 60, t: 0 }, { v: 60, t: 1000 }).area, 1 / 60, 1e-9));
test('Tích phân hình thang 0→72 km/h trong 2 s = 0,02 km', () => near(trapezoid({ v: 0, t: 0 }, { v: 72, t: 2000 }).area, 0.02, 1e-9));
test('Khoảng hở > 5 s không tích phân', () => {
  const r = trapezoid({ v: 60, t: 0 }, { v: 60, t: 6000 });
  eq(r.area, 0);
  eq(r.gapS, 6);
});
test('0131 hợp lệ', () => eq(odoDelta(100, 105, 4.8), 5));
test('0131 bị xoá về 0 → bỏ', () => eq(odoDelta(100, 3, 4), null));
test('0131 quay vòng 65535 → bỏ', () => eq(odoDelta(65530, 3, 10), null));
test('0131 nhảy bất thường → bỏ', () => eq(odoDelta(100, 200, 10), null));
test('Quãng đường theo 0131 + phần bù tích phân', () => {
  const d = tripDistance({ distInt: 10.3, odoStart: 1000, odoLast: 1010, distAtOdoStart: 0.2, distAtOdoLast: 10.1 });
  eq(d.by, 'odo');
  near(d.km, 10.4, 1e-9);
});
test('Chuyến ngắn (< 2 km theo 0131) → dùng tích phân', () => {
  const d = tripDistance({ distInt: 1.3, odoStart: 1000, odoLast: 1001, distAtOdoStart: 0, distAtOdoLast: 1.2 });
  eq(d.by, 'int');
  eq(d.km, 1.3);
});
test('L/100 km chỉ khi ≥ 0,5 km', () => {
  eq(per100(1, 0.4), null);
  near(per100(0.6, 10), 6, 1e-9);
});
test('AC-106: thực tế 40 L, app 36 L → hệ số 1,11', () => eq(suggestCalib(40, 36), 1.11));
test('Nguồn nhiên liệu tự động: chỉ có MAF → maf', () => eq(pickFuelSource('auto', (k) => k === 'maf'), 'maf'));
test('Nguồn nhiên liệu tự động: 015E ưu tiên', () => eq(pickFuelSource('auto', () => true), 'fuelrate'));
test('Nguồn nhiên liệu: chỉ MAP + IAT → speed-density', () => eq(pickFuelSource('auto', (k) => k === 'map' || k === 'iat'), 'sd'));
test('Ép nguồn không được hỗ trợ → null', () => eq(pickFuelSource('fuelrate', (k) => k === 'maf'), null));

// ---------------------------------------------------------------- TripRecorder (đồng hồ giả)

function makeRec(settings = {}) {
  const clock = { t: 1_700_000_000_000 };
  const s = { fuelType: 'petrol', fuelCalib: 1, fuelPrice: 20000, tripMergeMin: 5, engineL: 1.5, ...settings };
  const rec = new TripRecorder(s, () => clock.t);
  rec.setSource('maf');
  const events = [];
  for (const ev of ['start', 'ended', 'closed', 'resume', 'needOdo']) rec.on(ev, (x) => events.push([ev, x]));
  // Chạy n giây: mỗi 200 ms một mẫu rpm/speed/maf, tick mỗi giây.
  const drive = (seconds, { rpm = 1500, speed = 36, maf = 10 } = {}) => {
    for (let i = 0; i < seconds * 5; i++) {
      clock.t += 200;
      rec.onSample('rpm', rpm);
      rec.onSample('speed', speed);
      rec.onSample('maf', maf);
      if (i % 5 === 4) rec.tick();
    }
  };
  const wait = (seconds) => {
    for (let i = 0; i < seconds; i++) {
      clock.t += 1000;
      rec.tick();
    }
  };
  return { rec, clock, events, drive, wait, s };
}

test('Máy nổ → bắt đầu chuyến (FR-101)', () => {
  const { rec, drive } = makeRec();
  drive(1);
  eq(rec.state, 'running');
});
test('Không bắt đầu khi rpm ≤ 300', () => {
  const { rec, drive } = makeRec();
  drive(2, { rpm: 0, speed: 0 });
  eq(rec.state, 'idle');
});
test('36 km/h × 100 s ≈ 1,0 km, nhiên liệu khớp MAF (AC-101)', () => {
  const { rec, drive } = makeRec();
  drive(100);
  near(rec.trip.distInt, 1.0, 0.01);
  near(rec.trip.fuelL, (mafToLph(10) * 100) / 3600, 0.002);
  near(rec.trip.moveS, 100, 0.5);
});
test('Đứng yên nổ máy → tính thời gian & nhiên liệu đứng yên', () => {
  const { rec, drive } = makeRec();
  drive(20, { speed: 0, rpm: 800, maf: 3 });
  near(rec.trip.idleS, 20, 0.5);
  near(rec.trip.idleFuelL, rec.trip.fuelL, 1e-9);
  eq(rec.trip.distInt, 0);
});
test('Tắt máy 30 s → kết thúc, phát "ended" (FR-102)', () => {
  const { rec, drive, wait, events } = makeRec();
  drive(10);
  drive(5, { rpm: 0, speed: 0, maf: 0 });
  wait(26);
  eq(rec.state, 'ended');
  eq(events.filter((e) => e[0] === 'ended').length, 1);
});
test('Nổ lại trong 5 phút → gộp chuyến (FR-103, AC-103)', () => {
  const { rec, drive, wait, events } = makeRec();
  drive(10);
  wait(40);
  drive(10);
  eq(rec.state, 'running');
  eq(rec.trip.merged, 1);
  eq(events.filter((e) => e[0] === 'closed').length, 0);
  near(rec.trip.distInt, 0.2, 0.01);
});
test('Quá thời gian gộp → đóng chuyến, phát "closed"', () => {
  const { rec, drive, wait, events } = makeRec();
  drive(10);
  wait(6 * 60);
  eq(rec.state, 'idle');
  const closed = events.filter((e) => e[0] === 'closed');
  eq(closed.length, 1);
  eq(closed[0][1].calib, 1);
});
test('Gộp = 0 phút → đóng ngay khi kết thúc', () => {
  const { rec, drive, wait } = makeRec({ tripMergeMin: 0 });
  drive(10);
  wait(31);
  eq(rec.state, 'idle');
});
test('Khôi phục sau tải lại trang rồi nổ máy → tiếp tục chuyến (FR-105, AC-104)', () => {
  const a = makeRec();
  a.drive(50);
  const snap = JSON.parse(JSON.stringify(a.rec.snapshot()));
  const b = makeRec();
  b.clock.t = a.clock.t + 20000;
  b.rec.restore(snap);
  eq(b.rec.state, 'ended');
  b.drive(50);
  eq(b.rec.state, 'running');
  near(b.rec.trip.distInt, 1.0, 0.02);
});
test('Quãng đường không theo dõi giữa hai chuyến (FR-110)', () => {
  const { rec, drive } = makeRec();
  rec.lastOdo = 1000;
  drive(1);
  rec.onSample('odo', 1012);
  eq(rec.trip.untrackedKm, 12);
});
test('Kết thúc thủ công → đóng ngay (FR-104)', () => {
  const { rec, drive, events } = makeRec();
  drive(10);
  rec.endNow();
  eq(rec.state, 'idle');
  eq(events.filter((e) => e[0] === 'closed').length, 1);
});
test('Tổng kết: L/100 km, chi phí, tốc độ TB', () => {
  const { rec, drive } = makeRec();
  drive(100);
  const s = summarize(rec.trip, rec.settings);
  near(s.l100, (s.liters / s.kmInt) * 100, 1e-9);
  near(s.cost, s.liters * 20000, 1e-6);
  near(s.avgSpeed, 36, 0.5);
});
test('Hệ số hiệu chỉnh nhân vào lít', () => {
  const { rec, drive } = makeRec({ fuelCalib: 1.2 });
  drive(30);
  const s = summarize(rec.trip, rec.settings);
  near(s.liters, rec.trip.fuelL * 1.2, 1e-9);
});

// ---------------------------------------------------------------- bus-monitor.js (spec 001, FR-066)

test('Tách dòng ID 11 bit', () => {
  const f = parseFrameLine('7E8 03 41 05 78 55 55 55 55');
  eq(f.id, '7E8');
  eq(f.bytes.length, 8);
  eq(f.bytes[3], 0x78);
});
test('Tách dòng ID 29 bit', () => eq(parseFrameLine('18 DA F1 10 03 41 05 78').id, '18DAF110'));
test('Dòng lỗi không phải gói tin', () => {
  eq(parseFrameLine('BUFFER FULL'), null);
  eq(parseFrameLine('<DATA ERROR'), null);
});
test('Giải nghĩa câu hỏi 7DF 0105', () => {
  const d = describeDiag(parseFrameLine('7DF 02 01 05 55 55 55 55 55'));
  eq(d.key, '0105');
  eq(d.text.startsWith('Hỏi 0105'), true, d.text);
});
test('Giải nghĩa trả lời 7E8 41 05 78 = 80 °C', () => {
  const d = describeDiag(parseFrameLine('7E8 03 41 05 78 55 55 55 55'));
  eq(d.key, '0105');
  eq(d.text.includes('80 °C'), true, d.text);
});
test('Trả lời gộp 410C0D tách đủ 2 PID', () => {
  const d = describeDiag(parseFrameLine('7E8 06 41 0C 1A F8 0D 32 55'));
  eq(d.key, '010C0D');
  eq(d.text.includes('1726 rpm') && d.text.includes('50 km/h'), true, d.text);
});
test('ID riêng của hãng không giải nghĩa chẩn đoán', () => eq(describeDiag(parseFrameLine('1A0 00 00 00 00 00 13 88 01')), null));
test('BusStats gom theo ID + PID, đếm dòng lạ', () => {
  const s = new BusStats();
  ['7DF 02 01 05 55 55 55 55 55', '7DF 02 01 05 55 55 55 55 55', '7DF 02 01 0C 55 55 55 55 55', '1A0 00 01', 'BUFFER FULL'].forEach((l) => s.add(l));
  eq(s.frames, 4);
  eq(s.groups.size, 3);
  eq(s.other.get('BUFFER FULL'), 1);
  const top = s.list(2).find((g) => g.text.startsWith('Hỏi 0105'));
  eq(top.count, 2);
  near(top.rate, 1, 1e-9);
});

test('Tách dòng không dấu cách (ATS0), ID 11 bit', () => {
  const f = parseFrameLine('7E803410578');
  eq(f.id, '7E8');
  eq(f.bytes.join(','), '3,65,5,120');
});
test('BusStats lọc ID bằng phần mềm (chế độ 7xx)', () => {
  const s = new BusStats((id) => id >= 0x700);
  ['1A0 00 01', '7E8 03 41 05 78'].forEach((l) => s.add(l));
  eq(s.frames, 1);
  eq(s.skipped, 1);
});
test('BusStats không ID (ATH0): nhận câu hỏi/trả lời OBD, gom phần còn lại', () => {
  const s = new BusStats(() => true, false);
  ['41 05 78', '410579', '0105', '41 0C 1A F8', '69 C3 00 00 00 00 00 00', '12 34', 'NO DATA'].forEach((l) => s.add(l));
  eq(s.frames, 6);
  eq(s.groups.size, 4); // trả 0105, hỏi 0105, trả 010C, dữ liệu khác
  eq(s.other.get('NO DATA'), 1);
  const r = s.list(1).find((g) => g.text.startsWith('Trả 0105'));
  eq(r.count, 2);
  eq(r.text.includes('81 °C'), true, r.text); // nhóm hiện giá trị của gói gần nhất
});
test('Không nhận nhầm gói tự phát bắt đầu bằng 01/41', () => {
  eq(looksLikeObd([0x01, 0x9a, 0, 0, 0, 0, 0]), false);
  eq(looksLikeObd([0x41, 0x05, 0x78, 0x00]), false); // thừa byte
  eq(looksLikeObd([0x01, 0x0c, 0x0d]), true);
  eq(looksLikeObd([0x41, 0x0c, 0x1a, 0xf8, 0x0d, 0x32]), true);
});

// ---------------------------------------------------------------- parseMode01 (FR-027)

test('Phản hồi nhiều frame bị gói khác chen giữa vẫn ghép đúng', () => {
  const m = parseMode01(['008', '0:410C1AF80D32', '410578', '1:053C']);
  eq(m.get(0x0d).join(','), '50');
  eq(m.get(0x0c).join(','), '26,248');
  eq(m.get(0x05).join(','), '60'); // giá trị trong câu trả lời của app, không phải gói chen
});
test('Byte dữ liệu 0x41 không bị coi là đầu phản hồi', () => {
  eq(parseMode01(['1:410D99']).size, 0); // frame mất đầu
  eq(parseMode01(['0C1A410D99']).size, 0);
});

// ---------------------------------------------------------------- hiển thị

const out = document.getElementById('out');
for (const r of results) {
  const div = document.createElement('div');
  div.className = r.ok ? 'ok' : 'fail';
  div.textContent = `${r.ok ? '✔' : '✘'} ${r.name}`;
  if (!r.ok) {
    const pre = document.createElement('pre');
    pre.textContent = r.err;
    div.appendChild(pre);
  }
  out.appendChild(div);
}
const failed = results.filter((r) => !r.ok).length;
document.getElementById('summary').textContent = `${results.length - failed}/${results.length} đạt${failed ? ` – ${failed} lỗi` : ''}`;
document.getElementById('summary').className = failed ? 'fail' : 'ok';
window.testResults = { total: results.length, failed, results };
