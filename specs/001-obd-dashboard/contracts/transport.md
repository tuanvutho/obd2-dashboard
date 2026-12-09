# Hợp đồng: Transport

Mọi kiểu kết nối (BLE, Web Serial, WiFi, demo, hay bản native Swift/Kotlin) phải theo hợp đồng này. Lớp `obd` chỉ dùng đúng những gì liệt kê ở đây.

## Thuộc tính

| Tên | Kiểu | Ý nghĩa |
|---|---|---|
| `kind` | string | `'ble'`, `'serial'`, `'demo'`, … |
| `name` | string | Tên hiển thị (tên thiết bị) |
| `connected` | boolean | Đang kết nối |

## Method

| Method | Mô tả |
|---|---|
| `connect(): Promise<void>` | Mở kết nối tới thiết bị đã chọn. Reject nếu lỗi. |
| `reconnect(): Promise<void>` | Kết nối lại cùng thiết bị, **không cần thao tác người dùng**. |
| `disconnect(): Promise<void>` | Đóng chủ động; phải phát `disconnect` với `expected: true` nếu đang kết nối. |
| `write(text: string): Promise<void>` | Gửi chuỗi ASCII (đã gồm `\r`). Tự chia gói nếu cần. Reject nếu chưa kết nối. |
| `info(): {kind, name, detail?}` | Thông tin cho màn hình chẩn đoán. |

## Sự kiện (`on(event, fn)` trả về hàm huỷ đăng ký)

| Sự kiện | Tham số | Khi nào |
|---|---|---|
| `data` | `text: string` | Có dữ liệu. Có thể bị cắt ở bất kỳ vị trí nào; lớp ELM327 tự gom. |
| `disconnect` | `{ expected: boolean }` | Mất kết nối. `expected = true` nếu do `disconnect()` gây ra. |

## Bất biến

- Sau `disconnect` với `expected:false`, `reconnect()` phải dùng được.
- Không được phát `data` sau khi `connected = false`.
- Không xử lý giao thức ELM ở tầng này (không đợi `>`, không thêm/bỏ ký tự).
