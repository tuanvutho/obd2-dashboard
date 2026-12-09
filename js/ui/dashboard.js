// Dashboard: lưới tự co giãn, nhiều trang, chế độ sửa, vòng animation nội suy kim.
import { Emitter } from '../core/events.js';
import { createWidget } from './gauges.js';
import { PIDS } from '../obd/pids.js';
import { SIZES } from '../core/storage.js';

const GAP = 8;

export class Dashboard extends Emitter {
  pageIndex = 0;
  editing = false;
  widgets = [];
  #lastTs = 0;
  #layoutKey = '';

  /**
   * @param {object} o
   * @param {HTMLElement} o.root   vùng chứa (#dash)
   * @param {HTMLElement} o.grid   lưới (#grid)
   * @param {HTMLElement} o.tabs   thanh tab trang
   * @param {import('../obd/obd-session.js').ObdSession} o.session
   * @param {object} o.config
   */
  constructor({ root, grid, tabs, dots, session, config }) {
    super();
    Object.assign(this, { root, grid, tabs, dots, session, config });
    this.calcValues = new Map(); // số liệu trip computer (kind 'calc', spec 002) – sống cả khi mất kết nối
    new ResizeObserver(() => this.layout()).observe(root);
    window.addEventListener('orientationchange', () => setTimeout(() => this.layout(true), 250));
    this.#bindGestures();
    requestAnimationFrame(this.#frame);
  }

  get page() {
    return this.config.pages[this.pageIndex];
  }

  setPage(i) {
    const n = this.config.pages.length;
    this.pageIndex = ((i % n) + n) % n;
    this.render();
    this.emit('pagechange', this.page);
  }

  setEditing(flag) {
    this.editing = flag;
    this.root.classList.toggle('editing', flag);
    this.render();
  }

  activePids() {
    return new Set(this.page.widgets.map((w) => w.pid));
  }

  changed() {
    this.emit('change');
    this.render();
  }

  // ------------------------------------------------------------ render

  render() {
    this.grid.replaceChildren();
    this.widgets = [];
    for (const w of this.page.widgets) {
      const def = PIDS[w.pid];
      if (!def) continue;
      const wd = createWidget(w, def);
      if (this.editing) this.#addOverlay(wd);
      this.grid.appendChild(wd.el);
      this.widgets.push(wd);
    }
    if (this.editing) {
      const add = document.createElement('button');
      add.className = 'widget add-tile';
      add.innerHTML = '<span>＋</span><small>Thêm đồng hồ</small>';
      add.addEventListener('click', () => this.emit('add'));
      this.grid.appendChild(add);
    }
    if (!this.page.widgets.length && !this.editing) {
      const empty = document.createElement('div');
      empty.className = 'empty-page';
      empty.textContent = 'Trang trống – bấm ✎ để thêm đồng hồ';
      this.grid.appendChild(empty);
    }
    this.layout(true);
    this.#renderTabs();
    this.emit('activepids', this.activePids());
  }

  #addOverlay(wd) {
    const ov = document.createElement('div');
    ov.className = 'edit-overlay';
    const btn = (txt, title, fn) => {
      const b = document.createElement('button');
      b.textContent = txt;
      b.title = title;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        fn();
      });
      ov.appendChild(b);
    };
    btn('◀', 'Lên trước', () => this.#move(wd.w.id, -1));
    btn('⚙', 'Sửa', () => this.emit('edit', wd.w));
    btn('✕', 'Xoá', () => this.emit('remove', wd.w));
    btn('▶', 'Ra sau', () => this.#move(wd.w.id, 1));
    wd.el.appendChild(ov);
    wd.el.addEventListener('click', () => this.emit('edit', wd.w));
  }

  #move(id, dir) {
    const list = this.page.widgets;
    const i = list.findIndex((w) => w.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.changed();
  }

  #renderTabs() {
    this.tabs.replaceChildren();
    this.config.pages.forEach((p, i) => {
      const b = document.createElement('button');
      b.className = 'tab' + (i === this.pageIndex ? ' active' : '');
      b.textContent = p.name;
      b.addEventListener('click', () => this.setPage(i));
      this.tabs.appendChild(b);
    });
    if (this.dots) {
      this.dots.replaceChildren();
      if (this.config.pages.length > 1) {
        this.config.pages.forEach((_, i) => {
          const d = document.createElement('i');
          if (i === this.pageIndex) d.className = 'on';
          this.dots.appendChild(d);
        });
      }
    }
  }

  // ------------------------------------------------------------ layout

  layout(force = false) {
    const W = this.grid.clientWidth;
    const H = this.root.clientHeight - 16;
    if (!W || !H) return;
    const key = `${W}x${H}`;
    if (!force && key === this.#layoutKey) return;
    this.#layoutKey = key;

    const landscape = W > H;
    // Ô vuông: vừa theo chiều ngang (~100px/ô), và theo chiều cao (ngang: 4 hàng, dọc: 8 hàng).
    const byW = (W - GAP * (Math.max(4, Math.round(W / 100)) - 1)) / Math.max(4, Math.round(W / 100));
    const rows = landscape ? 4 : 8;
    const byH = (H - GAP * (rows - 1)) / rows;
    const cell = Math.max(56, Math.min(byW, byH));
    const cols = Math.max(4, Math.floor((W + GAP) / (cell + GAP)));

    this.grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    this.grid.style.gridAutoRows = `${cell.toFixed(1)}px`;
    this.grid.style.gap = `${GAP}px`;
    for (const el of this.grid.children) {
      const wd = this.widgets.find((x) => x.el === el);
      const [cw, ch] = wd ? SIZES[wd.w.size] || SIZES.s : [2, 2];
      el.style.gridColumn = `span ${Math.min(cw, cols)}`;
      el.style.gridRow = `span ${ch}`;
    }
  }

  // ------------------------------------------------------------ cử chỉ

  #bindGestures() {
    let start = null;
    this.root.addEventListener('pointerdown', (e) => {
      start = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    this.root.addEventListener('pointerup', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      const dt = performance.now() - start.t;
      start = null;
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
        this.emit('tap');
        return;
      }
      if (this.editing || dt > 700) return;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) {
        // Ở chế độ gương, hướng vuốt bị đảo.
        const dir = (dx < 0 ? 1 : -1) * (this.config.settings.mirror ? -1 : 1);
        this.setPage(this.pageIndex + dir);
      }
    });
    this.root.addEventListener('pointercancel', () => (start = null));
  }

  // ------------------------------------------------------------ animation

  #frame = (ts) => {
    requestAnimationFrame(this.#frame);
    const dt = this.#lastTs ? Math.min(0.25, (ts - this.#lastTs) / 1000) : 0;
    this.#lastTs = ts;
    const tauMs = +this.config.settings.smoothingMs || 0;
    const k = tauMs <= 0 ? 1 : 1 - Math.exp(-dt / (tauMs / 1000));
    const now = performance.now();
    const { values, unsupported } = this.session;

    for (const wd of this.widgets) {
      const w = wd.w;
      const rec = values.get(w.pid) ?? this.calcValues.get(w.pid);
      wd.setNA(unsupported.has(w.pid));
      if (!rec) {
        if (wd.shown !== null) {
          wd.disp = null;
          wd.set(null);
        }
        wd.setAlarm(null);
        wd.setStale(false);
        continue;
      }
      wd.setStale(now - rec.t > 5000);
      const target = rec.v;
      wd.disp = wd.disp == null ? target : wd.disp + (target - wd.disp) * k;
      if (Math.abs(target - wd.disp) < (w.max - w.min) * 1e-4) wd.disp = target;
      if (wd.shown !== wd.disp) wd.set(wd.disp);
      wd.setAlarm(w.warnHigh != null && target >= w.warnHigh ? 'high' : w.warnLow != null && target <= w.warnLow ? 'low' : null);
    }
  };
}
