// Giao diện trip computer (spec 002): màn hình chuyến đi, bảng tổng kết, đổ xăng (FR-113, FR-121–123).
import { loadTrips, deleteTrip, loadFuelups, addFuelup, tripsToCsv } from '../core/trip-store.js';
import { suggestCalib, SOURCE_LABEL } from '../obd/fuel.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const nf = (v, d = 1) => (Number.isFinite(v) ? v.toLocaleString('vi-VN', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–');
const money = (v) => (Number.isFinite(v) ? Math.round(v).toLocaleString('vi-VN') + ' đ' : '–');
const dur = (s) => {
  if (!Number.isFinite(s)) return '–';
  const m = Math.round(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)} giờ ${m % 60} phút` : `${m} phút`;
};
const when = (t) => new Date(t).toLocaleString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export function summaryHtml(s) {
  const cell = (label, value) => `<div><small>${label}</small><b>${value}</b></div>`;
  return `<div class="sum-grid">
    ${cell('Quãng đường', `${nf(s.km, 1)} km`)}
    ${cell('Thời gian', dur(s.durationS))}
    ${cell('Nhiên liệu', `${nf(s.liters, 2)} L`)}
    ${cell('Tiêu hao TB', s.l100 == null ? '–' : `${nf(s.l100, 1)} L/100km`)}
    ${cell('Chi phí', money(s.cost))}
    ${cell('Tốc độ TB / max', `${nf(s.avgSpeed, 0)} / ${nf(s.maxSpeed, 0)} km/h`)}
    ${cell('Đứng yên nổ máy', `${dur(s.idleS)} · ${nf(s.idleLiters, 2)} L`)}
    ${cell('Vòng tua max', `${nf(s.maxRpm, 0)} rpm`)}
  </div>
  <p class="hint">Km theo ${s.kmBy === 'odo' ? 'bộ đếm xe (0131)' : 'tích phân tốc độ'} · nhiên liệu từ ${esc(SOURCE_LABEL[s.source] || 'không có nguồn')} · hệ số ${nf(s.calib, 2)}${
    s.gapS > 5 ? ` · mất mẫu ${Math.round(s.gapS)} s` : ''
  }${s.merged ? ` · gộp ${s.merged} lần tắt/nổ máy` : ''}${s.untrackedKm ? ` · ${nf(s.untrackedKm, 0)} km chạy khi không mở app` : ''}</p>`;
}

export class TripsView {
  constructor({ recorder, settings, toast, persist }) {
    this.rec = recorder;
    this.settings = settings;
    this.toast = toast;
    this.persist = persist;
    this.$ = (id) => document.getElementById(id);
    this.root = this.$('trips');
    this.#wire();
  }

  #wire() {
    const $ = this.$;
    $('btnTripsClose').addEventListener('click', () => this.close());
    $('btnTripEnd').addEventListener('click', () => {
      if (!this.rec.trip) return this.toast('Không có chuyến nào đang ghi');
      this.rec.endNow();
      this.render();
    });
    $('btnTripNew').addEventListener('click', () => {
      this.rec.startNew();
      this.toast(this.rec.trip ? 'Đã bắt đầu chuyến mới' : 'Đã đóng chuyến – chuyến mới bắt đầu khi máy nổ');
      this.render();
    });
    $('btnTripCsv').addEventListener('click', () => this.#exportCsv());
    $('btnFuelup').addEventListener('click', () => this.#openFuelup());
    $('tripList').addEventListener('click', (e) => {
      const id = e.target.closest('button[data-del]')?.dataset.del;
      if (!id || !confirm('Xoá chuyến này khỏi lịch sử?')) return;
      deleteTrip(id);
      this.render();
    });
    $('fuelupDlg').addEventListener('close', () => this.#saveFuelup());
  }

  get isOpen() {
    return !this.root.hidden;
  }

  open() {
    this.root.hidden = false;
    this.render();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.#renderCurrent(), 1000);
  }

  close() {
    this.root.hidden = true;
    clearInterval(this.timer);
  }

  showSummary(s) {
    this.$('tripSumBody').innerHTML = summaryHtml(s);
    const dlg = this.$('tripSumDlg');
    if (!dlg.open) dlg.showModal();
  }

  render() {
    this.#renderCurrent();
    this.#renderTotals();
    this.#renderList();
    this.#renderFuelups();
  }

  #renderCurrent() {
    const s = this.rec.liveSummary();
    const st = this.rec.state;
    const head = !s
      ? '<p class="hint">Chưa có chuyến nào đang ghi. Chuyến tự bắt đầu khi máy nổ (vòng tua > 300).</p>'
      : `<p class="hint">${st === 'running' ? '● Đang ghi' : '◌ Máy đã tắt – chờ gộp chuyến'} · bắt đầu ${when(s.startAt)}</p>`;
    const warn = !this.settings.tripEnabled ? '<p class="warn">Ghi chuyến đang tắt trong Cài đặt.</p>' : '';
    const noSrc = s && !this.rec.source ? '<p class="warn">Xe không báo MAF / 015E / MAP → không tính được nhiên liệu, chỉ có quãng đường.</p>' : '';
    this.$('tripCurrent').innerHTML = warn + head + noSrc + (s ? summaryHtml(s) : '');
    this.$('btnTripEnd').disabled = !s;
  }

  #renderTotals() {
    const trips = loadTrips();
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const sum = (from) => {
      const list = trips.filter((t) => t.startAt >= from);
      const km = list.reduce((a, t) => a + t.km, 0);
      const l = list.reduce((a, t) => a + (t.liters || 0), 0);
      const kmInt = list.reduce((a, t) => a + (t.kmInt || 0), 0);
      return {
        n: list.length,
        km,
        l,
        cost: list.reduce((a, t) => a + (t.cost || 0), 0),
        l100: kmInt >= 0.5 ? (l / kmInt) * 100 : null,
        untracked: list.reduce((a, t) => a + (t.untrackedKm || 0), 0),
      };
    };
    const card = (title, x) =>
      `<div class="card"><small>${title} · ${x.n} chuyến</small><b>${nf(x.km, 1)} km · ${nf(x.l, 1)} L</b><span>${
        x.l100 == null ? '' : nf(x.l100, 1) + ' L/100km · '
      }${money(x.cost)}${x.untracked ? ` · +${nf(x.untracked, 0)} km không theo dõi` : ''}</span></div>`;
    this.$('tripTotals').innerHTML = card('Hôm nay', sum(dayStart)) + card('Tháng này', sum(monthStart)) + card('Tất cả', sum(0));
  }

  #renderList() {
    const trips = loadTrips().slice(-100).reverse();
    this.$('tripList').innerHTML = trips.length
      ? trips
          .map(
            (t) => `<div class="trip-item"><b>${when(t.startAt)} · ${nf(t.km, 1)} km · ${nf(t.liters, 2)} L</b>
            <button data-del="${esc(t.id)}" title="Xoá" class="danger">✕</button>
            <span>${dur(t.durationS)} · ${t.l100 == null ? '–' : nf(t.l100, 1) + ' L/100km'} · ${money(t.cost)} · TB ${nf(t.avgSpeed, 0)} km/h</span></div>`,
          )
          .join('')
      : '<p class="hint">Chưa có chuyến nào.</p>';
  }

  #renderFuelups() {
    const list = loadFuelups().slice(-30).reverse();
    this.$('fuelupList').innerHTML = list.length
      ? list
          .map(
            (f) => `<div class="trip-item"><b>${when(f.t)} · ${nf(f.liters, 2)} L${f.full ? ' (đầy bình)' : ''}</b>
            <span>${f.price ? money(f.price) + '/L · ' : ''}${f.suggest ? `app tính ${nf(f.appL, 2)} L → hệ số đề xuất ${nf(f.suggest, 2)}` : ''}</span></div>`,
          )
          .join('')
      : '<p class="hint">Chưa ghi lần đổ xăng nào. Ghi các lần đổ đầy bình để app tự hiệu chỉnh mức tiêu hao.</p>';
  }

  // FR-113: lít app tính (chưa hiệu chỉnh) kể từ lần đổ đầy trước.
  #rawSinceLastFull() {
    const lastFull = loadFuelups().filter((f) => f.full).pop();
    if (!lastFull) return null;
    const closed = loadTrips().filter((t) => t.startAt >= lastFull.t);
    const live = this.rec.liveSummary();
    return closed.reduce((a, t) => a + (t.rawLiters ?? t.liters / (t.calib || 1)), 0) + (live && live.startAt >= lastFull.t ? live.rawLiters : 0);
  }

  #openFuelup() {
    const f = this.$('fuelupForm');
    f.reset();
    f.elements.price.value = this.settings.fuelPrice || '';
    const raw = this.#rawSinceLastFull();
    this.$('fuelupHint').textContent =
      raw == null
        ? 'Lần đổ đầy đầu tiên chỉ làm mốc. Từ lần đổ đầy sau, app so số lít thực tế với số app tính để đề xuất hệ số hiệu chỉnh.'
        : `Từ lần đổ đầy trước, app tính được ${nf(raw * (+this.settings.fuelCalib || 1), 2)} L (chưa hiệu chỉnh: ${nf(raw, 2)} L).`;
    this.$('fuelupDlg').returnValue = '';
    this.$('fuelupDlg').showModal();
  }

  #saveFuelup() {
    const dlg = this.$('fuelupDlg');
    if (dlg.returnValue !== 'save') return;
    const f = this.$('fuelupForm').elements;
    const liters = Number(f.liters.value);
    if (!(liters > 0)) return;
    const price = Number(f.price.value) || 0;
    const full = f.full.checked;
    const raw = full ? this.#rawSinceLastFull() : null;
    const suggest = raw != null && raw > 1 ? suggestCalib(liters, raw) : null;
    addFuelup({ t: Date.now(), liters, price, full, appL: raw, suggest });
    if (price > 0 && price !== this.settings.fuelPrice) {
      this.settings.fuelPrice = price;
      this.persist();
    }
    if (suggest && suggest >= 0.5 && suggest <= 2) {
      if (confirm(`App tính ${nf(raw, 2)} L, thực tế ${nf(liters, 2)} L.\nÁp dụng hệ số hiệu chỉnh ${nf(suggest, 2)} (hiện tại ${nf(+this.settings.fuelCalib || 1, 2)})?`)) {
        this.settings.fuelCalib = suggest;
        this.persist();
        this.toast(`Đã áp dụng hệ số ${nf(suggest, 2)}`);
      }
    } else this.toast('Đã ghi lần đổ xăng');
    this.render();
  }

  #exportCsv() {
    const trips = loadTrips();
    if (!trips.length) return this.toast('Chưa có chuyến nào để xuất');
    const blob = new Blob([tripsToCsv(trips)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `chuyen-di-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
}
