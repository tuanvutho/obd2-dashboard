// Phiên OBD: khởi tạo ELM327, dò PID hỗ trợ, vòng đọc (poller), thống kê, tự kết nối lại.
// Không đụng tới DOM → có thể port sang native, UI chỉ lắng nghe sự kiện và đọc `values`.
import { Emitter, sleep } from '../core/events.js';
import { Elm327, parseMode01 } from './elm327.js';
import { PIDS, hex2, decodeSupported } from './pids.js';
import { BusStats } from './bus-monitor.js';

export const STATE_TEXT = {
  idle: 'Chưa kết nối',
  connecting: 'Đang kết nối…',
  init: 'Khởi tạo ELM327…',
  searching: 'Đang dò giao thức…',
  nocar: 'Adapter OK, chưa thấy ECU',
  ready: 'Đã kết nối',
  reconnecting: 'Mất kết nối – đang thử lại…',
  error: 'Lỗi',
};

const MAX_PIDS_PER_REQ = 6;
const CAPS_VERSION = 3; // FR-025a: bản lưu khả năng adapter; bản khác số này bị bỏ qua (v2 có thể dò nhầm do HUD chen)
const RETRY_CAPS_MS = 30000; // FR-029: hạ cấp tạm → thử lại mức đã lưu sau 30 s, mỗi lần hỏng gấp đôi
const RETRY_CAPS_MAX_MS = 480000;
const POLL_TIMEOUT = 1200; // FR-065: phản hồi bình thường < 300 ms

function freshInfo() {
  return {
    elmVersion: '',
    protocol: '',
    protocolNum: '',
    isCan: false,
    supported: null, // Set<number> | null (chưa biết)
    multiPid: false,
    maxPids: 1,
    respCount: false,
  };
}

function freshStats() {
  return {
    cycles: 0,
    cmds: 0,
    pidReads: 0,
    errors: 0,
    timeouts: 0,
    noData: 0,
    foreign: 0, // phản hồi chứa PID app không hỏi (FR-067)
    disconnects: 0,
    reconnects: 0,
    hz: 0,
    pidHz: 0,
    cmdHz: 0,
    avgLatency: 0,
    lastLatency: 0,
    latency: new Map(), // cmd → { last, avg, min, max, n }
    connectedAt: 0,
  };
}

export class ObdSession extends Emitter {
  transport = null;
  elm = null;
  state = 'idle';
  stateDetail = '';
  values = new Map(); // key → { v, t }
  unsupported = new Set(); // key các thông số xe không hỗ trợ
  active = new Set(); // key các thông số đang hiển thị
  background = new Set(); // key luôn đọc dù không hiển thị (trip computer, FR-106)
  info = freshInfo();
  stats = freshStats();
  log = [];
  logSeq = 0;
  logPaused = false;

  #loopToken = 0;
  #reconnToken = 0;
  #userStop = true;
  #paused = 0;
  #cycleBusy = false;
  #offs = [];
  #lastRead = new Map();
  #noDataCount = new Map();
  #multiFail = 0;
  #suffixTimeouts = 0;
  #timeoutCount = new Map();
  #consecFail = 0;
  #caps = { maxPids: MAX_PIDS_PER_REQ, respCount: true, probed: false };
  #capsKey = '';
  #capsRetryAt = 0; // 0 = không có hạ cấp tạm
  #capsRetryMs = RETRY_CAPS_MS;
  #prevPids = ''; // PID của lệnh đọc liền trước, để nhận ra lệch nhịp (FR-067)
  #rateTimer = null;
  #once = new Set();
  #rateSnap = { cycles: 0, pidReads: 0, cmds: 0, t: 0 };

  constructor(settings) {
    super();
    this.settings = settings; // tham chiếu tới config.settings (thay đổi trực tiếp)
  }

  get running() {
    return !this.#userStop;
  }

  setActive(keys) {
    this.active = new Set(keys);
  }

  /** FR-106: thông số đọc nền (ngoại lệ có chủ đích của FR-022). */
  setBackground(keys) {
    this.background = new Set(keys);
  }

  /** Đọc một thông số đúng một lần ở vòng kế tiếp (vd 0131 mỗi 60 s). */
  requestOnce(key) {
    if (PIDS[key] && PIDS[key].kind !== 'calc') this.#once.add(key);
  }

  addLog(dir, text, ms) {
    if (this.logPaused && dir !== 'err' && dir !== 'info') return;
    this.log.push({ t: Date.now(), dir, text, ms });
    if (this.log.length > 1500) this.log.splice(0, this.log.length - 1000);
    this.logSeq++;
  }

  clearLog() {
    this.log = [];
    this.logSeq++;
  }

  #setState(state, detail = '') {
    this.state = state;
    this.stateDetail = detail;
    this.addLog('info', `● ${STATE_TEXT[state] || state}${detail ? ' – ' + detail : ''}`);
    this.emit('state', state, detail);
  }

  // ---------------------------------------------------------------- kết nối

  async start(transport) {
    await this.stop();
    this.#userStop = false;
    this.transport = transport;
    this.info = freshInfo();
    this.stats = freshStats();
    this.values.clear();
    this.unsupported.clear();
    this.elm = new Elm327(transport);
    this.elm.on('tx', (cmd) => {
      this.stats.cmds++;
      this.addLog('tx', cmd);
    });
    this.elm.on('rx', (res) => this.#onRx(res));
    this.#offs.push(transport.on('disconnect', (e) => this.#onDisconnect(e)));
    this.#startRateTimer();

    this.#setState('connecting', transport.name);
    try {
      await transport.connect();
    } catch (e) {
      const msg = e?.message || String(e);
      this.#setState('error', `Không kết nối được: ${msg}`);
      await this.stop(true);
      throw e;
    }
    this.stats.connectedAt = Date.now();
    this.emit('connected', transport);
    this.#initAndRun();
  }

  async stop(keepState = false) {
    this.#userStop = true;
    this.#loopToken++;
    this.#reconnToken++;
    clearInterval(this.#rateTimer);
    const t = this.transport;
    this.transport = null;
    this.#offs.forEach((off) => off());
    this.#offs = [];
    this.elm?.dispose();
    this.elm = null;
    if (t) {
      try {
        await t.disconnect();
      } catch (e) {
        console.warn(e);
      }
    }
    this.values.clear();
    if (!keepState && this.state !== 'idle') this.#setState('idle');
  }

  #onDisconnect({ expected }) {
    this.#loopToken++;
    this.elm?.abort();
    if (expected || this.#userStop) return;
    this.stats.disconnects++;
    this.addLog('err', `Mất kết nối (lần ${this.stats.disconnects})`);
    if (!this.settings.autoReconnect) {
      this.#setState('error', 'Mất kết nối');
      return;
    }
    this.#reconnectLoop();
  }

  async #reconnectLoop() {
    const token = ++this.#reconnToken;
    for (let attempt = 1; !this.#userStop && token === this.#reconnToken; attempt++) {
      this.#setState('reconnecting', `lần thử ${attempt}`);
      try {
        await this.transport.reconnect();
        if (token !== this.#reconnToken || this.#userStop) return;
        this.stats.reconnects++;
        this.emit('connected', this.transport);
        this.#initAndRun();
        return;
      } catch (e) {
        this.addLog('err', `Kết nối lại thất bại: ${e?.message || e}`);
      }
      await sleep(Math.min(10000, 1000 * 2 ** Math.min(attempt - 1, 4)));
    }
  }

  // ---------------------------------------------------------------- khởi tạo

  async #initAndRun() {
    const token = ++this.#loopToken;
    this.#lastRead.clear();
    this.#noDataCount.clear();
    this.#multiFail = 0;
    this.#suffixTimeouts = 0;
    this.#timeoutCount.clear();
    this.#consecFail = 0;
    try {
      const ok = await this.#initAdapter(token);
      if (!ok || token !== this.#loopToken) return;
      await this.#pollLoop(token);
    } catch (e) {
      if (token === this.#loopToken) {
        console.error(e);
        this.#setState('error', e?.message || String(e));
      }
    }
  }

  async #initAdapter(token) {
    const elm = this.elm;
    const stale = () => token !== this.#loopToken;
    this.#setState('init');

    let r = await elm.send('ATZ', { timeout: 4000 });
    if (stale()) return false;
    if (!r.ok) {
      await sleep(500);
      r = await elm.send('ATZ', { timeout: 4000 });
      if (stale()) return false;
    }
    this.info.elmVersion = r.lines.find((l) => /ELM|STN|OBD|v\d/i.test(l)) || r.lines.join(' ');
    this.#loadCaps();
    this.#capsRetryAt = 0;
    this.#capsRetryMs = RETRY_CAPS_MS;
    this.#prevPids = '';
    await sleep(300); // một số clone cần nghỉ sau reset

    let allFailed = !r.ok;
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATSP0']) {
      const x = await elm.send(c);
      if (stale()) return false;
      if (x.ok) allFailed = false;
      else this.addLog('err', `${c} không thành công: ${x.error}`);
    }
    if (allFailed) {
      this.#setState('error', 'Adapter không phản hồi lệnh AT (kiểm tra characteristic / chế độ ghi trong Cài đặt)');
      return false;
    }
    return this.#connectEcu(token);
  }

  async #connectEcu(token) {
    const elm = this.elm;
    const stale = () => token !== this.#loopToken;
    for (;;) {
      this.#setState('searching', 'gửi 0100, có thể mất vài giây (SEARCHING...)');
      const r = await elm.send('0100', { timeout: 15000 });
      if (stale()) return false;
      const bytes = r.ok ? parseMode01(r.lines).get(0x00) : null;
      if (bytes) {
        this.info.supported = decodeSupported(0x00, bytes);
        break;
      }
      this.#setState('nocar', `${r.error || 'phản hồi lạ'} – bật chìa khoá ON/nổ máy; thử lại sau 5 s`);
      // Vẫn đọc điện áp ắc quy khi chờ.
      const v = await elm.send('ATRV');
      if (v.ok) this.#setValue('vbat', PIDS.vbat.parse(v.lines.join(' ')));
      await sleep(5000);
      if (stale()) return false;
    }

    const dpn = await elm.send('ATDPN');
    const dp = await elm.send('ATDP');
    if (stale()) return false;
    this.info.protocolNum = dpn.ok ? dpn.lines[0] : '?';
    this.info.protocol = dp.ok ? dp.lines.join(' ') : '?';
    const pn = this.info.protocolNum.replace(/^A/i, '').toUpperCase();
    this.info.isCan = /^[6-9A-C]$/.test(pn);

    await this.#readSupportedExtra(token);
    if (stale()) return false;
    this.#refreshUnsupported();

    // FR-025a: không reset điều đã học; chỉ thử gộp nếu chưa biết gì về adapter này.
    this.#applyCaps();
    if (this.info.multiPid && !this.#caps.probed) await this.#probeMulti(token);
    if (stale()) return false;

    this.#setState('ready', this.info.elmVersion);
    return true;
  }

  async #readSupportedExtra(token) {
    const sup = this.info.supported;
    for (const base of [0x20, 0x40]) {
      if (!sup.has(base)) break;
      const r = await this.elm.send('01' + hex2(base), { timeout: 3000 });
      if (token !== this.#loopToken) return;
      const bytes = r.ok ? parseMode01(r.lines).get(base) : null;
      if (!bytes) break;
      decodeSupported(base, bytes, sup);
    }
  }

  #refreshUnsupported() {
    this.unsupported.clear();
    const sup = this.info.supported;
    if (!sup) return;
    for (const d of Object.values(PIDS)) {
      if (d.kind === 'obd' && !sup.has(d.pid)) this.unsupported.add(d.key);
    }
    this.emit('support');
  }

  // ---------------------------------------------------------------- khả năng adapter (FR-025, FR-025a)

  #loadCaps() {
    this.#capsKey = `${this.transport?.name || '?'}|${this.info.elmVersion || '?'}`;
    let saved = this.settings.adapterCaps?.[this.#capsKey];
    if (saved && saved.v !== CAPS_VERSION) {
      // FR-025a: bản cũ có thể chứa hạ cấp do lỗi tạm (lưu nhầm) → bỏ, dò lại một lần.
      this.addLog('info', `Thông số đã học cho "${this.#capsKey}" là bản cũ (có thể lưu nhầm hạ cấp tạm) → dò lại`);
      saved = null;
    }
    this.#caps = saved
      ? { maxPids: Math.max(1, Math.min(MAX_PIDS_PER_REQ, +saved.maxPids || 1)), respCount: saved.respCount !== false, probed: true }
      : { maxPids: MAX_PIDS_PER_REQ, respCount: true, probed: false };
    if (saved) this.addLog('info', `Dùng thông số đã học cho "${this.#capsKey}": tối đa ${this.#caps.maxPids} PID/lệnh, hậu tố ${this.#caps.respCount ? 'bật' : 'tắt'}`);
  }

  #applyCaps() {
    const c = this.#caps;
    this.info.maxPids = c.maxPids;
    this.info.multiPid = !!this.settings.multiPid && this.info.isCan && c.maxPids >= 2;
    this.info.respCount = !!this.settings.respCount && c.respCount;
  }

  /**
   * Ghi nhận khả năng adapter. persist = true chỉ cho điều chắc chắn (kết quả dò lúc kết nối,
   * adapter trả '?'); hạ cấp do timeout / NO DATA chỉ trong phiên (FR-025a, FR-029).
   */
  #learn(patch, reason, persist = true) {
    Object.assign(this.#caps, patch);
    this.#applyCaps();
    if (reason) this.addLog('info', `${reason} (${persist ? 'đã lưu' : 'chỉ phiên này'})`);
    if (!persist) {
      this.#capsRetryAt = performance.now() + this.#capsRetryMs;
      this.#capsRetryMs = Math.min(RETRY_CAPS_MAX_MS, this.#capsRetryMs * 2);
      return;
    }
    const prev = this.settings.adapterCaps?.[this.#capsKey];
    const save = { maxPids: this.#caps.maxPids, respCount: this.#caps.respCount, v: CAPS_VERSION };
    // Giữ mức đã lưu nếu phiên này chỉ hạ tạm phần kia.
    if (prev?.v === CAPS_VERSION) {
      if (!('maxPids' in patch)) save.maxPids = prev.maxPids;
      if (!('respCount' in patch)) save.respCount = prev.respCount;
    }
    this.settings.adapterCaps = { ...(this.settings.adapterCaps || {}), [this.#capsKey]: save };
    this.emit('caps', this.#capsKey, this.#caps);
  }

  // FR-029: hết hạn hạ cấp tạm → trở lại mức đã lưu.
  #retryCaps() {
    if (!this.#capsRetryAt || performance.now() < this.#capsRetryAt) return;
    this.#capsRetryAt = 0;
    const saved = this.settings.adapterCaps?.[this.#capsKey];
    if (saved?.v !== CAPS_VERSION) return;
    this.#caps.maxPids = saved.maxPids;
    this.#caps.respCount = saved.respCount;
    this.#multiFail = 0;
    this.#suffixTimeouts = 0;
    this.#applyCaps();
    this.addLog('info', `Thử khôi phục mức đã lưu: tối đa ${saved.maxPids} PID/lệnh, hậu tố ${saved.respCount ? 'bật' : 'tắt'}`);
  }

  /** Gọi lại khi người dùng đổi cài đặt gộp PID / hậu tố. */
  refreshCaps() {
    this.#applyCaps();
  }

  /** Quên điều đã học về adapter hiện tại; lần dò ECU sau sẽ thử gộp lại từ đầu. */
  forgetCaps() {
    if (this.settings.adapterCaps) delete this.settings.adapterCaps[this.#capsKey];
    this.#caps = { maxPids: MAX_PIDS_PER_REQ, respCount: true, probed: false };
    this.#capsRetryAt = 0;
    this.#applyCaps();
    this.emit('caps', this.#capsKey, null);
  }

  // Thử gộp 6 → 4 → 3 → 2 PID, lấy mức lớn nhất adapter trả đủ dữ liệu.
  async #probeMulti(token) {
    const cand = Object.values(PIDS).filter((d) => d.kind === 'obd' && this.info.supported.has(d.pid));
    let best = 1;
    for (const n of [6, 4, 3, 2].filter((x) => x <= cand.length)) {
      const g = cand.slice(0, n);
      const cmd = '01' + g.map((d) => hex2(d.pid)).join('');
      let r;
      let full = false;
      // Thiếu dữ liệu / NO DATA có thể do HUD chen vào → thử lại tới 3 lần; TIMEOUT và '?' thì kết luận luôn.
      for (let i = 0; i < 3 && !full; i++) {
        r = await this.elm.send(cmd, { timeout: 1000 });
        if (token !== this.#loopToken) return;
        const got = r.ok ? parseMode01(r.lines) : new Map();
        full = g.every((d) => got.has(d.pid));
        if (r.error === 'TIMEOUT' || r.error === '?') break;
      }
      if (full) {
        best = n;
        break;
      }
      this.addLog('info', `Thử gộp ${n} PID (${cmd}): ${r.error || 'thiếu dữ liệu'}`);
      if (r.error === '?') break; // adapter không hiểu gộp PID
    }
    this.#caps.probed = true;
    this.#learn(
      { maxPids: best },
      best >= 2 ? `Gộp PID: tối đa ${best} PID/lệnh` : 'Gộp PID: không hoạt động → đọc từng PID',
    );
  }

  // Lệnh gộp lỗi: '?' → tắt ngay; lỗi khác 2 lần → giảm số PID/lệnh xuống N−1.
  #multiFailed(g, reason) {
    if (reason !== '?' && ++this.#multiFail < 2) return;
    this.#multiFail = 0;
    const n = reason === '?' ? 1 : Math.min(this.#caps.maxPids, g.length - 1);
    this.#learn(
      { maxPids: n },
      n >= 2 ? `Lệnh gộp ${g.length} PID lỗi (${reason}) → giảm còn ${n} PID/lệnh` : `Gộp PID lỗi (${reason}) → đọc từng PID`,
      reason === '?',
    );
  }

  // ---------------------------------------------------------------- vòng đọc

  #isReadable(d) {
    if (d.kind === 'calc') return false;
    if (this.unsupported.has(d.key)) return false;
    return true;
  }

  async #pollLoop(token) {
    while (token === this.#loopToken) {
      if (this.#paused) {
        await sleep(50);
        continue;
      }
      if (this.#consecFail >= 10) {
        this.addLog('err', 'Lỗi liên tiếp – dò lại kết nối ECU');
        this.#consecFail = 0;
        const ok = await this.#connectEcu(token);
        if (!ok) return;
        continue;
      }

      this.#retryCaps();
      const now = performance.now();
      const keys = new Set([...this.active, ...this.background]);
      const defs = [...keys].map((k) => PIDS[k]).filter((d) => d && this.#isReadable(d));
      const fast = defs.filter((d) => d.fast);
      const slowMs = Math.max(100, +this.settings.slowIntervalMs || 1000);
      const age = (d) => now - (this.#lastRead.get(d.key) ?? -1e9);
      // Plan 002: PID nền (nguồn nhiên liệu) đọc tối thiểu 2 Hz để tích phân đủ mịn.
      const due = (d) => age(d) >= (this.background.has(d.key) ? Math.min(slowMs, 500) : slowMs);
      let slow = defs.filter((d) => !d.fast && due(d)).sort((a, b) => age(b) - age(a));
      const per = this.info.multiPid ? this.info.maxPids : 1;
      slow = slow.slice(0, this.info.multiPid ? per * 2 : fast.length ? 2 : 4);
      const once = [...this.#once].map((k) => PIDS[k]).filter((d) => d && this.#isReadable(d) && !keys.has(d.key));
      this.#once.clear();
      const batch = [...fast, ...slow, ...once];
      if (!batch.length) {
        await sleep(defs.length ? 30 : 200);
        continue;
      }

      this.#cycleBusy = true;
      const obd = batch.filter((d) => d.kind === 'obd');
      const groups = [];
      for (let i = 0; i < obd.length; i += per) groups.push(obd.slice(i, i + per));
      for (const g of groups) {
        if (token !== this.#loopToken) break;
        await this.#readGroup(g);
      }
      for (const d of batch.filter((x) => x.kind === 'at')) {
        if (token !== this.#loopToken) break;
        await this.#readAt(d);
      }
      for (const d of batch) this.#lastRead.set(d.key, now);
      this.#cycleBusy = false;
      this.stats.cycles++;
      // Nhường event loop cho UI.
      await sleep(0);
    }
  }

  async #readGroup(g) {
    const frameBytes = 1 + g.reduce((s, d) => s + 1 + d.bytes, 0);
    const useCount = this.info.respCount && frameBytes <= 7; // chỉ khi chắc chắn vừa 1 frame CAN
    const cmd = '01' + g.map((d) => hex2(d.pid)).join('') + (useCount ? '1' : '');
    const prevPids = this.#prevPids;
    this.#prevPids = g.map((d) => d.pid).join();
    const r = await this.elm.send(cmd, { timeout: POLL_TIMEOUT });
    if (!this.elm) return;

    if (!r.ok) {
      if (r.error === '?' && useCount) {
        this.#learn({ respCount: false }, 'Adapter không hiểu hậu tố số phản hồi → tắt');
        return this.#readGroup(g);
      }
      // FR-029: lệnh gộp NO DATA mà mọi PID đã được bitmask xác nhận → lỗi tạm (vd HUD cùng hỏi), không hạ cấp.
      if (g.length > 1 && r.error === 'NO DATA' && g.every((d) => this.info.supported?.has(d.pid))) {
        this.stats.noData++;
        this.#consecFail++;
        return;
      }
      if (g.length > 1 && (r.error === '?' || r.error === 'NO DATA')) {
        this.#multiFailed(g, r.error);
        for (const d of g) await this.#readGroup([d]);
        return;
      }
      if (r.error === 'NO DATA') {
        this.stats.noData++;
        const n = (this.#noDataCount.get(g[0].key) || 0) + 1;
        this.#noDataCount.set(g[0].key, n);
        // FR-024: bitmask đã xác nhận hỗ trợ → NO DATA chỉ là lỗi tạm, không loại bỏ.
        if (n >= 3 && !this.info.supported?.has(g[0].pid)) {
          this.unsupported.add(g[0].key);
          this.addLog('info', `${g[0].short}: NO DATA 3 lần → coi như không hỗ trợ`);
          this.emit('support');
        }
      } else if (r.error === 'TIMEOUT') {
        this.stats.timeouts++;
        this.#onTimeout(g, useCount);
      } else {
        this.stats.errors++;
      }
      this.#consecFail++;
      return;
    }

    const m = parseMode01(r.lines);
    let got = 0;
    for (const d of g) {
      const b = m.get(d.pid);
      if (!b) continue;
      this.#setValue(d.key, d.f(...b));
      this.#noDataCount.delete(d.key);
      got++;
    }
    // FR-067: có PID app không hỏi = câu trả lời cho thiết bị khác (HUD) hoặc lệch nhịp → không phải adapter kém.
    const foreign = [...m.keys()].some((pid) => !g.some((d) => d.pid === pid));
    if (foreign) await this.#onForeign([...m.keys()].join() === prevPids);
    if (got) {
      this.#consecFail = 0;
      if (useCount) this.#suffixTimeouts = 0;
      for (const d of g) this.#timeoutCount.delete(d.key);
      if (g.length > 1) this.#multiFail = 0;
    } else {
      this.#consecFail++;
      if (g.length > 1 && !foreign) this.#multiFailed(g, 'không tách được phản hồi');
    }
  }

  // Thường là HUD cùng hỏi: vòng sau đọc lại ngay. Chỉ khi phản hồi đúng bằng câu trả lời của
  // lệnh liền trước mới nghi lệch nhịp → chờ phản hồi thừa.
  async #onForeign(looksShifted) {
    this.stats.foreign++;
    if (!looksShifted) return;
    const extra = await this.elm?.resync();
    if (extra) this.addLog('info', 'Phản hồi bị lệch một nhịp so với lệnh → đã khớp lại');
  }

  // FR-029: clone "khai" hỗ trợ nhưng treo → hạ cấp dần: hậu tố → gộp PID → bỏ thông số.
  #onTimeout(g, useCount) {
    if (useCount) {
      if (++this.#suffixTimeouts >= 2) this.#learn({ respCount: false }, 'Lệnh có hậu tố số phản hồi bị timeout 2 lần → tắt hậu tố', false);
      return;
    }
    if (g.length > 1) {
      this.#multiFailed(g, 'TIMEOUT');
      return;
    }
    this.#countSingleTimeout(g[0]);
  }

  #countSingleTimeout(d) {
    const n = (this.#timeoutCount.get(d.key) || 0) + 1;
    this.#timeoutCount.set(d.key, n);
    if (n >= 3) {
      this.unsupported.add(d.key);
      this.addLog('info', `${d.short}: timeout 3 lần liên tiếp → tạm coi như không hỗ trợ (Đọc lại PID hỗ trợ để thử lại)`);
      this.emit('support');
    }
  }

  async #readAt(d) {
    const r = await this.elm.send(d.cmd, { timeout: POLL_TIMEOUT });
    if (!r.ok) {
      if (r.error === '?') {
        this.unsupported.add(d.key);
        this.emit('support');
      }
      if (r.error === 'TIMEOUT') {
        this.stats.timeouts++;
        this.#countSingleTimeout(d);
      } else this.stats.errors++;
      this.#consecFail++;
      return;
    }
    this.#timeoutCount.delete(d.key);
    const v = d.parse(r.lines.join(' '));
    if (v != null) this.#setValue(d.key, v);
  }

  #setValue(key, v) {
    if (v == null || !isFinite(v)) return;
    this.values.set(key, { v, t: performance.now() });
    this.stats.pidReads++;
    this.emit('sample', key, v, Date.now()); // spec 002: trip computer
  }

  // ---------------------------------------------------------------- thống kê

  #onRx(res) {
    const st = this.stats;
    let l = st.latency.get(res.cmd);
    if (!l) st.latency.set(res.cmd, (l = { last: 0, avg: 0, min: Infinity, max: 0, n: 0, err: 0, to: 0 }));
    if (res.error === 'TIMEOUT') {
      l.to++; // ghi lại để biết lệnh nào bị treo (FR-061)
    } else if (res.ms > 0) {
      st.lastLatency = res.ms;
      st.avgLatency = st.avgLatency ? st.avgLatency * 0.9 + res.ms * 0.1 : res.ms;
      l.last = res.ms;
      l.avg = l.n ? l.avg * 0.85 + res.ms * 0.15 : res.ms;
      l.min = Math.min(l.min, res.ms);
      l.max = Math.max(l.max, res.ms);
      l.n++;
      if (!res.ok) l.err++;
    }
    const text = res.ok ? res.lines.join(' | ') || '(trống)' : res.error + (res.error === 'WRITE FAIL' ? `: ${res.raw}` : '');
    this.addLog(res.ok ? 'rx' : 'err', text, res.ms);
  }

  #startRateTimer() {
    clearInterval(this.#rateTimer);
    this.#rateSnap = { cycles: 0, pidReads: 0, cmds: 0, t: performance.now() };
    this.#rateTimer = setInterval(() => {
      const now = performance.now();
      const dt = (now - this.#rateSnap.t) / 1000;
      const s = this.stats;
      s.hz = (s.cycles - this.#rateSnap.cycles) / dt;
      s.pidHz = (s.pidReads - this.#rateSnap.pidReads) / dt;
      s.cmdHz = (s.cmds - this.#rateSnap.cmds) / dt;
      this.#rateSnap = { cycles: s.cycles, pidReads: s.pidReads, cmds: s.cmds, t: now };
      this.emit('stats', s);
    }, 1000);
  }

  // ---------------------------------------------------------------- công cụ chẩn đoán

  // Tạm dừng vòng đọc trong lúc chạy fn (để log nhận diện adapter không lẫn lệnh poll).
  async exclusive(fn) {
    if (!this.elm) throw new Error('Chưa kết nối adapter');
    this.#paused++;
    try {
      for (let i = 0; i < 100 && this.#cycleBusy; i++) await sleep(20);
      return await fn(this.elm);
    } finally {
      this.#paused--;
    }
  }

  sendRaw(cmd) {
    if (!this.elm) return Promise.reject(new Error('Chưa kết nối adapter'));
    return this.exclusive((elm) => elm.send(cmd, { timeout: 8000 }));
  }

  /**
   * FR-066: nghe bus thụ động. mode 'diag' = chỉ ID 7xx, 'all' = mọi gói tin.
   * onProgress(stats, elapsedS) được gọi tối đa ~4 lần/giây để UI cập nhật.
   * Trả về { stats: BusStats, durationS, stoppedBy, error, setupErrors, config, attempts, noMonitor, searching }.
   */
  async listenBus({ mode = 'diag', durationMs = 20000, onProgress } = {}) {
    return this.exclusive(async (elm) => {
      // Thang lùi cấu hình (FR-066): clone có thể trả NO DATA ngay với một số lệnh cài đặt.
      // Không dùng ATCF/ATCM – lọc ID bằng phần mềm.
      const LADDER = [
        { cmds: ['ATH1', 'ATS1', 'ATCAF0'], headers: true },
        { cmds: ['ATH1', 'ATS1', 'ATCAF1'], headers: true },
        { cmds: ['ATH1', 'ATS0', 'ATCAF1'], headers: true },
        { cmds: ['ATH0', 'ATS0', 'ATCAF1'], headers: false },
      ];
      const accept = mode === 'all' ? () => true : (id) => id >= 0x700 && id <= 0x7ff;
      const restore = ['ATAR', 'ATCAF1', 'ATS0', 'ATH0'];
      const why = { time: 'hết giờ', adapter: 'adapter tự dừng', abort: 'mất kết nối', error: 'lỗi ghi' };
      const attempts = [];
      const setupErrors = [];
      this.addLog('info', `● Nghe bus (${mode === 'all' ? 'tất cả' : 'chẩn đoán 7xx'}) ${Math.round(durationMs / 1000)} s – app không gửi câu hỏi nào`);
      const tStart = performance.now();
      let res = null;
      let stats = null;
      let config = null;
      try {
        for (const step of LADDER) {
          const left = durationMs - (performance.now() - tStart);
          if (left < 1000 && res) break;
          config = step.cmds.join(' ');
          stats = new BusStats(accept, step.headers);
          for (const c of ['ATAR', ...step.cmds]) {
            const r = await elm.send(c, { timeout: 2000 });
            if (!r.ok) setupErrors.push(`${c}: ${r.error}`);
          }
          const t0 = performance.now();
          let lastEmit = 0;
          const st = stats;
          res = await elm.monitor('ATMA', {
            durationMs: Math.max(1000, left),
            onLine: (line) => {
              st.add(line);
              const now = performance.now();
              if (onProgress && now - lastEmit > 250) {
                lastEmit = now;
                onProgress(st, (now - t0) / 1000);
              }
            },
          });
          // Nghe thật thì adapter không tự dừng; tự dừng sớm (dù có gói, vd trả lời 0100 sau SEARCHING...) = không nghe được.
          const early = res.stoppedBy === 'adapter' && res.ms < 1500;
          attempts.push({ config, ms: res.ms, stoppedBy: res.stoppedBy, frames: stats.frames, other: [...stats.other.keys()], early });
          this.addLog(early ? 'err' : 'info', `● Nghe bus [${config}]: ${stats.frames} gói / ${(res.ms / 1000).toFixed(1)} s, dừng do ${why[res.stoppedBy] || res.stoppedBy}${stats.other.size ? ` (${[...stats.other.keys()].join(', ')})` : ''}`);
          if (!early || res.stoppedBy === 'abort') break;
        }
      } finally {
        // Luôn trả adapter về cài đặt thường để vòng đọc chạy tiếp đúng.
        if (this.elm === elm) for (const c of restore) await elm.send(c, { timeout: 2000 });
      }
      const durationS = res.ms / 1000;
      // Adapter nghe thật không bao giờ tự dừng sớm. Đã có lần dừng sớm mà cuối cùng vẫn 0 gói
      // (thử xe 2026-12-09: clone ATH1 → SEARCHING rồi dừng; ATH0 → đứng im) = adapter không nghe được.
      const noMonitor = attempts.length > 0 && (attempts.every((a) => a.early) || (attempts.some((a) => a.early) && stats.frames === 0));
      const searching = attempts.some((a) => a.other.some((o) => /SEARCHING/.test(o)));
      this.addLog(res.ok ? 'info' : 'err', `● Nghe bus xong: ${stats.frames} gói, ${stats.groups.size} nhóm, cấu hình ${config}${res.error ? ` (${res.error})` : ''}`);
      return { stats, durationS, stoppedBy: res.stoppedBy, error: res.error, setupErrors, config, attempts, noMonitor, searching };
    });
  }

  async rescanSupported() {
    return this.exclusive(async (elm) => {
      const r = await elm.send('0100', { timeout: 8000 });
      const b = r.ok ? parseMode01(r.lines).get(0x00) : null;
      if (!b) throw new Error(r.error || 'phản hồi lạ');
      this.info.supported = decodeSupported(0x00, b);
      await this.#readSupportedExtra(this.#loopToken);
      this.#noDataCount.clear();
      this.#refreshUnsupported();
      return this.info.supported;
    });
  }

  async identify() {
    return this.exclusive(async (elm) => {
      const tests = [
        ['ATI', 'Phiên bản ELM'],
        ['AT@1', 'Mô tả thiết bị'],
        ['STI', 'Firmware STN'],
        ['STDI', 'Phần cứng STN'],
        ['ATDP', 'Giao thức'],
        ['ATRV', 'Điện áp'],
        ['ATIB15', 'Thử ATIB 15'],
      ];
      const results = [];
      for (const [cmd, label] of tests) {
        const r = await elm.send(cmd, { timeout: 2500 });
        results.push({ cmd, label, ok: r.ok, text: r.ok ? r.lines.join(' / ') : r.error, ms: r.ms });
      }
      await elm.send('ATIB10'); // trả tốc độ ISO về mặc định sau khi thử
      return { results, verdict: judgeAdapter(results) };
    });
  }
}

function judgeAdapter(results) {
  const get = (c) => results.find((r) => r.cmd === c);
  const out = [];
  const ati = get('ATI');
  const sti = get('STI');
  const ib = get('ATIB15');
  if (sti?.ok && sti.text && sti.text !== '?') {
    out.push(`Có phản hồi lệnh STN (STI = "${sti.text}") → chip STN/OBDLink hoặc tương thích (vd vLinker), hỗ trợ lệnh ST mở rộng.`);
  } else {
    out.push('Không hỗ trợ lệnh STN (STI trả "?") → chip ELM327 hoặc clone.');
  }
  const ver = /v(\d+\.\d+)/i.exec(ati?.text || '');
  if (ver) {
    const v = parseFloat(ver[1]);
    if (v === 1.5 || v === 2.1) out.push(`ATI báo v${ver[1]}: đây là con số clone hay "khai" nhất, chưa chắc đúng firmware thật.`);
    else out.push(`ATI báo v${ver[1]}.`);
  }
  if (ib) {
    if (ib.ok && ib.text.trim().toUpperCase() === 'OK')
      out.push('ATIB 15 → OK: firmware nhận lệnh này (theo kinh nghiệm cộng đồng: hành vi của bản v2.2+; lưu ý vài clone trả OK cho mọi lệnh).');
    else if (ib.ok)
      out.push(`ATIB 15 → "${ib.text}": phản hồi không chuẩn (ELM thật chỉ trả "OK") → clone "gật đầu mọi lệnh", đừng tin số phiên bản ATI.`);
    else out.push(`ATIB 15 → ${ib.text}: firmware không nhận (thường gặp ở clone kiểu v1.4/v1.5).`);
  }
  out.push('Các kết luận trên chỉ mang tính tham khảo – nên so với phản hồi thô bên dưới.');
  return out;
}
