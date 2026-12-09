// Giao diện chung cho mọi kiểu kết nối (BLE, Web Serial, WiFi, demo...).
// Lớp OBD (elm327.js) chỉ biết tới các method/sự kiện dưới đây, nên muốn thêm kiểu kết nối mới
// (hoặc port sang Swift/Kotlin) chỉ cần viết lại lớp transport tương ứng.
//
// Sự kiện:
//   'data'        (text: string)            – dữ liệu nhận được, có thể bị cắt thành nhiều mẩu
//   'disconnect'  ({ expected: boolean })   – mất kết nối; expected = true nếu do người dùng ngắt
//
// Method:
//   connect()     – mở kết nối (sau khi đã chọn thiết bị)
//   reconnect()   – kết nối lại cùng thiết bị, không cần người dùng thao tác
//   disconnect()  – đóng kết nối chủ động
//   write(text)   – gửi chuỗi ASCII
//   info()        – thông tin hiển thị ở màn hình chẩn đoán
import { Emitter } from '../core/events.js';

export class Transport extends Emitter {
  kind = 'base';
  name = '';
  connected = false;

  async connect() {
    throw new Error('not implemented');
  }
  async reconnect() {
    return this.connect();
  }
  async disconnect() {}
  async write(_text) {
    throw new Error('not implemented');
  }
  info() {
    return { kind: this.kind, name: this.name };
  }
}
