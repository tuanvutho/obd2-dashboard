// Trip computer (spec 002): nhận mẫu từ phiên OBD, ghi chuyến, phát số liệu tính toán.
// Không DOM, không localStorage; thời gian lấy qua now() → kiểm thử được với đồng hồ giả.
import { Emitter } from '../core/events.js';
import { mafToLph, speedDensityMaf, trapezoid, tripDistance, per100 } from './fuel.js';

export const START_RPM = 300; // FR-101
export const END_AFTER_MS = 30000; // FR-102
const ODO_EVERY_MS = 60000; // FR-108
const MAX_GAP_S = 5; // FR-107
const INST_WINDOW_MS = 3000; // FR-114

export const CALC_KEYS = ['trip_dist', 'trip_fuel', 'trip_avg', 'inst_cons', 'fuel_lph', 'trip_time', 'trip_avgspeed', 'trip_cost'];

/** Tổng kết một chuyến (dùng cho bảng tổng kết, lịch sử, CSV). */
export function summarize(tr, settings = {}) {
  const calib = tr.calib ?? (+settings.fuelCalib || 1);
  const price = tr.price ?? (+settings.fuelPrice || 0);
  const dist = tripDistance(tr);
  const liters = tr.fuelL * calib;
  const end = tr.endAt ?? tr.lastAt;
  return {
    id: tr.id,
    startAt: tr.startAt,
    endAt: end,
    durationS: Math.max(0, (end - tr.startAt) / 1000 - (tr.pauseS || 0)),
    km: dist.km,
    kmBy: dist.by,
    kmInt: tr.distInt,
    liters,
    rawLiters: tr.fuelL, // chưa hiệu chỉnh – dùng cho FR-113
    idleLiters: tr.idleFuelL * calib,
    l100: per100(liters, tr.distInt), // D5: cùng tập mẫu với lít
    cost: liters * price,
    avgSpeed: tr.moveS > 10 ? tr.distInt / (tr.moveS / 3600) : null,
    maxSpeed: tr.maxSpeed,
    maxRpm: tr.maxRpm,
    moveS: tr.moveS,
    idleS: tr.idleS,
    gapS: tr.gapS,
    source: tr.source,
    calib,
    untrackedKm: tr.untrackedKm || 0,
    merged: tr.merged || 0,
  };
}

export class TripRecorder extends Emitter {
  state = 'idle'; // idle | running | ended
  trip = null;
  source = null; // 'fuelrate' | 'maf' | 'sd' | null
  lastOdo = null; // giá trị 0131 cuối của chuyến đã đóng trước (FR-110)

  #last = {};
  #prevSpeed = null;
  #prevFuel = null;
  #prevRpm = null;
  #lastOdoReq = 0;
  #win = { lph: [], speed: [] };

  constructor(settings, now = () => Date.now()) {
    super();
    this.settings = settings;
    this.now = now;
  }

  setSource(src) {
    if (src === this.source) return;
    this.source = src;
    this.#prevFuel = null;
    if (this.trip && this.state === 'running' && src) this.trip.source = src;
  }

  // ------------------------------------------------------------ mẫu vào

  onSample(key, v, t = this.now()) {
    if (!Number.isFinite(v)) return;
    this.#last[key] = { v, t };
    if (key === 'rpm') return this.#onRpm(v, t);
    if (key === 'speed') return this.#onSpeed(v, t);
    if (key === 'odo') return this.#onOdo(v, t);
    const fuelType = this.settings.fuelType;
    if (this.source === 'fuelrate' && key === 'fuelrate') this.#onFuel(v, t);
    else if (this.source === 'maf' && key === 'maf') this.#onFuel(mafToLph(v, fuelType), t);
    else if (this.source === 'sd' && key === 'map') {
      const rpm = this.#fresh('rpm', t);
      const iat = this.#fresh('iat', t, 15000);
      if (rpm == null || iat == null) return;
      const maf = speedDensityMaf({ rpm, mapKpa: v, iatC: iat, dispL: +this.settings.engineL || 1.5 });
      if (maf != null) this.#onFuel(mafToLph(maf, fuelType), t);
    }
  }

  #fresh(key, t, maxAge = 3000) {
    const s = this.#last[key];
    return s && t - s.t <= maxAge ? s.v : null;
  }

  #onRpm(v, t) {
    const running = v > START_RPM;
    if (running) {
      if (this.state === 'idle') this.#start(t);
      else if (this.state === 'ended') {
        const mergeMs = (+this.settings.tripMergeMin || 0) * 60000;
        if (mergeMs > 0 && t - this.trip.lastAt <= mergeMs) this.#resume(t);
        else {
          this.#close();
          this.#start(t);
        }
      }
    }
    if (this.state !== 'running') {
      this.#prevRpm = { v, t };
      return;
    }
    const tr = this.trip;
    if (running) tr.lastAt = t;
    tr.maxRpm = Math.max(tr.maxRpm, v);
    if (this.#prevRpm && running) {
      const dt = (t - this.#prevRpm.t) / 1000;
      if (dt > 0 && dt <= MAX_GAP_S) {
        if ((this.#fresh('speed', t) ?? 0) >= 1) tr.moveS += dt;
        else tr.idleS += dt;
      }
    }
    this.#prevRpm = { v, t };
    if (t - this.#lastOdoReq >= ODO_EVERY_MS) {
      this.#lastOdoReq = t;
      this.emit('needOdo');
    }
  }

  #onSpeed(v, t) {
    if (this.state === 'running') {
      const { area, gapS } = trapezoid(this.#prevSpeed, { v, t }, MAX_GAP_S);
      this.trip.distInt += area;
      this.trip.gapS += gapS;
      this.trip.maxSpeed = Math.max(this.trip.maxSpeed, v);
    }
    this.#prevSpeed = { v, t };
    this.#push(this.#win.speed, v, t);
  }

  #onFuel(lph, t) {
    if (!Number.isFinite(lph) || lph < 0) return;
    if (this.state === 'running') {
      const { area } = trapezoid(this.#prevFuel, { v: lph, t }, MAX_GAP_S);
      this.trip.fuelL += area;
      if ((this.#fresh('speed', t) ?? 0) < 1) this.trip.idleFuelL += area;
    }
    this.#prevFuel = { v: lph, t };
    this.#push(this.#win.lph, lph, t);
    this.#publish(t);
  }

  #onOdo(v) {
    const tr = this.trip;
    if (!tr || this.state !== 'running') return;
    if (tr.odoStart == null) {
      tr.odoStart = v;
      tr.distAtOdoStart = tr.distInt;
      // FR-110: quãng đường xe chạy khi không mở app.
      if (this.lastOdo != null) {
        const d = v - this.lastOdo;
        if (d >= 1 && d < 5000) tr.untrackedKm = d;
      }
    }
    tr.odoLast = v;
    tr.distAtOdoLast = tr.distInt;
  }

  #push(arr, v, t) {
    arr.push({ v, t });
    while (arr.length && t - arr[0].t > INST_WINDOW_MS) arr.shift();
  }

  #avg(arr, t) {
    const recent = arr.filter((s) => t - s.t <= INST_WINDOW_MS);
    return recent.length ? recent.reduce((s, x) => s + x.v, 0) / recent.length : null;
  }

  // ------------------------------------------------------------ vòng đời chuyến

  #start(t) {
    this.trip = {
      id: 't' + t.toString(36),
      startAt: t,
      lastAt: t,
      endAt: null,
      distInt: 0,
      fuelL: 0,
      idleFuelL: 0,
      moveS: 0,
      idleS: 0,
      gapS: 0,
      pauseS: 0,
      maxSpeed: 0,
      maxRpm: 0,
      odoStart: null,
      odoLast: null,
      distAtOdoStart: 0,
      distAtOdoLast: 0,
      untrackedKm: 0,
      source: this.source,
      fuelType: this.settings.fuelType || 'petrol',
      merged: 0,
    };
    this.state = 'running';
    this.#prevSpeed = this.#prevFuel = this.#prevRpm = null;
    this.#lastOdoReq = t;
    this.emit('needOdo');
    this.emit('start', this.trip);
  }

  #resume(t) {
    const tr = this.trip;
    tr.pauseS += (t - tr.lastAt) / 1000;
    tr.endAt = null;
    tr.merged++;
    this.state = 'running';
    this.#prevSpeed = this.#prevFuel = this.#prevRpm = null;
    this.emit('resume', tr);
  }

  #end() {
    const tr = this.trip;
    tr.endAt = tr.lastAt;
    this.state = 'ended';
    this.emit('ended', summarize(tr, this.settings), tr);
  }

  #close() {
    const tr = this.trip;
    if (!tr) return;
    tr.endAt = tr.endAt ?? tr.lastAt;
    tr.calib = +this.settings.fuelCalib || 1;
    tr.price = +this.settings.fuelPrice || 0;
    if (tr.odoLast != null) this.lastOdo = tr.odoLast;
    this.trip = null;
    this.state = 'idle';
    this.emit('closed', tr);
  }

  /** Gọi mỗi giây: điều kiện kết thúc (FR-102), hết hạn gộp (FR-103), phát số liệu. */
  tick(t = this.now()) {
    if (this.state === 'running' && t - this.trip.lastAt >= END_AFTER_MS) this.#end();
    if (this.state === 'ended') {
      const mergeMs = (+this.settings.tripMergeMin || 0) * 60000;
      if (t - this.trip.lastAt > mergeMs) this.#close();
    }
    this.#publish(t);
  }

  /** FR-104: kết thúc ngay (không chờ gộp). */
  endNow(t = this.now()) {
    if (!this.trip) return;
    if (this.state === 'running') this.#end();
    this.#close();
    this.#publish(t);
  }

  /** FR-104: đóng chuyến hiện tại; nếu máy đang nổ thì mở chuyến mới ngay. */
  startNew(t = this.now()) {
    if (this.trip) this.endNow(t);
    const rpm = this.#fresh('rpm', t);
    if (rpm != null && rpm > START_RPM) this.#start(t);
    this.#publish(t);
  }

  // ------------------------------------------------------------ lưu tạm (FR-105)

  snapshot() {
    return this.trip ? { trip: { ...this.trip }, lastOdo: this.lastOdo } : { trip: null, lastOdo: this.lastOdo };
  }

  /** Khôi phục sau khi tải lại trang: coi như chuyến đã dừng ở mẫu cuối; quy tắc gộp quyết định tiếp. */
  restore(snap) {
    if (!snap) return;
    if (Number.isFinite(snap.lastOdo)) this.lastOdo = snap.lastOdo;
    if (!snap.trip || !Number.isFinite(snap.trip.startAt)) return;
    this.trip = { ...snap.trip, endAt: snap.trip.lastAt };
    this.state = 'ended';
  }

  // ------------------------------------------------------------ số liệu cho dashboard

  liveSummary() {
    return this.trip ? summarize(this.trip, this.settings) : null;
  }

  #publish(t) {
    const out = Object.fromEntries(CALC_KEYS.map((k) => [k, null]));
    const tr = this.trip;
    if (tr) {
      const s = summarize(tr, this.settings);
      out.trip_dist = this.state === 'running' ? tr.distInt : s.km;
      out.trip_fuel = s.liters;
      out.trip_avg = s.l100;
      out.trip_time = (this.state === 'running' ? (t - tr.startAt) / 1000 - tr.pauseS : s.durationS) / 60;
      out.trip_avgspeed = s.avgSpeed;
      out.trip_cost = s.cost / 1000;
      if (this.state === 'running') {
        const lph = this.#avg(this.#win.lph, t);
        const spd = this.#avg(this.#win.speed, t);
        out.fuel_lph = lph == null ? null : lph * s.calib;
        out.inst_cons = lph != null && spd != null && spd >= 5 ? ((lph * s.calib) / spd) * 100 : null; // D6
      }
    }
    this.emit('publish', out);
  }
}
