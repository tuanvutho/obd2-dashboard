// Gom và giải nghĩa gói tin nghe được ở chế độ nghe bus (FR-066). Hàm thuần, không DOM.
// Dòng đầu vào là định dạng ELM327 khi ATH1 + ATS1 + ATCAF0, vd:
//   "7DF 02 01 05 55 55 55 55 55"   (ID 11 bit + 8 byte thô, byte đầu là PCI ISO-TP)
//   "18 DA F1 10 03 41 05 78"        (ID 29 bit in thành 4 byte)
import { PID_BY_NUM, PID_LENGTH, hex2 } from './pids.js';

const HEX2 = /^[0-9A-F]{2}$/;
const HEX3 = /^[0-9A-F]{3}$/;

/** Tách một dòng thành { id, idNum, bytes } hoặc null nếu không phải gói tin (vd BUFFER FULL). */
export function parseFrameLine(line) {
  const s = line.trim().toUpperCase();
  // ATS0: không có dấu cách. ID 11 bit (3 ký tự) + n byte → độ dài lẻ; ID 29 bit (8 ký tự) → chẵn.
  if (/^[0-9A-F]+$/.test(s)) {
    const idLen = s.length % 2 === 1 ? 3 : 8;
    if (s.length < idLen + 2) return null;
    const hex = s.slice(idLen);
    const bytes = [];
    for (let i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
    return { id: s.slice(0, idLen), idNum: parseInt(s.slice(0, idLen), 16), bytes };
  }
  const tok = s.split(/\s+/);
  if (!tok.length) return null;
  let id;
  let rest;
  if (HEX3.test(tok[0])) {
    id = tok[0];
    rest = tok.slice(1);
  } else if (tok.length >= 4 && tok.slice(0, 4).every((t) => HEX2.test(t))) {
    id = tok.slice(0, 4).join('');
    rest = tok.slice(4);
  } else {
    return null;
  }
  if (!rest.every((t) => HEX2.test(t))) return null;
  return { id, idNum: parseInt(id, 16), bytes: rest.map((t) => parseInt(t, 16)) };
}

const isRequestId = (n) => n === 0x7df || (n >= 0x7e0 && n <= 0x7e7);
const isResponseId = (n) => n >= 0x7e8 && n <= 0x7ef;

export function idName(idNum, id) {
  if (id.length > 3) return 'ID 29 bit';
  if (idNum === 0x7df) return 'Hỏi chung (mọi ECU)';
  if (idNum === 0x7e0) return 'Hỏi ECU động cơ';
  if (idNum === 0x7e1) return 'Hỏi hộp số';
  if (isRequestId(idNum)) return 'Hỏi ECU';
  if (idNum === 0x7e8) return 'ECU động cơ trả lời';
  if (idNum === 0x7e9) return 'Hộp số trả lời';
  if (isResponseId(idNum)) return 'ECU trả lời';
  if (idNum >= 0x700) return 'Chẩn đoán (ID khác)';
  return 'Dữ liệu xe tự phát (ID riêng của hãng)';
}

function fmtValue(def, data) {
  const v = def.f(...data);
  if (v == null || !isFinite(v)) return '?';
  return `${v.toFixed(def.decimals ?? 0)} ${def.unit}`.trim();
}

/**
 * Giải nghĩa gói chẩn đoán một frame. Trả về { key, text } hoặc null nếu không phải.
 * key dùng để gom (cùng ID + dịch vụ + danh sách PID).
 */
export function describeDiag(f) {
  if (!isRequestId(f.idNum) && !isResponseId(f.idNum)) return null;
  const pci = f.bytes[0];
  if (pci == null) return null;
  const kind = pci >> 4;
  if (kind === 1) return { key: 'ff', text: 'Frame đầu của phản hồi nhiều phần' };
  if (kind === 2) return { key: 'cf', text: 'Frame tiếp của phản hồi nhiều phần' };
  if (kind === 3) return { key: 'fc', text: 'Điều khiển luồng (flow control)' };
  if (kind !== 0) return null;
  const p = f.bytes.slice(1, 1 + (pci & 0x0f));
  if (!p.length) return null;
  const svc = p[0];

  if (isRequestId(f.idNum)) {
    if (svc === 0x01 && p.length >= 2) {
      const pids = p.slice(1);
      const code = '01' + pids.map(hex2).join('');
      const names = pids.map((n) => PID_BY_NUM[n]?.short || (PID_LENGTH[n] === 4 && n % 0x20 === 0 ? 'PID hỗ trợ' : '?'));
      return { key: code, text: `Hỏi ${code} – ${names.join(', ')}` };
    }
    return { key: 'svc' + hex2(svc), text: `Hỏi dịch vụ ${hex2(svc)}` + (p.length > 1 ? ` ${p.slice(1).map(hex2).join('')}` : '') };
  }

  if (svc === 0x41) {
    const parts = [];
    const pids = [];
    let i = 1;
    while (i < p.length) {
      const n = p[i];
      const len = PID_LENGTH[n];
      if (len == null || i + 1 + len > p.length) break;
      const data = p.slice(i + 1, i + 1 + len);
      const def = PID_BY_NUM[n];
      pids.push(n);
      parts.push(def ? `${def.short} = ${fmtValue(def, data)}` : `01${hex2(n)} = ${data.map(hex2).join(' ')}`);
      i += 1 + len;
    }
    if (!pids.length) return { key: 'svc41', text: 'Trả dịch vụ 01 (không tách được)' };
    const code = '01' + pids.map(hex2).join('');
    return { key: code, text: `Trả ${code} – ${parts.join(', ')}` };
  }
  if (svc === 0x7f) return { key: 'neg' + hex2(p[1] ?? 0), text: `Từ chối dịch vụ ${hex2(p[1] ?? 0)} (mã ${hex2(p[2] ?? 0)})` };
  return { key: 'svc' + hex2(svc), text: `Trả dịch vụ ${hex2((svc - 0x40) & 0xff)}` };
}

/**
 * Khi không có ID: dòng có phải câu hỏi 01xx / trả lời 41xx Mode 01 không?
 * Câu hỏi: 1–6 PID đã biết, không lặp. Trả lời: tách PID + dữ liệu vừa khít độ dài.
 * (Tránh nhận nhầm gói tự phát tình cờ bắt đầu bằng 01 / 41.)
 */
export function looksLikeObd(bytes) {
  if (bytes.length < 2 || bytes.length > 7) return false;
  const rest = bytes.slice(1);
  if (bytes[0] === 0x01) return rest.every((p) => PID_LENGTH[p] != null) && new Set(rest).size === rest.length;
  if (bytes[0] !== 0x41) return false;
  let i = 0;
  while (i < rest.length) {
    const n = PID_LENGTH[rest[i]];
    if (n == null) return false;
    i += 1 + n;
  }
  return i === rest.length;
}

/** Bộ gom kết quả một lần nghe. */
export class BusStats {
  frames = 0;
  skipped = 0; // gói bị lọc bỏ (không đúng chế độ)
  groups = new Map(); // key → { id, name, text, count, last }
  other = new Map(); // dòng không phải gói tin (BUFFER FULL, CAN ERROR...) → số lần

  /**
   * @param {(idNum:number)=>boolean} [accept] lọc ID bằng phần mềm (FR-066).
   * @param {boolean} [headers=true] false = adapter không in ID (ATH0): mọi dòng hex là dữ liệu không rõ ID.
   */
  constructor(accept = () => true, headers = true) {
    this.accept = accept;
    this.headers = headers;
  }

  add(line) {
    const s = line.trim().toUpperCase();
    if (!this.headers && /^[0-9A-F ]+$/.test(s)) {
      // Không có ID (ATH0 + CAF1 đã bỏ PCI): nhận dạng câu hỏi 01xx / trả lời 41xx theo nội dung.
      const hex = s.replace(/ /g, '');
      const bytes = [];
      for (let i = 0; i + 1 < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
      let d = null;
      if (looksLikeObd(bytes)) d = describeDiag({ idNum: bytes[0] === 0x41 ? 0x7e8 : 0x7df, id: '?', bytes: [bytes.length, ...bytes] });
      const key = '?|' + (d ? (bytes[0] === 0x41 ? 'R' : 'Q') + d.key : 'other');
      let g = this.groups.get(key);
      if (!g) this.groups.set(key, (g = { id: '?', name: 'Dữ liệu khác (không rõ ID)', text: '', count: 0, last: '' }));
      g.count++;
      g.last = s;
      g.text = d ? d.text : '';
      this.frames++;
      return;
    }
    const f = parseFrameLine(line);
    if (!f) {
      this.other.set(s, (this.other.get(s) || 0) + 1);
      return;
    }
    if (!this.accept(f.idNum)) {
      this.skipped++;
      return;
    }
    this.frames++;
    const d = describeDiag(f);
    const key = f.id + (d ? '|' + d.key : '');
    let g = this.groups.get(key);
    if (!g) this.groups.set(key, (g = { id: f.id, name: idName(f.idNum, f.id), text: '', count: 0, last: '' }));
    g.count++;
    g.last = f.bytes.map(hex2).join(' ');
    g.text = d ? d.text : '';
  }

  /** Danh sách nhóm, sắp theo ID rồi theo nội dung; rate = lần / giây trên tổng thời gian nghe. */
  list(durationS) {
    const s = Math.max(0.001, durationS);
    return [...this.groups.values()]
      .map((g) => ({ ...g, rate: g.count / s }))
      .sort((a, b) => (a.id.length - b.id.length) || a.id.localeCompare(b.id) || a.text.localeCompare(b.text));
  }

  /** Bản chữ để sao chép / gửi cho người khác xem. */
  toText(durationS, header = '') {
    const rows = this.list(durationS).map(
      (g) => `${g.id.padEnd(8)} ${g.count.toString().padStart(5)} lần ${g.rate.toFixed(1).padStart(6)}/s  ${g.text || g.name}  [${g.last}]`,
    );
    const other = [...this.other].map(([k, n]) => `  ${k} ×${n}`);
    return [
      header,
      `Tổng ${this.frames} gói trong ${durationS.toFixed(1)} s (${(this.frames / Math.max(0.001, durationS)).toFixed(1)} gói/s), ${this.groups.size} nhóm${this.skipped ? `, lọc bỏ ${this.skipped} gói ngoài chế độ` : ''}`,
      ...rows,
      ...(other.length ? ['Dòng khác:', ...other] : []),
    ]
      .filter(Boolean)
      .join('\n');
  }
}
