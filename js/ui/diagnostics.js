// Màn hình chẩn đoán: trạng thái, tốc độ đọc, độ trễ, log thô, nhận diện adapter, gửi lệnh tay.
import { STATE_TEXT } from '../obd/obd-session.js';
import { PIDS, PID_BY_NUM, hex2 } from '../obd/pids.js';

const rawLine = (r) =>
  `${new Date(r.t).toLocaleTimeString('vi-VN')}  ${r.cmd} → ${r.text}${r.ms != null ? `  (${r.ms.toFixed(0)} ms)` : ''}`;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export class Diagnostics {
  #timer = null;
  #logSeq = -1;
  #busText = '';
  #raw = []; // FR-064: kết quả lệnh gõ tay, 20 lệnh gần nhất

  #renderRaw() {
    this.$('rawBox').hidden = !this.#raw.length;
    this.$('rawOut').innerHTML = this.#raw
      .map((r) => `<div class="${r.bad ? 'l-err' : 'l-rx'}">${esc(rawLine(r))}</div>`)
      .join('');
  }

  constructor(root, session, toast) {
    this.root = root;
    this.session = session;
    this.toast = toast;
    const $ = (id) => root.querySelector('#' + id);
    this.$ = $;

    $('btnIdentify').addEventListener('click', () => this.#identify());
    $('btnRescan').addEventListener('click', async () => {
      try {
        await session.rescanSupported();
        this.toast('Đã đọc lại danh sách PID hỗ trợ');
        this.#renderSupported();
      } catch (e) {
        this.toast('Lỗi: ' + e.message);
      }
    });
    $('btnSimDrop').addEventListener('click', () => session.transport?.simulateDrop?.());
    $('btnForgetCaps').addEventListener('click', () => {
      session.forgetCaps();
      this.toast('Đã quên – lần dò ECU sau sẽ thử gộp PID lại từ đầu');
    });
    $('rawForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const cmd = $('rawCmd').value.trim().toUpperCase();
      if (!cmd) return;
      $('rawCmd').value = '';
      const item = { t: Date.now(), cmd, text: '…đang chờ', ms: null, bad: false };
      this.#raw.push(item);
      if (this.#raw.length > 20) this.#raw.shift();
      this.#renderRaw();
      try {
        const r = await session.sendRaw(cmd);
        item.text = r.ok ? r.lines.join(' | ') || '(trống)' : r.error + (r.lines.length ? ' · ' + r.lines.join(' | ') : '');
        if (r.partial) item.text += r.partial.length ? ` · đã nhận ${r.partial.length} dòng: ${r.partial.join(' | ')}` : ' · không nhận được dòng nào';
        item.ms = r.ms;
        item.bad = !r.ok;
      } catch (err) {
        item.text = err.message;
        item.bad = true;
        this.toast(err.message);
      }
      this.#renderRaw();
    });
    $('btnRawCopy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(this.#raw.map(rawLine).join('\n'));
        this.toast('Đã sao chép kết quả lệnh');
      } catch {
        this.toast('Không sao chép được (trình duyệt chặn clipboard)');
      }
    });
    $('btnRawClear').addEventListener('click', () => {
      this.#raw = [];
      this.#renderRaw();
    });
    $('btnBusListen').addEventListener('click', () => this.#listenBus());
    $('btnBusCopy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(this.#busText);
        this.toast('Đã sao chép kết quả nghe bus');
      } catch {
        this.toast('Không sao chép được (trình duyệt chặn clipboard)');
      }
    });
    $('logPause').addEventListener('change', (e) => (session.logPaused = e.target.checked));
    $('logErrOnly').addEventListener('change', () => {
      this.#logSeq = -1;
      this.#renderLog();
    });
    $('btnLogClear').addEventListener('click', () => session.clearLog());
    $('btnLogCopy').addEventListener('click', async () => {
      const text = session.log.map((l) => `${new Date(l.t).toISOString().slice(11, 23)} ${l.dir.toUpperCase().padEnd(4)} ${l.text}${l.ms ? ` (${l.ms.toFixed(0)} ms)` : ''}`).join('\n');
      try {
        await navigator.clipboard.writeText(text);
        this.toast('Đã sao chép log');
      } catch {
        this.toast('Không sao chép được (trình duyệt chặn clipboard)');
      }
    });
  }

  open() {
    this.root.hidden = false;
    this.#logSeq = -1;
    this.refresh();
    this.#renderSupported();
    clearInterval(this.#timer);
    this.#timer = setInterval(() => this.refresh(), 500);
  }

  close() {
    this.root.hidden = true;
    clearInterval(this.#timer);
  }

  refresh() {
    const s = this.session;
    const st = s.stats;
    const inf = s.info;
    const tInfo = s.transport?.info?.() || {};
    const yesNo = (b) => (b ? 'Có' : 'Không');
    const uptime = st.connectedAt && s.transport ? Math.round((Date.now() - st.connectedAt) / 1000) + ' s' : '–';
    const cards = [
      ['Trạng thái', `${STATE_TEXT[s.state] || s.state}`, s.stateDetail],
      ['Kết nối', tInfo.name || '–', tInfo.detail || ''],
      ['Adapter', inf.elmVersion || '–'],
      ['Giao thức', inf.protocol || '–', inf.protocolNum ? `ATDPN ${inf.protocolNum} · CAN: ${yesNo(inf.isCan)}` : ''],
      ['Tần số vòng đọc', `${st.hz.toFixed(1)} Hz`, `${st.cycles} vòng`],
      ['Giá trị / giây', `${st.pidHz.toFixed(1)}`, `${st.cmdHz.toFixed(1)} lệnh/s`],
      ['Độ trễ TB', `${st.avgLatency.toFixed(0)} ms`, `gần nhất ${st.lastLatency.toFixed(0)} ms`],
      ['Gộp PID', inf.multiPid ? `Có (tối đa ${inf.maxPids})` : 'Không', `Hậu tố đếm: ${yesNo(inf.respCount)}`],
      ['Rớt kết nối', `${st.disconnects}`, `kết nối lại thành công ${st.reconnects} · thời gian ${uptime}`],
      ['Lỗi', `${st.errors + st.timeouts}`, `timeout ${st.timeouts} · NO DATA ${st.noData} · phản hồi lạ ${st.foreign}`],
    ];
    this.$('diagCards').innerHTML = cards
      .map(([k, v, sub]) => `<div class="card"><small>${esc(k)}</small><b>${esc(v)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>`)
      .join('');

    this.$('btnSimDrop').hidden = s.transport?.kind !== 'demo';
    this.$('btnSimEngine').hidden = s.transport?.kind !== 'demo'; // spec 002, FR-150

    const rows = [...st.latency.entries()].sort((a, b) => b[1].n + b[1].to - (a[1].n + a[1].to)).slice(0, 30);
    const ms = (v, n) => (n ? v.toFixed(0) : '–');
    this.$('latBody').innerHTML = rows
      .map(
        ([cmd, l]) =>
          `<tr class="${l.to ? 'bad' : ''}"><td>${esc(cmd)}</td><td>${ms(l.last, l.n)}</td><td>${ms(l.avg, l.n)}</td><td>${ms(l.min, l.n)}</td><td>${ms(l.max, l.n)}</td><td>${l.n}</td><td>${l.err}</td><td>${l.to}</td></tr>`,
      )
      .join('') || '<tr><td colspan="8">Chưa có dữ liệu</td></tr>';

    this.#renderLog();
  }

  #renderSupported() {
    const sup = this.session.info.supported;
    const out = this.$('supportedOut');
    if (!sup) {
      out.textContent = 'Chưa đọc (cần kết nối tới ECU).';
      return;
    }
    const nums = [...sup].sort((a, b) => a - b);
    out.innerHTML = nums
      .map((n) => {
        const d = PID_BY_NUM[n];
        return `<span class="${d ? 'known' : ''}" title="${d ? esc(d.name) : ''}">01${hex2(n)}${d ? ' · ' + esc(d.short) : ''}</span>`;
      })
      .join('');
    const unsupportedKnown = Object.values(PIDS).filter((d) => this.session.unsupported.has(d.key));
    if (unsupportedKnown.length) {
      out.insertAdjacentHTML('beforeend', `<p class="hint">Xe không hỗ trợ: ${unsupportedKnown.map((d) => esc(d.short)).join(', ')}</p>`);
    }
  }

  #renderLog() {
    const s = this.session;
    if (s.logSeq === this.#logSeq) return;
    this.#logSeq = s.logSeq;
    const errOnly = this.$('logErrOnly').checked;
    const view = this.$('logView');
    const atBottom = view.scrollTop + view.clientHeight >= view.scrollHeight - 20;
    const lines = (errOnly ? s.log.filter((l) => l.dir === 'err' || l.dir === 'info') : s.log).slice(-300);
    view.innerHTML = lines
      .map((l) => {
        const time = new Date(l.t).toISOString().slice(14, 23);
        const ms = l.ms ? ` <i>${l.ms.toFixed(0)} ms</i>` : '';
        const arrow = l.dir === 'tx' ? '→' : l.dir === 'rx' ? '←' : l.dir === 'err' ? '✗' : '•';
        return `<div class="l-${l.dir}"><time>${time}</time> ${arrow} ${esc(l.text)}${ms}</div>`;
      })
      .join('');
    if (atBottom) view.scrollTop = view.scrollHeight;
  }

  // FR-066: nghe bus thụ động, hiện bảng gom theo ID cập nhật trong lúc nghe.
  async #listenBus() {
    const btn = this.$('btnBusListen');
    if (btn.disabled) return;
    const mode = this.$('busMode').value;
    const dur = +this.$('busDur').value || 20;
    const out = this.$('busOut');
    const copyBtn = this.$('btnBusCopy');
    copyBtn.hidden = true;
    btn.disabled = true;
    const t0 = Date.now();
    const tick = () => (btn.textContent = `Đang nghe… ${Math.max(0, Math.ceil(dur - (Date.now() - t0) / 1000))} s`);
    tick();
    const countdown = setInterval(tick, 500);
    out.innerHTML = '<p class="hint">Đang cài bộ lọc và bắt đầu nghe…</p>';
    try {
      const r = await this.session.listenBus({
        mode,
        durationMs: dur * 1000,
        onProgress: (stats, t) => (out.innerHTML = this.#busTable(stats, t, mode)),
      });
      const tries = r.attempts.map(
        (a) => `${a.config}: ${a.frames} gói / ${(a.ms / 1000).toFixed(1)} s${a.other.length ? ` (${a.other.join(', ')})` : ''}${a.early ? ' → dừng sớm, thử cấu hình sau' : ''}`,
      );
      let html = this.#busTable(r.stats, r.durationS, mode, true);
      html = `<p class="hint">Cấu hình dùng: <b>${esc(r.config)}</b>${tries.length > 1 ? ` · đã thử: ${esc(tries.join(' · '))}` : ''}</p>` + html;
      if (r.searching) html = '<p class="warn">Adapter in "SEARCHING..." khi nhận ATMA: nó dò lại giao thức (tự gửi câu hỏi 0100 lên xe – vô hại, giống lúc kết nối) thay vì nghe. Nếu bảng có câu trả lời 0100 thì đó là do việc dò này, không phải nghe được.</p>' + html;
      if (r.noMonitor) html = '<p class="warn"><b>Adapter này không nghe bus được:</b> có cấu hình tự dừng sau chưa tới 1,5 s, các cấu hình còn lại không nhận được gói nào. Cần adapter chip thật (vd vLinker MC+) để dùng tính năng này.</p>' + html;
      if (r.setupErrors.length) html = `<p class="warn">Adapter không nhận lệnh: ${esc(r.setupErrors.join(' · '))}</p>` + html;
      if (r.error) html = `<p class="warn">Kết thúc bất thường: ${esc(r.error)} (dừng do ${esc(r.stoppedBy)})</p>` + html;
      out.innerHTML = html;
      const inf = this.session.info;
      const head = [
        `Nghe bus – ${mode === 'all' ? 'tất cả gói tin' : 'chẩn đoán 7xx'} – ${new Date().toLocaleString('vi-VN')} – adapter ${inf.elmVersion || '?'}`,
        `Cấu hình dùng: ${r.config}`,
        ...(r.noMonitor ? ['KẾT LUẬN: adapter không nghe bus được (tự dừng sớm hoặc không nhận được gói nào)'] : []),
        ...(r.searching ? ['Adapter in SEARCHING... khi nhận ATMA (dò lại giao thức, tự gửi 0100)'] : []),
        ...(tries.length > 1 ? ['Các lần thử:', ...tries.map((t) => '  ' + t)] : []),
        ...(r.setupErrors.length ? [`Lỗi cài đặt: ${r.setupErrors.join(', ')}`] : []),
      ].join('\n');
      this.#busText = r.stats.toText(r.durationS, head);
      copyBtn.hidden = false;
    } catch (e) {
      out.innerHTML = `<p class="warn">${esc(e.message)}</p>`;
    } finally {
      clearInterval(countdown);
      btn.disabled = false;
      btn.textContent = 'Nghe bus';
    }
  }

  #busTable(stats, durationS, mode, final = false) {
    const rows = stats.list(durationS);
    const MAX = 80;
    const summary = `<p class="hint">${stats.frames} gói trong ${durationS.toFixed(1)} s (${(stats.frames / Math.max(0.001, durationS)).toFixed(1)} gói/s), ${rows.length} nhóm${rows.length > MAX ? ` – hiện ${MAX} nhóm đầu, "Sao chép" lấy đủ` : ''}</p>`;
    const table =
      '<table class="lat"><thead><tr><th>ID</th><th>Nội dung</th><th>Số lần</th><th>Lần/s</th><th>Dữ liệu gần nhất</th></tr></thead><tbody>' +
      (rows
        .slice(0, MAX)
        .map((g) => `<tr><td>${esc(g.id)}</td><td>${esc(g.text || g.name)}</td><td>${g.count}</td><td>${g.rate.toFixed(1)}</td><td class="mono">${esc(g.last)}</td></tr>`)
        .join('') || '<tr><td colspan="5">Chưa nghe thấy gói nào</td></tr>') +
      '</tbody></table>';
    const other = [...stats.other].map(([k, n]) => `${esc(k)} ×${n}`).join(' · ');
    let verdict = '';
    if (final) {
      const v = [];
      const asks = rows.filter((g) => g.text.startsWith('Hỏi'));
      if (asks.length) v.push(`Có thiết bị khác đang hỏi ECU (${asks.map((g) => g.text.replace(/^Hỏi /, '').split(' – ')[0]).join(', ')}) – app đang ngừng đọc nên đây không phải câu hỏi của app.`);
      else if (stats.frames) v.push('Không thấy thiết bị nào khác hỏi ECU trong lúc nghe.');
      const own = rows.filter((g) => g.id.length === 3 && parseInt(g.id, 16) < 0x700);
      if (mode === 'all') {
        v.push(
          own.length
            ? `Cổng OBD thấy ${own.length} ID dữ liệu xe tự phát (dưới 700) – có thể đọc trực tiếp nếu giải mã được.`
            : 'Không thấy dữ liệu xe tự phát – cổng OBD có thể đi qua gateway, chỉ trả lời khi được hỏi.',
        );
      }
      if (!stats.frames && stats.skipped) v.push(`Có ${stats.skipped} gói nhưng không thuộc ID 7xx – thử chế độ "Tất cả".`);
      else if (!stats.frames) v.push('Không nghe thấy gói nào: xe chưa bật chìa khoá hoặc adapter không hỗ trợ ATMA.');
      if (stats.groups.has('?|') || [...stats.groups.values()].some((g) => g.id === '?')) v.push('Adapter chỉ nghe được khi không in ID, nên không phân biệt được ai hỏi, ai trả lời.');
      if (stats.other.size) v.push('Có dòng lạ/lỗi từ adapter (xem bên dưới) – adapter clone có thể không chịu được nghe lâu.');
      verdict = `<ul>${v.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    }
    return summary + verdict + table + (other ? `<p class="hint">Dòng khác: ${other}</p>` : '');
  }

  async #identify() {
    const out = this.$('identifyOut');
    out.hidden = false;
    out.innerHTML = '<p>Đang gửi ATI, AT@1, STI, STDI, ATDP, ATRV, ATIB 15…</p>';
    try {
      const { results, verdict } = await this.session.identify();
      out.innerHTML =
        '<table class="lat"><thead><tr><th>Lệnh</th><th>Ý nghĩa</th><th>Phản hồi</th><th>ms</th></tr></thead><tbody>' +
        results.map((r) => `<tr class="${r.ok ? '' : 'bad'}"><td>${esc(r.cmd)}</td><td>${esc(r.label)}</td><td>${esc(r.text)}</td><td>${r.ms.toFixed(0)}</td></tr>`).join('') +
        '</tbody></table><ul>' +
        verdict.map((v) => `<li>${esc(v)}</li>`).join('') +
        '</ul>';
    } catch (e) {
      out.innerHTML = `<p class="warn">${esc(e.message)}</p>`;
    }
  }
}
