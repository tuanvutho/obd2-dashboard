// Lớp giao tiếp ELM327: hàng đợi lệnh, chờ dấu nhắc '>', phân loại lỗi, tách phản hồi OBD.
// Chỉ phụ thuộc giao diện Transport (write + sự kiện 'data'/'disconnect').
import { Emitter } from '../core/events.js';
import { PID_LENGTH } from './pids.js';

export const ELM_ERRORS = [
  'NO DATA',
  'STOPPED',
  'UNABLE TO CONNECT',
  'CAN ERROR',
  'BUS ERROR',
  'BUS BUSY',
  'BUFFER FULL',
  'DATA ERROR',
  'FB ERROR',
  'LV RESET',
  'ACT ALERT',
  'ERROR',
  '?',
];

export class Elm327 extends Emitter {
  #transport;
  #buf = '';
  #pending = null;
  #queue = Promise.resolve();
  #needDrain = false;
  #offs = [];
  #mon = null; // chế độ nghe bus (FR-066): { buf, onLine, end }

  constructor(transport) {
    super();
    this.#transport = transport;
    this.#offs.push(transport.on('data', (s) => this.#onData(s)));
    this.#offs.push(transport.on('disconnect', () => this.abort()));
  }

  dispose() {
    this.#offs.forEach((off) => off());
    this.abort();
  }

  // Huỷ lệnh đang chờ (vd khi mất kết nối).
  abort() {
    const p = this.#pending;
    this.#pending = null;
    this.#buf = '';
    if (p) {
      clearTimeout(p.timer);
      p.resolve(null);
    }
    this.#mon?.end('abort');
  }

  #onData(chunk) {
    if (this.#mon) return this.#onMonitorData(chunk);
    this.#buf += chunk;
    const i = this.#buf.indexOf('>');
    if (i < 0) {
      if (this.#buf.length > 8192) this.#buf = this.#buf.slice(-4096); // phòng rác
      return;
    }
    const raw = this.#buf.slice(0, i);
    this.#buf = this.#buf.slice(i + 1);
    const p = this.#pending;
    if (!p) {
      this.#needDrain = false; // dấu nhắc trễ của lệnh đã timeout đã tới → bỏ
      return;
    }
    this.#pending = null;
    clearTimeout(p.timer);
    p.resolve(raw);
  }

  #waitPrompt(timeout) {
    return new Promise((resolve) => {
      this.#pending = {
        resolve,
        timer: setTimeout(() => {
          this.#pending = null;
          resolve(null);
        }, timeout),
      };
    });
  }

  /**
   * Gửi một lệnh, chờ '>' rồi trả về kết quả đã phân loại:
   * { cmd, ok, error, lines, raw, ms }
   */
  send(cmd, { timeout = 2000 } = {}) {
    const run = async () => {
      if (this.#needDrain) {
        // Lệnh trước bị timeout: đợi '>' muộn (nếu có) để không lệch cặp lệnh/phản hồi.
        this.#needDrain = false;
        await this.#waitPrompt(400);
      }
      this.#buf = '';
      const wait = this.#waitPrompt(timeout);
      const t0 = performance.now();
      this.emit('tx', cmd);
      try {
        await this.#transport.write(cmd + '\r');
      } catch (e) {
        this.abort();
        const res = { cmd, ok: false, error: 'WRITE FAIL', lines: [], raw: String(e?.message || e), ms: 0 };
        this.emit('rx', res);
        return res;
      }
      const raw = await wait;
      const ms = performance.now() - t0;
      const res = interpret(cmd, raw, ms);
      if (raw === null) {
        this.#needDrain = true;
        // Giữ các dòng đã nhận trước khi hết giờ (vd ATMA gõ tay đang nghe liên tục).
        res.partial = this.#buf
          .split(/[\r\n]+/)
          .map((l) => l.trim())
          .filter((l) => l && norm(l) !== norm(cmd))
          .slice(0, 50);
      }
      this.emit('rx', res);
      return res;
    };
    return this.#enqueue(run);
  }

  /**
   * Khớp lại cặp lệnh/phản hồi khi nghi bị lệch một nhịp (FR-067): chờ '>' thừa rồi bỏ.
   * Trả true nếu đúng là có phản hồi thừa.
   */
  resync(timeout = 300) {
    return this.#enqueue(async () => {
      const raw = await this.#waitPrompt(timeout);
      this.#buf = '';
      return raw !== null;
    });
  }

  #enqueue(run) {
    const p = this.#queue.then(run, run);
    this.#queue = p.catch(() => {});
    return p;
  }

  // Trong lúc nghe: chuyển từng dòng hoàn chỉnh cho onLine; gặp '>' = adapter đã dừng nghe.
  #onMonitorData(chunk) {
    const m = this.#mon;
    m.buf += chunk;
    const k = m.buf.indexOf('>');
    const parts = (k >= 0 ? m.buf.slice(0, k) : m.buf).split(/[\r\n]+/);
    m.buf = k >= 0 ? '' : parts.pop(); // phần cuối chưa có xuống dòng → giữ lại
    if (m.buf.length > 4096) m.buf = '';
    for (const p of parts) {
      const line = p.trim();
      if (line) m.onLine(line);
    }
    if (k >= 0) m.end('adapter');
  }

  /**
   * Nghe bus thụ động (FR-066), vd cmd = 'ATMA'. Mỗi dòng nhận được gọi onLine(line).
   * Hết durationMs thì ghi một ký tự (không phải CR – CR làm ELM327 lặp lệnh trước) để dừng.
   * Trả về { cmd, frames, ms, stoppedBy: 'time' | 'adapter' | 'abort' | 'error', ok, error }.
   */
  monitor(cmd, { durationMs, onLine, stopTimeout = 1500 }) {
    const run = async () => {
      if (this.#needDrain) {
        this.#needDrain = false;
        await this.#waitPrompt(400);
      }
      this.#buf = '';
      let frames = 0;
      let end;
      const ended = new Promise((r) => (end = r));
      const cmdN = norm(cmd);
      this.#mon = {
        buf: '',
        onLine: (l) => {
          if (norm(l) === cmdN) return; // echo
          frames++;
          onLine(l);
        },
        end,
      };
      const t0 = performance.now();
      const done = (stoppedBy, error = null) => {
        this.#mon = null;
        this.#buf = '';
        return { cmd, ok: !error, error, frames, ms: performance.now() - t0, stoppedBy };
      };
      this.emit('tx', cmd);
      try {
        await this.#transport.write(cmd + '\r');
      } catch (e) {
        return done('error', 'WRITE FAIL: ' + (e?.message || e));
      }
      const race = (ms) => {
        let timer;
        return Promise.race([ended, new Promise((r) => (timer = setTimeout(() => r(null), ms)))]).finally(() => clearTimeout(timer));
      };
      const first = await race(durationMs);
      if (first) return done(first, first === 'abort' ? 'ABORT' : null);
      try {
        await this.#transport.write(' ');
      } catch {
        return done('error', 'WRITE FAIL');
      }
      const second = await race(stopTimeout);
      if (second === 'abort') return done('abort', 'ABORT');
      if (!second) {
        this.#needDrain = true; // '>' có thể tới muộn
        return done('time', 'NO PROMPT');
      }
      return done('time');
    };
    return this.#enqueue(run);
  }
}

const norm = (s) => s.replace(/\s+/g, '').toUpperCase();

export function interpret(cmd, raw, ms) {
  if (raw === null) return { cmd, ok: false, error: 'TIMEOUT', lines: [], raw: '', ms };
  const cmdN = norm(cmd);
  const lines = [];
  for (let line of raw.split(/[\r\n]+/)) {
    line = line.trim();
    if (!line) continue;
    if (norm(line) === cmdN) continue; // echo
    if (/^SEARCHING/i.test(line)) continue;
    // "BUS INIT: ...OK" (giao thức ISO/KWP) → bỏ phần mở đầu, giữ lỗi nếu có.
    const bi = /^BUS INIT:\s*\.*\s*(.*)$/i.exec(line);
    if (bi) {
      if (/ERROR/i.test(bi[1])) lines.push('BUS INIT ERROR');
      else if (bi[1] && !/^OK$/i.test(bi[1])) lines.push(bi[1]);
      continue;
    }
    lines.push(line);
  }
  const dataLines = lines.filter((l) => !isErrorLine(l));
  const errLine = lines.find(isErrorLine);
  if (!dataLines.length && errLine) {
    return { cmd, ok: false, error: errLine === 'BUS INIT ERROR' ? errLine : errorName(errLine), lines, raw, ms };
  }
  return { cmd, ok: true, error: null, lines: dataLines, raw, ms };
}

function errorName(line) {
  const u = line.toUpperCase();
  return ELM_ERRORS.find((e) => (e === '?' ? u === '?' : u.includes(e))) || line;
}

function isErrorLine(line) {
  const u = line.toUpperCase().trim();
  if (u === '?') return true;
  if (u === 'BUS INIT ERROR') return true;
  return ELM_ERRORS.some((e) => e !== '?' && u.includes(e));
}

const hexBytes = (h) => {
  const out = [];
  for (let i = 0; i + 1 < h.length; i += 2) out.push(parseInt(h.slice(i, i + 2), 16));
  return out;
};

/**
 * Gom các dòng phản hồi (ATH0) thành danh sách thông điệp dạng mảng byte.
 * Hỗ trợ cả phản hồi một dòng ("410C1AF8") và nhiều frame CAN:
 *   00E
 *   0: 41 0C 1A F8 0D 32
 *   1: 05 7B 11 26 00 00 00
 */
export function toMessages(lines) {
  const msgs = [];
  let cur = null;
  for (const line0 of lines) {
    const line = line0.replace(/\s+/g, '').toUpperCase();
    if (/^[0-9A-F]{3}$/.test(line)) {
      cur = { len: parseInt(line, 16), bytes: [] };
      msgs.push(cur);
      continue;
    }
    const mf = /^([0-9A-F]):([0-9A-F]*)$/.exec(line);
    if (mf) {
      if (!cur) {
        if (mf[1] !== '0') continue; // mất frame đầu → không biết dữ liệu thuộc PID nào
        cur = { len: Infinity, bytes: [] };
        msgs.push(cur);
      }
      cur.bytes.push(...hexBytes(mf[2]));
      continue;
    }
    // Dòng đơn chen giữa các frame (ECU trả lời thiết bị khác) → không cắt đứt thông điệp đang ghép.
    if (/^[0-9A-F]+$/.test(line) && line.length % 2 === 0) msgs.push({ len: Infinity, bytes: hexBytes(line) });
  }
  return msgs.map((m) => m.bytes.slice(0, m.len));
}

/**
 * Tách phản hồi Mode 01 (một hoặc nhiều PID) → Map<pidNumber, byte[]>.
 * Phản hồi gộp có dạng: 41 0C A B 0D A 05 A ...
 */
export function parseMode01(lines) {
  const out = new Map();
  for (const bytes of toMessages(lines)) {
    // Phải bắt đầu bằng 0x41: 0x41 nằm giữa có thể là dữ liệu (65 km/h = 0x41) → giá trị sai (FR-027).
    if (bytes[0] !== 0x41) continue;
    let i = 1;
    while (i < bytes.length) {
      const pid = bytes[i];
      const n = PID_LENGTH[pid];
      if (n == null || i + 1 + n > bytes.length) break;
      if (!out.has(pid)) out.set(pid, bytes.slice(i + 1, i + 1 + n));
      i += 1 + n;
    }
  }
  return out;
}
