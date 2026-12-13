// Transport giả lập: đóng vai một adapter ELM327 nối với một chiếc xe ảo dùng CAN.
// Nhờ vậy chế độ demo chạy qua đúng lớp ELM327 + poller thật (kiểm thử được parser,
// gộp PID, hậu tố số phản hồi, phản hồi nhiều frame, rớt kết nối...).
import { Transport } from './transport.js';
import { hex2 } from '../obd/pids.js';

// Giống xe thật của người dùng: có MAF và 0131, không có 015E.
const SUPPORTED = [0x04, 0x05, 0x0b, 0x0c, 0x0d, 0x0f, 0x10, 0x11, 0x20, 0x2f, 0x31, 0x40, 0x42];

class VirtualCar {
  t = 0;
  speed = 0; // km/h
  rpm = 800;
  throttle = 0; // %
  coolant = 32;
  iat = 30;
  fuel = 63;
  volt = 14.1;
  engineOn = true;
  odoKm = 1234.4; // bộ đếm 0131 (spec 002, FR-150)

  step(dt) {
    if (!this.engineOn) {
      this.speed = 0;
      this.rpm = 0;
      this.throttle = 0;
      this.volt = 12.4;
      return;
    }
    this.t += dt;
    // Chu kỳ lái 40 s: tăng tốc, chạy đều, phanh, dừng đèn đỏ.
    const p = this.t % 40;
    let target;
    if (p < 9) target = 25 + p * 9;
    else if (p < 20) target = 95 + 8 * Math.sin(p);
    else if (p < 28) target = 95 - (p - 20) * 12;
    else target = 0;
    target = Math.max(0, target);
    const diff = target - this.speed;
    const accel = Math.max(-9, Math.min(5.5, diff * 0.9)); // km/h/s
    this.speed = Math.max(0, this.speed + accel * dt);
    const thrTarget = diff > 1 ? Math.min(100, 18 + diff * 2.2) : this.speed > 3 ? 12 : 0;
    this.throttle += (thrTarget - this.throttle) * Math.min(1, dt * 4);

    const gears = [
      [15, 115],
      [32, 62],
      [52, 43],
      [75, 33],
      [999, 26],
    ];
    const ratio = gears.find(([lim]) => this.speed < lim)[1];
    const rpmTarget = Math.max(780 + Math.random() * 40, this.speed * ratio + this.throttle * 6);
    this.rpm += (rpmTarget - this.rpm) * Math.min(1, dt * 6);

    this.coolant += (89 - this.coolant) * dt * 0.02 + (Math.random() - 0.5) * 0.05;
    this.iat += (34 + this.speed * 0.02 - this.iat) * dt * 0.05;
    this.fuel = Math.max(0, this.fuel - dt * 0.004);
    this.volt = 14.0 + Math.sin(this.t / 3) * 0.12 + (Math.random() - 0.5) * 0.04;
    this.odoKm += (this.speed * dt) / 3600;
  }

  get load() {
    return Math.min(100, 14 + this.throttle * 0.75 + this.rpm / 400);
  }

  // Trả về các byte dữ liệu (A, B...) của PID.
  bytesFor(pid) {
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
    switch (pid) {
      case 0x00:
      case 0x20:
      case 0x40: {
        const bits = [0, 0, 0, 0];
        for (const s of SUPPORTED) {
          if (s > pid && s <= pid + 32) {
            const i = s - pid - 1;
            bits[i >> 3] |= 0x80 >> (i & 7);
          }
        }
        return bits;
      }
      case 0x04: return [clamp((this.load * 255) / 100)];
      case 0x05: return [clamp(this.coolant + 40)];
      case 0x0b: return [clamp(28 + this.load * 0.75)];
      case 0x0c: {
        const v = Math.round(this.rpm * 4);
        return [(v >> 8) & 0xff, v & 0xff];
      }
      case 0x0d: return [clamp(this.speed)];
      case 0x0f: return [clamp(this.iat + 40)];
      case 0x10: {
        // Speed-density của động cơ 1,5 L, VE 0,85 → ~2,5 g/s khi chạy không tải, ~15 g/s khi chạy đều 95 km/h.
        const mapKpa = 28 + this.load * 0.75;
        const maf = ((this.rpm / 120) * 1.5 * 0.85 * mapKpa * 28.97) / (8.314 * (this.iat + 273.15));
        const v = Math.round(maf * 100);
        return [(v >> 8) & 0xff, v & 0xff];
      }
      case 0x11: return [clamp((this.throttle * 255) / 100)];
      case 0x2f: return [clamp((this.fuel * 255) / 100)];
      case 0x31: {
        const v = Math.floor(this.odoKm) & 0xffff;
        return [(v >> 8) & 0xff, v & 0xff];
      }
      case 0x42: {
        const v = Math.round(this.volt * 1000);
        return [(v >> 8) & 0xff, v & 0xff];
      }
      default: return null;
    }
  }
}

export class DemoTransport extends Transport {
  kind = 'demo';
  name = 'Demo ELM327';
  #car = new VirtualCar();
  #timer = null;
  #lastTick = 0;
  #st = null;
  #searched = false;
  #busy = false;

  #mon = null; // timer khi đang ATMA (FR-066)
  cloneQuirk = false; // true: giả lập lỗi clone khi nghe bus (FR-066), bật bằng ?demo&clone

  #reset() {
    this.#stopMonitor();
    this.#st = { echo: true, lf: true, spaces: true, headers: false, caf: true, cf: 0, cm: 0 };
    this.#searched = false;
  }

  // ------------------------------------------------ nghe bus (FR-066)
  // Giả lập một HUD hỏi 7DF mỗi 200 ms (ECU trả 7E8 sau ~20 ms) và hai gói tin tự phát
  // 20 lần/giây. ID 1A0 / 2B0 là ID bịa cho demo, KHÔNG phải mã thật của hãng nào.
  #startMonitor() {
    const HUD_PIDS = [0x0d, 0x0c, 0x05, 0x10, 0x04];
    let tick = 0;
    let hudIdx = 0;
    this.#mon = setInterval(() => {
      tick++;
      const car = this.#car;
      const frames = [];
      if (car.engineOn) {
        if (tick % 2 === 0) {
          const kmh = Math.round(car.speed * 100);
          frames.push([0x1a0, [0x00, 0x00, 0x00, 0x00, 0x00, (kmh >> 8) & 0xff, kmh & 0xff, tick & 0xff]]);
          const r = Math.round(car.rpm);
          frames.push([0x2b0, [(r >> 8) & 0xff, r & 0xff, Math.round(car.throttle * 2) & 0xff, 0, 0, 0, 0, 0]]);
        }
        if (tick % 8 === 0) {
          const pid = HUD_PIDS[hudIdx++ % HUD_PIDS.length];
          frames.push([0x7df, [0x02, 0x01, pid, 0x55, 0x55, 0x55, 0x55, 0x55]]);
          const b = car.bytesFor(pid);
          const pay = [0x41, pid, ...b];
          frames.push([0x7e8, [pay.length, ...pay, ...Array(7 - pay.length).fill(0x55)]]);
        }
      }
      const st = this.#st;
      const eol = st.lf ? '\r\n' : '\r';
      const sep = st.spaces ? ' ' : '';
      let out = '';
      for (const [id, bytes] of frames) {
        if ((id & st.cm) !== (st.cf & st.cm)) continue;
        let data = bytes;
        // CAF bật: bỏ byte đệm; khi không in ID thì bỏ cả byte PCI (giống ELM327 thật).
        if (st.caf && bytes[0] < 0x10) data = st.headers ? bytes.slice(0, 1 + bytes[0]) : bytes.slice(1, 1 + bytes[0]);
        const parts = data.map(hex2);
        if (st.headers) parts.unshift(id.toString(16).toUpperCase().padStart(3, '0'));
        out += parts.join(sep) + eol;
      }
      if (out) this.#emitChunked(out);
    }, 25);
  }

  #stopMonitor() {
    if (!this.#mon) return false;
    clearInterval(this.#mon);
    this.#mon = null;
    return true;
  }

  async connect() {
    await new Promise((r) => setTimeout(r, 400));
    this.#reset();
    this.#lastTick = performance.now();
    clearInterval(this.#timer);
    this.#timer = setInterval(() => {
      const now = performance.now();
      this.#car.step((now - this.#lastTick) / 1000);
      this.#lastTick = now;
    }, 50);
    this.connected = true;
  }

  async disconnect() {
    clearInterval(this.#timer);
    this.#stopMonitor();
    if (!this.connected) return;
    this.connected = false;
    this.emit('disconnect', { expected: true });
  }

  // Dùng ở màn hình chẩn đoán để thử cơ chế tự kết nối lại.
  simulateDrop() {
    if (!this.connected) return;
    clearInterval(this.#timer);
    this.#stopMonitor();
    this.connected = false;
    this.emit('disconnect', { expected: false });
  }

  /** FR-150: tắt / nổ máy xe ảo (tắt máy → ECU im lặng, mọi PID trả NO DATA). */
  setEngine(on) {
    this.#car.engineOn = !!on;
  }

  get engineOn() {
    return this.#car.engineOn;
  }

  info() {
    return { kind: this.kind, name: this.name, detail: 'Dữ liệu giả lập, giao thức ISO 15765-4 CAN' };
  }

  async write(text) {
    if (!this.connected) throw new Error('Chưa kết nối');
    // Đang ATMA: ký tự bất kỳ làm dừng nghe (ký tự đó bị bỏ), rồi in dấu nhắc.
    if (this.#stopMonitor()) {
      const eol = this.#st.lf ? '\r\n' : '\r';
      setTimeout(() => this.#emitChunked(eol + '>'), 30);
      return;
    }
    // Có thể bị chia nhỏ; ELM xử lý khi gặp '\r'.
    this._in = (this._in || '') + text;
    let i;
    while ((i = this._in.indexOf('\r')) >= 0) {
      const cmd = this._in.slice(0, i);
      this._in = this._in.slice(i + 1);
      this.#handle(cmd);
    }
  }

  #handle(rawCmd) {
    const st = this.#st;
    const cmd = rawCmd.replace(/\s+/g, '').toUpperCase();
    const eol = st.lf ? '\r\n' : '\r';
    let delay = 18 + Math.random() * 22; // giống độ trễ BLE thực tế
    let body;

    if (cmd === 'ATMA' && this.cloneQuirk && st.headers) {
      // Giả lập clone "v2.1" thật (thử xe 2026-12-09, lần 2): khi ATH1, ATMA làm nó dò lại giao thức
      // (SEARCHING... + tự hỏi 0100) rồi dừng sau ~0,4 s. CAF0 → NO DATA; CAF1 → in câu trả lời 0100.
      // Khi ATH0: đứng im, không in gì cho tới khi bị dừng (xem nhánh bên dưới).
      const sp = st.spaces ? ' ' : '';
      const ans = st.caf ? ['7E8', '06', '41', '00', ...this.#car.bytesFor(0x00).map(hex2)].join(sp) : 'NO DATA';
      setTimeout(() => this.#emitChunked((st.echo ? rawCmd + '\r' : '') + 'SEARCHING...' + eol + ans + eol + eol + '>'), 400);
      return;
    }
    if (cmd === 'ATMA' && this.cloneQuirk) {
      // Clone thật khi ATH0 (thử xe 2026-12-09, gõ tay ATMA): đứng im 8 s, không in dòng nào.
      if (st.echo) setTimeout(() => this.#emitChunked(rawCmd + '\r'), 10);
      this.#mon = setInterval(() => {}, 1000); // chỉ để #stopMonitor() biết đang "nghe"
      return;
    }
    if (cmd === 'ATMA') {
      // Không có '>' cho tới khi bị dừng.
      if (st.echo) setTimeout(() => this.#emitChunked(rawCmd + '\r'), 10);
      setTimeout(() => this.#startMonitor(), 20);
      return;
    }
    if (cmd.startsWith('AT')) {
      body = this.#at(cmd.slice(2));
      if (cmd === 'ATZ') delay = 600;
    } else if (/^[0-9A-F]+$/.test(cmd)) {
      const r = this.#obd(cmd);
      body = r.body;
      delay += r.extraDelay;
    } else if (cmd.startsWith('ST')) {
      body = '?';
    } else if (cmd === '') {
      body = '';
    } else {
      body = '?';
    }

    const echo = st.echo && rawCmd ? rawCmd + '\r' : '';
    // ATZ bật lại echo nên phần echo của chính ATZ vẫn được in ra.
    const lines = body
      .split('\n')
      .map((l) => (st.spaces ? l : l.replace(/ /g, '')))
      .join(eol);
    const out = echo + lines + eol + eol + '>';
    setTimeout(() => this.#emitChunked(out), delay);
  }

  #emitChunked(text) {
    if (!this.connected) return;
    // Cắt thành mẩu 20 byte giống thông báo BLE.
    for (let i = 0; i < text.length; i += 20) this.emit('data', text.slice(i, i + 20));
  }

  #at(c) {
    const st = this.#st;
    if (c === 'Z') {
      this.#reset();
      return '\nELM327 v1.5 (DEMO)';
    }
    if (c === 'I') return 'ELM327 v1.5 (DEMO)';
    if (c === '@1') return 'OBDII to RS232 Interpreter (DEMO)';
    if (c === 'E0' || c === 'E1') { st.echo = c === 'E1'; return 'OK'; }
    if (c === 'L0' || c === 'L1') { st.lf = c === 'L1'; return 'OK'; }
    if (c === 'S0' || c === 'S1') { st.spaces = c === 'S1'; return 'OK'; }
    if (c === 'H0' || c === 'H1') { st.headers = c === 'H1'; return 'OK'; }
    if (c === 'CAF0' || c === 'CAF1') { st.caf = c === 'CAF1'; return 'OK'; }
    if (/^CF[0-9A-F]{3}$/.test(c)) { st.cf = parseInt(c.slice(2), 16); return 'OK'; }
    if (/^CM[0-9A-F]{3}$/.test(c)) { st.cm = parseInt(c.slice(2), 16); return 'OK'; }
    if (c === 'AR') { st.cf = 0; st.cm = 0; return 'OK'; }
    if (c.startsWith('SP') || c.startsWith('AT') || c.startsWith('ST') || c === 'D') return 'OK';
    if (c === 'RV') return `${this.#car.volt.toFixed(1)}V`;
    if (c === 'DP') return 'AUTO, ISO 15765-4 (CAN 11/500)';
    if (c === 'DPN') return 'A6';
    if (c === 'IB10') return 'OK';
    if (c === 'IB15') return '?';
    return '?';
  }

  #obd(cmd) {
    let extraDelay = 0;
    let search = '';
    if (!this.#searched) {
      this.#searched = true;
      search = 'SEARCHING...\n';
      extraDelay = 1200;
    }
    if (!cmd.startsWith('01') || cmd.length < 4) return { body: search + 'NO DATA', extraDelay };
    if (!this.#car.engineOn) return { body: search + 'NO DATA', extraDelay: extraDelay + 80 };
    let hex = cmd.slice(2);
    // Hậu tố số phản hồi (1 ký tự hex cuối khi độ dài lẻ).
    if (hex.length % 2 === 1) hex = hex.slice(0, -1);
    const pids = [];
    for (let i = 0; i < hex.length; i += 2) pids.push(parseInt(hex.slice(i, i + 2), 16));
    if (pids.length > 6) return { body: '?', extraDelay: 0 };

    const data = [0x41];
    for (const pid of pids) {
      const b = this.#car.bytesFor(pid);
      if (b) data.push(pid, ...b);
    }
    extraDelay += (pids.length - 1) * 6;
    if (data.length === 1) return { body: search + 'NO DATA', extraDelay };

    const toHex = (arr) => arr.map(hex2).join(' ');
    if (data.length <= 7) return { body: search + toHex(data), extraDelay };

    // Phản hồi nhiều frame ISO-TP như ELM327 in ra khi ATH0: dòng độ dài + "0: ..", "1: ..".
    const lines = [data.length.toString(16).toUpperCase().padStart(3, '0')];
    lines.push('0: ' + toHex(data.slice(0, 6)));
    let idx = 1;
    for (let i = 6; i < data.length; i += 7, idx++) {
      const part = data.slice(i, i + 7);
      while (part.length < 7) part.push(0x00); // byte đệm, parser phải cắt theo độ dài
      lines.push(`${(idx % 16).toString(16).toUpperCase()}: ` + toHex(part));
    }
    return { body: search + lines.join('\n'), extraDelay };
  }
}
