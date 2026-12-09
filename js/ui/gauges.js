// Các kiểu đồng hồ: kim tròn (SVG), thanh, số. Mỗi widget có set(value) rẻ để gọi mỗi khung hình.
const NS = 'http://www.w3.org/2000/svg';
const A0 = -135; // góc bắt đầu (độ, 0 = 12 giờ, chiều kim đồng hồ)
const A1 = 135;

function svg(tag, attrs = {}, parent) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent?.appendChild(el);
  return el;
}

function html(tag, cls, parent, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  parent?.appendChild(el);
  return el;
}

const polar = (r, a) => {
  const rad = (a * Math.PI) / 180;
  return [100 + r * Math.sin(rad), 100 - r * Math.cos(rad)];
};

function arcPath(r, a0, a1) {
  const [x0, y0] = polar(r, a0);
  const [x1, y1] = polar(r, a1);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function niceStep(range, target = 8) {
  const raw = range / target;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * p;
}

export function fmt(v, d) {
  return v == null || !isFinite(v) ? '--' : v.toFixed(d);
}

/**
 * Tạo widget.
 * @param {object} w   cấu hình widget (type, size, min, max, warnHigh, warnLow, color, label, decimals)
 * @param {object} def định nghĩa PID (name, short, unit)
 */
export function createWidget(w, def) {
  const el = html('div', `widget w-${w.type}`);
  el.dataset.id = w.id;
  el.style.setProperty('--c', w.color);
  const label = w.label || def.short || def.name;
  const impl = w.type === 'dial' ? dial(el, w, def, label) : w.type === 'bar' ? bar(el, w, def, label) : number(el, w, def, label);
  let alarm = null;
  let na = false;
  return {
    el,
    w,
    def,
    disp: null, // giá trị đang hiển thị (đã nội suy)
    shown: undefined,
    set(v) {
      this.shown = v;
      impl.set(v);
    },
    setAlarm(a) {
      if (a === alarm) return;
      alarm = a;
      el.classList.toggle('alarm-high', a === 'high');
      el.classList.toggle('alarm-low', a === 'low');
    },
    setNA(flag) {
      if (flag === na) return;
      na = flag;
      el.classList.toggle('na', flag);
    },
    setStale(flag) {
      el.classList.toggle('stale', flag);
    },
  };
}

function dial(el, w, def, label) {
  const { min, max } = w;
  const range = max - min || 1;
  const clampV = (v) => Math.min(max, Math.max(min, v));
  const ang = (v) => A0 + ((clampV(v) - min) / range) * (A1 - A0);

  // Kiểu "Thể thao" (FR-043), chuyển từ preview/themes.html (viewBox 300) sang viewBox 200.
  const root = svg('svg', { viewBox: '0 0 200 200', class: 'dial', 'aria-label': label }, el);
  svg('circle', { cx: 100, cy: 100, r: 93, class: 'face' }, root);
  if (w.warnLow != null && w.warnLow > min) svg('path', { d: arcPath(89.5, A0, ang(w.warnLow)), class: 'zone low' }, root);
  if (w.warnHigh != null && w.warnHigh < max) svg('path', { d: arcPath(89.5, ang(w.warnHigh), A1), class: 'zone high' }, root);
  svg('path', { d: arcPath(82.5, A0, A1), class: 'track' }, root);
  const valArc = svg('path', { d: arcPath(82.5, A0, A1), class: 'val', pathLength: 1000, 'stroke-dasharray': '0 1000', visibility: 'hidden' }, root);

  const step = niceStep(range);
  const minor = step / 4;
  const scale = max >= 2000 && step >= 500 ? 1000 : 1;
  const ticks = svg('g', { class: 'ticks' }, root);
  const first = Math.ceil(min / minor - 1e-9) * minor;
  for (let v = first; v <= max + 1e-9; v += minor) {
    const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
    const a = ang(v);
    const [x0, y0] = polar(85, a);
    const [x1, y1] = polar(major ? 72 : 78.5, a);
    svg('line', { x1: x0.toFixed(2), y1: y0.toFixed(2), x2: x1.toFixed(2), y2: y1.toFixed(2), class: major ? 'major' : 'minor' }, ticks);
    if (major) {
      const [tx, ty] = polar(60, a);
      const t = svg('text', { x: tx.toFixed(2), y: (ty + 4.3).toFixed(2), class: 'tick-label' }, ticks);
      t.textContent = String(+(v / scale).toFixed(2));
    }
  }

  const lblText = svg('text', { x: 100, y: 70, class: 'dial-label' }, root);
  lblText.textContent = label.toLocaleUpperCase('vi');
  const valText = svg('text', { x: 100, y: 143, class: 'dial-value' }, root);
  valText.textContent = '--';
  const unitText = svg('text', { x: 100, y: 159, class: 'dial-unit' }, root);
  unitText.textContent = scale > 1 ? `×1000 ${def.unit}` : def.unit;

  const needle = svg('g', { class: 'needle', transform: `rotate(${A0} 100 100)` }, root);
  svg('line', { x1: 100, y1: 100, x2: 100, y2: 22.5 }, needle);
  svg('circle', { cx: 100, cy: 100, r: 7.3, class: 'hub' }, root);

  let lastStr = '';
  let lastFrac = -1;
  return {
    set(v) {
      const a = v == null ? A0 : ang(v);
      needle.setAttribute('transform', `rotate(${a.toFixed(2)} 100 100)`);
      const frac = v == null ? 0 : (clampV(v) - min) / range;
      if (frac !== lastFrac) {
        // dasharray thay vì dashoffset: khi bằng 0 ẩn hẳn, không còn chấm đầu tròn ở cuối cung.
        valArc.setAttribute('stroke-dasharray', `${(1000 * frac).toFixed(1)} 1000`);
        valArc.setAttribute('visibility', frac > 0.001 ? 'visible' : 'hidden');
        lastFrac = frac;
      }
      const s = fmt(v, w.decimals);
      if (s !== lastStr) valText.textContent = lastStr = s;
    },
  };
}

function bar(el, w, def, label) {
  const { min, max } = w;
  const range = max - min || 1;
  const head = html('div', 'bar-head', el);
  html('span', 'lbl', head, label);
  const valWrap = html('span', 'valwrap', head);
  const val = html('span', 'val', valWrap, '--');
  html('span', 'unit', valWrap, def.unit);
  const track = html('div', 'bar-track', el);
  const pct = (v) => ((Math.min(max, Math.max(min, v)) - min) / range) * 100;
  if (w.warnLow != null && w.warnLow > min) {
    const z = html('div', 'bar-zone low', track);
    z.style.left = '0';
    z.style.width = pct(w.warnLow) + '%';
  }
  if (w.warnHigh != null && w.warnHigh < max) {
    const z = html('div', 'bar-zone high', track);
    z.style.left = pct(w.warnHigh) + '%';
    z.style.right = '0';
  }
  const fill = html('div', 'bar-fill', track);
  const scale = html('div', 'bar-scale', el);
  html('span', '', scale, String(min));
  html('span', '', scale, String(max));
  let lastStr = '';
  return {
    set(v) {
      fill.style.transform = `scaleX(${v == null ? 0 : (pct(v) / 100).toFixed(4)})`;
      const s = fmt(v, w.decimals);
      if (s !== lastStr) val.textContent = lastStr = s;
    },
  };
}

function number(el, w, def, label) {
  html('div', 'num-lbl', el, label);
  const val = html('div', 'num-val', el, '--');
  html('div', 'num-unit', el, def.unit);
  let lastStr = '';
  return {
    set(v) {
      const s = fmt(v, w.decimals);
      if (s !== lastStr) val.textContent = lastStr = s;
    },
  };
}
