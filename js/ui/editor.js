// Hộp thoại thêm / sửa đồng hồ.
import { PIDS } from '../obd/pids.js';
import { SIZE_LABELS, TYPE_LABELS, makeWidget } from '../core/storage.js';

const SWATCHES = ['#39d0ff', '#7cf29a', '#ffb347', '#f07178', '#c792ea', '#ffcb6b', '#82aaff', '#ffffff'];

export class WidgetEditor {
  #dlg;
  #form;
  #resolve = null;
  #current = null;
  #isNew = false;

  constructor(dlg) {
    this.#dlg = dlg;
    this.#form = dlg.querySelector('form');
    const f = this.#form;
    const opt = (sel, value, text) => sel.add(new Option(text, value));
    for (const d of Object.values(PIDS)) opt(f.pid, d.key, `${d.name} (${d.unit})`);
    for (const [k, v] of Object.entries(TYPE_LABELS)) opt(f.type, k, v);
    for (const [k, v] of Object.entries(SIZE_LABELS)) opt(f.size, k, v);

    const sw = dlg.querySelector('#swatches');
    for (const c of SWATCHES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.style.background = c;
      b.title = c;
      b.addEventListener('click', () => (f.color.value = c));
      sw.appendChild(b);
    }

    // Đổi thông số → điền sẵn min/max/cảnh báo mặc định của thông số đó.
    f.pid.addEventListener('change', () => {
      const base = makeWidget(f.pid.value, f.type.value, f.size.value);
      this.#fill({ ...base, type: f.type.value, size: f.size.value, label: '' });
    });

    dlg.querySelector('#widgetDelete').addEventListener('click', () => {
      this.#finish({ action: 'delete', widget: this.#current });
      dlg.close();
    });

    dlg.addEventListener('close', () => {
      if (dlg.returnValue === 'save') this.#finish({ action: 'save', widget: this.#read() });
      else this.#finish(null);
    });
  }

  #fill(w) {
    const f = this.#form;
    f.pid.value = w.pid;
    f.type.value = w.type;
    f.size.value = w.size;
    f.label.value = w.label || '';
    f.color.value = w.color;
    f.decimals.value = w.decimals;
    f.min.value = w.min;
    f.max.value = w.max;
    f.warnHigh.value = w.warnHigh ?? '';
    f.warnLow.value = w.warnLow ?? '';
  }

  #read() {
    const f = this.#form;
    const n = (el) => (el.value.trim() === '' ? null : Number(el.value));
    let min = n(f.min) ?? 0;
    let max = n(f.max) ?? 100;
    if (max <= min) max = min + 1;
    return {
      ...this.#current,
      pid: f.pid.value,
      type: f.type.value,
      size: f.size.value,
      label: f.label.value.trim(),
      color: f.color.value,
      decimals: Math.max(0, Math.min(3, Math.round(n(f.decimals) ?? 0))),
      min,
      max,
      warnHigh: n(f.warnHigh),
      warnLow: n(f.warnLow),
    };
  }

  #finish(result) {
    const r = this.#resolve;
    this.#resolve = null;
    r?.(result);
  }

  /** Mở hộp thoại. Trả về Promise<{action:'save'|'delete', widget} | null>. */
  open(widget) {
    this.#isNew = !widget;
    this.#current = widget ? { ...widget } : makeWidget('rpm', 'dial', 's');
    this.#dlg.querySelector('#widgetDlgTitle').textContent = this.#isNew ? 'Thêm đồng hồ' : 'Sửa đồng hồ';
    this.#dlg.querySelector('#widgetDelete').hidden = this.#isNew;
    this.#fill(this.#current);
    this.#dlg.returnValue = '';
    this.#dlg.showModal();
    return new Promise((resolve) => (this.#resolve = resolve));
  }
}
