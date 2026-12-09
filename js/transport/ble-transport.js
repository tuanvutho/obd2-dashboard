// Transport Bluetooth Low Energy qua Web Bluetooth (Chrome Android, Bluefy trên iOS/iPadOS).
import { Transport } from './transport.js';
import { withTimeout, sleep } from '../core/events.js';

const BASE = '-0000-1000-8000-00805f9b34fb';
export const uuid16 = (n) => '0000' + n.toString(16).padStart(4, '0') + BASE;

// Các cặp service / characteristic hay gặp trên adapter OBD BLE, theo thứ tự ưu tiên.
export const KNOWN_PROFILES = [
  {
    name: 'Vgate / vLinker',
    service: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
    notify: 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
    write: 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
  },
  { name: 'FFF0 (clone phổ biến)', service: uuid16(0xfff0), notify: uuid16(0xfff1), write: uuid16(0xfff2) },
  { name: 'FFE0 (HM-10 style)', service: uuid16(0xffe0), notify: uuid16(0xffe1), write: uuid16(0xffe1) },
  { name: '18F0', service: uuid16(0x18f0), notify: uuid16(0x2af0), write: uuid16(0x2af1) },
];

/** Chuẩn hoá UUID người dùng nhập: "fff0", "0xFFF0", "0000fff0", hoặc UUID 128-bit. Trả null nếu sai. */
export function parseUuid(text) {
  const s = String(text).trim().toLowerCase().replace(/^0x/, '');
  if (/^[0-9a-f]{4}$/.test(s)) return uuid16(parseInt(s, 16));
  if (/^[0-9a-f]{8}$/.test(s)) return s + BASE;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s)) return s;
  return null;
}

export function parseUuidList(text) {
  const ok = [];
  const bad = [];
  for (const part of String(text || '').split(/[\s,;]+/).filter(Boolean)) {
    const u = parseUuid(part);
    (u ? ok : bad).push(u || part);
  }
  return { ok, bad };
}

export class BleTransport extends Transport {
  kind = 'ble';
  device = null;
  #server = null;
  #notifyChar = null;
  #writeChar = null;
  #profile = '';
  #writeWithout = false;
  #decoder = new TextDecoder();
  #userClosing = false;
  #onValue = (ev) => {
    const dv = ev.target.value;
    const text = this.#decoder.decode(new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength), { stream: true });
    if (text) this.emit('data', text);
  };
  #onGattDisconnect = () => {
    const expected = this.#userClosing;
    this.#userClosing = false;
    if (!this.connected) return;
    this.connected = false;
    this.emit('disconnect', { expected });
  };

  /**
   * @param {object} opts
   * @param {string[]} opts.extraServices  UUID service bổ sung (đã chuẩn hoá)
   * @param {'auto'|'with'|'without'} opts.writeMode
   * @param {number} opts.chunkSize
   */
  constructor(opts = {}) {
    super();
    this.opts = { extraServices: [], writeMode: 'auto', chunkSize: 20, ...opts };
  }

  static get supported() {
    return typeof navigator !== 'undefined' && !!navigator.bluetooth;
  }

  static get canGetDevices() {
    return BleTransport.supported && typeof navigator.bluetooth.getDevices === 'function';
  }

  allServices() {
    const set = new Set([...KNOWN_PROFILES.map((p) => p.service), ...this.opts.extraServices]);
    return [...set];
  }

  /** Mở hộp chọn thiết bị (cần thao tác người dùng). */
  async request() {
    if (!BleTransport.supported) throw new Error('Trình duyệt không hỗ trợ Web Bluetooth');
    this.device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true, // clone đặt tên lung tung (OBDII, V-LINK, IOS-Vlink...) nên không lọc theo tên
      optionalServices: this.allServices(),
    });
    this.name = this.device.name || 'Thiết bị BLE';
    return this.device;
  }

  /** Dùng thiết bị đã cấp quyền trước đó (navigator.bluetooth.getDevices). */
  static async findKnownDevice(id) {
    if (!BleTransport.canGetDevices) return null;
    const list = await navigator.bluetooth.getDevices();
    return list.find((d) => d.id === id) || null;
  }

  useDevice(device) {
    this.device = device;
    this.name = device.name || 'Thiết bị BLE';
  }

  async connect() {
    if (!this.device) throw new Error('Chưa chọn thiết bị');
    const dev = this.device;
    this.#userClosing = false;
    dev.removeEventListener('gattserverdisconnected', this.#onGattDisconnect);
    dev.addEventListener('gattserverdisconnected', this.#onGattDisconnect);

    this.#server = await withTimeout(dev.gatt.connect(), 15000, 'Hết thời gian kết nối GATT');
    await this.#discover(this.#server);
    await this.#notifyChar.startNotifications();
    this.#notifyChar.removeEventListener('characteristicvaluechanged', this.#onValue);
    this.#notifyChar.addEventListener('characteristicvaluechanged', this.#onValue);
    this.#decoder = new TextDecoder();
    this.connected = true;
  }

  async reconnect() {
    if (!this.device) throw new Error('Không có thiết bị để kết nối lại');
    // Android có thể giữ GATT ở trạng thái "nửa kết nối" sau khi rớt → ngắt hẳn trước khi thử lại.
    try {
      this.device.gatt.disconnect();
    } catch {
      /* đã ngắt */
    }
    this.#notifyChar = null;
    this.#writeChar = null;
    await sleep(500);
    // Thiết bị lấy từ getDevices() thường cần "thấy" quảng bá trước khi gatt.connect() thành công.
    await this.waitAdvertisement(6000);
    return this.connect();
  }

  async waitAdvertisement(ms) {
    const dev = this.device;
    if (typeof dev.watchAdvertisements !== 'function') return;
    const ctrl = new AbortController();
    try {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        dev.addEventListener(
          'advertisementreceived',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        dev.watchAdvertisements({ signal: ctrl.signal }).catch(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    } finally {
      ctrl.abort();
    }
  }

  async #discover(server) {
    const wanted = this.allServices();
    let services = [];
    try {
      services = await server.getPrimaryServices();
    } catch {
      // Một số trình duyệt (Bluefy cũ) không cho liệt kê: thử từng UUID.
      for (const u of wanted) {
        try {
          services.push(await server.getPrimaryService(u));
        } catch {
          /* không có */
        }
      }
    }
    if (!services.length) {
      throw new Error('Không thấy service nào. Hãy thêm UUID service của adapter trong Cài đặt rồi chọn lại thiết bị.');
    }
    const rank = (s) => {
      const i = wanted.indexOf(s.uuid);
      return i < 0 ? 999 : i;
    };
    services.sort((a, b) => rank(a) - rank(b));

    for (const svc of services) {
      let chars;
      try {
        chars = await svc.getCharacteristics();
      } catch {
        continue;
      }
      const known = KNOWN_PROFILES.find((p) => p.service === svc.uuid);
      const canNotify = (c) => c.properties.notify || c.properties.indicate;
      const canWrite = (c) => c.properties.write || c.properties.writeWithoutResponse;
      const n =
        (known && chars.find((c) => c.uuid === known.notify && canNotify(c))) || chars.find(canNotify);
      const w = (known && chars.find((c) => c.uuid === known.write && canWrite(c))) || chars.find(canWrite);
      if (n && w) {
        this.#notifyChar = n;
        this.#writeChar = w;
        this.#profile = known ? known.name : 'Tự dò';
        const mode = this.opts.writeMode;
        // auto: ưu tiên ghi không chờ phản hồi (nhanh hơn) nếu characteristic hỗ trợ.
        this.#writeWithout = mode === 'without' || (mode === 'auto' && !!w.properties.writeWithoutResponse);
        return;
      }
    }
    throw new Error('Không tìm thấy cặp characteristic notify + write. Thử thêm UUID service tùy chỉnh.');
  }

  async write(text) {
    if (!this.connected || !this.#writeChar) throw new Error('Chưa kết nối');
    const bytes = new TextEncoder().encode(text);
    const size = Math.max(1, Math.min(512, +this.opts.chunkSize || 20));
    for (let i = 0; i < bytes.length; i += size) {
      await this.#writeChunk(bytes.slice(i, i + size));
    }
  }

  async #writeChunk(chunk) {
    const c = this.#writeChar;
    if (this.#writeWithout) {
      try {
        if (c.writeValueWithoutResponse) return await c.writeValueWithoutResponse(chunk);
        return await c.writeValue(chunk);
      } catch (e) {
        // Chế độ auto: thử lại kiểu có phản hồi và nhớ lựa chọn.
        if (this.opts.writeMode !== 'auto' || !c.properties.write) throw e;
        this.#writeWithout = false;
        await sleep(10);
      }
    }
    if (c.writeValueWithResponse) return c.writeValueWithResponse(chunk);
    return c.writeValue(chunk);
  }

  async disconnect() {
    this.#userClosing = true;
    try {
      await this.#notifyChar?.stopNotifications();
    } catch {
      /* bỏ qua */
    }
    this.#notifyChar?.removeEventListener('characteristicvaluechanged', this.#onValue);
    if (this.device?.gatt?.connected) {
      this.device.gatt.disconnect(); // sẽ phát gattserverdisconnected → expected = true
    } else if (this.connected) {
      this.connected = false;
      this.emit('disconnect', { expected: true });
    }
  }

  info() {
    return {
      kind: this.kind,
      name: this.name,
      detail: this.#writeChar
        ? `${this.#profile} · service ${this.#writeChar.service.uuid} · notify ${this.#notifyChar.uuid} · write ${this.#writeChar.uuid} (${this.#writeWithout ? 'không phản hồi' : 'có phản hồi'})`
        : '',
    };
  }
}
