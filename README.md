# OBD2 Dashboard

Web app dashboard OBD2 tùy biến, kết nối adapter ELM327 / vLinker qua **Web Bluetooth (BLE)**. Chạy trên Chrome Android và Bluefy (iPad). Không cần build, không có dependency.

- Yêu cầu, kiến trúc, tiến độ: xem [`specs/`](specs/) (làm theo Spec-Driven Development – đọc [`AGENTS.md`](AGENTS.md) trước khi sửa code).
- Thử ngay không cần xe: mở trang với `?demo`.

## Chạy trên máy tính

Cần một static server bất kỳ (ES modules không chạy được qua `file://`):

```powershell
cd D:\works\others\obdIIDashboard
python -m http.server 8080
```

Mở `http://localhost:8080/?demo`. Chrome trên máy tính cũng có Web Bluetooth, nên nếu máy có Bluetooth bạn có thể thử kết nối adapter ngay tại đây.

> Web Bluetooth chỉ chạy trên **https** hoặc **localhost**. Mở `http://192.168.x.x:8080` từ điện thoại sẽ **không** có Bluetooth.

## Thử trên điện thoại Android khi đang dev (không cần deploy)

Dùng port forwarding của Chrome để điện thoại thấy `localhost` của máy tính:

1. Bật **Tùy chọn nhà phát triển → Gỡ lỗi USB** trên điện thoại, cắm cáp USB.
2. Trên Chrome máy tính mở `chrome://inspect/#devices` → **Port forwarding…** → thêm `8080` → `localhost:8080`, tích **Enable port forwarding**.
3. Trên Chrome điện thoại mở `http://localhost:8080`.

## Deploy lên GitHub Pages (https)

1. Tạo repo trên GitHub (vd `obd2-dashboard`), rồi trong thư mục dự án:

   ```powershell
   git init
   ```
   ```powershell
   git add .
   ```
   ```powershell
   git commit -m "OBD2 dashboard v1"
   ```
   ```powershell
   git branch -M main
   ```
   ```powershell
   git remote add origin https://github.com/<tài-khoản>/obd2-dashboard.git
   ```
   ```powershell
   git push -u origin main
   ```

2. Trên GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, chọn `main` / `/ (root)` → **Save**.
3. Sau ~1 phút trang có ở `https://<tài-khoản>.github.io/obd2-dashboard/`. File `.nojekyll` đã có sẵn để GitHub phục vụ nguyên trạng.
4. Trên Chrome Android: mở link → menu ⋮ → **Thêm vào màn hình chính** để dùng như app (toàn màn hình, mở được khi mất sóng nhờ service worker).

Cập nhật: `git commit` + `git push` là xong. Nếu điện thoại vẫn hiện bản cũ, tải lại trang một lần (service worker lấy bản mới từ mạng trước).

## Kết nối adapter

1. Cắm adapter vào cổng OBD, bật chìa khoá (ON) hoặc nổ máy.
2. Bấm chấm trạng thái góc trên trái → **Bluetooth LE** → chọn thiết bị.
   - ELM327 clone BLE thường tên `OBDII`, `OBDBLE`, `IOS-Vlink`, `V-LINK`…
   - **vLinker MC+:** chọn kênh **`vLinker MC-IOS`** (kênh BLE) – kể cả trên Android. Kênh `vLinker MC-Android` là Bluetooth thường (SPP, PIN 1234), Web Bluetooth không dùng được; nút **Web Serial** chỉ hiện nếu trình duyệt hỗ trợ.
   - Android có thể yêu cầu bật **Vị trí** để quét BLE.
3. App tự gửi `ATZ, ATE0, ATL0, ATS0, ATH0, ATSP0, 0100`. Lần đầu có thể mất 5–10 s (`SEARCHING...`).
4. Lần sau mở app sẽ tự kết nối lại nếu trình duyệt hỗ trợ `getDevices()`; nếu không, hiện nút **Kết nối lại: <tên>** hoặc chọn lại thiết bị.

**iPad / iPhone:** Safari không có Web Bluetooth. Cài app **Bluefy** (miễn phí trên App Store), mở link GitHub Pages trong Bluefy.

## Sử dụng

| Nút | Chức năng |
|---|---|
| ● trạng thái | Kết nối / demo / ngắt |
| ✎ | Sửa dashboard: thêm/sửa/xoá/sắp xếp đồng hồ, thêm/đổi tên/xoá trang |
| ⚕ | Chẩn đoán: Hz, độ trễ, log thô, nhận diện adapter, gửi lệnh tay |
| ⚙ | Cài đặt: gương HUD, giữ sáng màn hình, độ mượt kim, UUID BLE tùy chỉnh, xuất/nhập cấu hình |
| ⛶ | Toàn màn hình |

Vuốt ngang để chuyển trang. Khi đang chạy, thanh trên tự ẩn sau 4 s – chạm màn hình để hiện lại.

## Gỡ lỗi nhanh

| Triệu chứng | Thử |
|---|---|
| Không thấy nút Bluetooth / báo không hỗ trợ | Phải là Chrome (Android) hoặc Bluefy (iOS), qua https hoặc localhost |
| Chọn thiết bị xong báo "Không thấy service" | Vào ⚙ thêm UUID service của adapter (xem bằng app nRF Connect), rồi chọn lại thiết bị |
| Kết nối được nhưng "Adapter không phản hồi lệnh AT" | ⚙ → Kiểu ghi: thử "Có phản hồi" hoặc "Không chờ phản hồi"; giảm "Byte mỗi lần ghi" |
| "Adapter OK, chưa thấy ECU" | Bật chìa khoá ON / nổ máy; xem log trong ⚕ |
| Số liệu cập nhật chậm | ⚕ xem Hz & độ trễ; để ít thông số trên một trang; clone rẻ thường chỉ 5–10 Hz |

## Cấu trúc mã

```
js/transport/  BLE, Web Serial, demo (cùng một hợp đồng)
js/obd/        ELM327, bảng PID, poller   ← không đụng DOM, port được sang native
js/ui/         đồng hồ, dashboard, chẩn đoán
js/main.js     nối các lớp
```

Chi tiết: [`specs/001-obd-dashboard/plan.md`](specs/001-obd-dashboard/plan.md).
