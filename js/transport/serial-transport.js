// Transport Web Serial (thử nghiệm): USB-serial hoặc Bluetooth Classic SPP (RFCOMM).
// Chrome desktop hỗ trợ SPP từ bản 117; trên Android tuỳ phiên bản Chrome — có thì nút sẽ hiện.
import { Transport } from './transport.js';

const SPP_UUID = '00001101-0000-1000-8000-00805f9b34fb';

export class SerialTransport extends Transport {
  kind = 'serial';
  port = null;
  #reader = null;
  #writer = null;
  #closing = false;
  #readLoopDone = null;

  constructor(opts = {}) {
    super();
    this.opts = { baudRate: 38400, ...opts };
  }

  static get supported() {
    return typeof navigator !== 'undefined' && !!navigator.serial;
  }

  async request() {
    this.port = await navigator.serial.requestPort({ allowedBluetoothServiceClassIds: [SPP_UUID] });
    const i = this.port.getInfo?.() || {};
    this.name = i.bluetoothServiceClassId ? 'Bluetooth SPP' : i.usbVendorId ? `USB ${i.usbVendorId.toString(16)}` : 'Cổng serial';
    return this.port;
  }

  async connect() {
    if (!this.port) throw new Error('Chưa chọn cổng');
    this.#closing = false;
    await this.port.open({ baudRate: this.opts.baudRate });
    this.#writer = this.port.writable.getWriter();
    this.connected = true;
    this.port.addEventListener?.('disconnect', () => this.#lost(), { once: true });
    this.#readLoopDone = this.#readLoop();
  }

  async #readLoop() {
    const decoder = new TextDecoder();
    while (this.port?.readable && !this.#closing) {
      this.#reader = this.port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.#reader.read();
          if (done) break;
          const text = decoder.decode(value, { stream: true });
          if (text) this.emit('data', text);
        }
      } catch (e) {
        if (!this.#closing) console.warn('Serial read lỗi', e);
        break;
      } finally {
        this.#reader.releaseLock();
      }
    }
    if (!this.#closing) this.#lost();
  }

  #lost() {
    if (!this.connected) return;
    this.connected = false;
    this.emit('disconnect', { expected: this.#closing });
  }

  async reconnect() {
    try {
      await this.port.close();
    } catch {
      /* đã đóng */
    }
    return this.connect();
  }

  async write(text) {
    if (!this.#writer) throw new Error('Chưa kết nối');
    await this.#writer.write(new TextEncoder().encode(text));
  }

  async disconnect() {
    this.#closing = true;
    try {
      await this.#reader?.cancel();
    } catch {
      /* bỏ qua */
    }
    await this.#readLoopDone?.catch(() => {});
    try {
      this.#writer?.releaseLock();
      await this.port?.close();
    } catch {
      /* bỏ qua */
    }
    if (this.connected) {
      this.connected = false;
      this.emit('disconnect', { expected: true });
    }
  }

  info() {
    return { kind: this.kind, name: this.name, detail: `Web Serial · ${this.opts.baudRate} baud` };
  }
}
