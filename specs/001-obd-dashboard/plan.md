# Plan 001 – Kiến trúc & thiết kế kỹ thuật

Phục vụ `spec.md` cùng thư mục. Tuân theo `specs/constitution.md`.

## Công nghệ

- HTML + CSS + ES modules thuần, không build, không dependency.
- Đồng hồ kim: SVG (viewBox 200×200, tự co giãn); thanh & số: HTML + CSS container queries (`cqh`/`cqw`) để chữ to theo ô.
- Animation: một vòng `requestAnimationFrame` cho cả dashboard.
- Lưu trữ: `localStorage` key `obd2dash.config.v1`.
- PWA: `manifest.webmanifest` + `sw.js` (mạng trước, cache sau).

## Cấu trúc thư mục

```
index.html            khung trang + các <dialog>
css/app.css           toàn bộ style
js/main.js            nối UI ↔ phiên OBD ↔ transport; cài đặt, kết nối, wake lock, thanh trên
js/core/events.js     Emitter, sleep, withTimeout
js/core/storage.js    cấu hình mặc định, sanitizeConfig, load/save, SIZES
js/transport/
  transport.js        lớp cơ sở (hợp đồng – xem contracts/transport.md)
  ble-transport.js    Web Bluetooth: dò service/characteristic, ghi theo phần, reconnect
  serial-transport.js Web Serial (thử nghiệm)
  demo-transport.js   adapter ELM327 + xe CAN ảo
js/obd/
  pids.js             bảng PID, công thức, PID_LENGTH, decodeSupported
  elm327.js           hàng đợi lệnh, chờ '>', phân loại lỗi, toMessages, parseMode01
  obd-session.js      khởi tạo, dò PID, poller, thống kê, reconnect, identify
js/ui/
  gauges.js           createWidget → dial / bar / number
  dashboard.js        lưới, trang, chế độ sửa, vuốt, vòng animation
  editor.js           hộp thoại sửa đồng hồ
  diagnostics.js      màn hình chẩn đoán
```

Chiều phụ thuộc: `ui → obd → transport → core`. `obd` và `transport` không đụng DOM.

## Luồng dữ liệu

```
Transport ──'data'(chunk)──▶ Elm327 (gom tới '>') ──kết quả──▶ ObdSession
                                                             │ values: Map<key,{v,t}>
Dashboard ──setActive(pids trang hiện tại)──▶ ObdSession      ▼
Dashboard rAF ◀──────────── đọc session.values, unsupported ──┘
```

## Thiết kế chi tiết

### Elm327 (FR-010…012)
- `send(cmd, {timeout})` xếp vào chuỗi Promise → không bao giờ gửi chồng. Khi timeout, kết quả có `partial` = các dòng đã nhận (để lệnh gõ tay như `ATMA` vẫn thấy dữ liệu).
- Trước khi ghi: đặt `pending`, xoá buffer. `onData` cộng dồn; gặp `>` thì trả phần trước nó.
- Timeout → trả `{error:'TIMEOUT'}` và đặt cờ `needDrain`: lệnh kế tiếp chờ tối đa 400 ms để nuốt `>` đến muộn, tránh lệch cặp lệnh/phản hồi.
- `interpret()`: bỏ echo, `SEARCHING...`, `BUS INIT: ...OK`; nếu không còn dòng dữ liệu mà có dòng lỗi → `ok:false, error:<tên lỗi>`.
- `toMessages()`: dòng 3 ký tự hex = độ dài ISO-TP, dòng `N:` = frame tiếp → ghép rồi cắt theo độ dài.
- `resync()` (FR-067): chờ `>` thừa rồi bỏ.
- `parseMode01()`: thông điệp phải bắt đầu bằng `0x41`, rồi lặp `pid + n byte` theo `PID_LENGTH` → hỗ trợ cả phản hồi gộp.

### ObdSession (FR-004, FR-013, FR-021…028)
- Trạng thái: `idle → connecting → init → searching → ready`, nhánh `nocar`, `reconnecting`, `error`.
- Mọi vòng lặp bất đồng bộ mang `token`; đổi token = huỷ vòng cũ (khi rớt kết nối, dừng, kết nối lại).
- Mỗi vòng poll: PID nhanh + PID chậm đến hạn (sắp theo lâu chưa đọc nhất; giới hạn 12 nếu gộp được, 2 nếu không) → chia nhóm ≤ 6 nếu `multiPid` → đọc AT (ATRV) → `cycles++`.
- Hậu tố `1` chỉ thêm khi `1 + Σ(1+bytes) ≤ 7`.
- Khả năng adapter nằm trong `caps = { maxPids, respCount }` (biến riêng của phiên, **không** reset ở `#connectEcu`). `info.multiPid / info.respCount / info.maxPids` chỉ là bản hiển thị của `caps` ∧ cài đặt người dùng ∧ xe CAN.
- `caps` được nạp/lưu qua `settings.adapterCaps[key]` (key = tên thiết bị + chuỗi ATI); session phát sự kiện `caps` để `main.js` ghi localStorage (lớp obd không gọi localStorage).
- Thứ tự hạ cấp khi treo: hậu tố → maxPids−1 → tắt gộp → bỏ thông số. `#learn(patch, reason, persist)`: `persist = true` chỉ cho kết quả `#probeMulti` và lỗi `?`; còn lại `persist = false` (đổi `#caps` của phiên, không ghi `settings.adapterCaps`). Bản lưu `{ maxPids, respCount, v: 3 }`; `#loadCaps` bỏ qua bản khác `v: 3` (v2 có thể dò nhầm khi HUD chen).
- Phản hồi lạ (FR-067): `#onForeign()` đếm; tập PID trả về trùng `#prevPids` (lệnh liền trước) thì `elm.resync()`. Không resync theo tần suất: HUD hỏi đều sẽ kích hoạt nhầm, tốn 300 ms. Hạ cấp tạm đặt `#capsRetryAt`; `#retryCaps()` đầu mỗi vòng đọc nạp lại mức đã lưu khi đến hạn.
- Thống kê: bộ đếm + timer 1 s tính Hz; độ trễ trung bình trượt theo từng lệnh.
- `exclusive(fn)`: tạm dừng poller để chạy nhận diện adapter / lệnh tay mà log không lẫn.
- Nghe bus (FR-066): `Elm327.monitor(cmd, { durationMs, onLine })` là một mục trong hàng đợi lệnh như `send`. Trong lúc nghe, `#onData` chuyển từng dòng hoàn chỉnh cho `onLine` thay vì chờ `>`; gặp `>` sớm (adapter tự dừng, vd `BUFFER FULL`) thì kết thúc. Hết giờ ghi `' '` để dừng (không dùng CR vì CR lặp lệnh trước), chờ `>` tối đa 1,5 s, không có thì đặt `needDrain`. `ObdSession.listenBus()` chạy trong `exclusive`: với mỗi cấu hình trong thang lùi (FR-066) → `ATAR` + lệnh cài đặt → `monitor('ATMA')`; dừng sớm (< 1,5 s, 0 gói) thì thử cấu hình kế, hết thời gian thì thôi → luôn gửi lệnh trả lại. Lọc ID bằng phần mềm (`BusStats` nhận hàm `accept(idNum)`), không dùng `ATCF`/`ATCM`. Gom kết quả bằng hàm thuần `BusStats` trong `js/obd/bus-monitor.js` (không DOM, có test). Chế độ nghe im lặng (`ATCSM1`) là mặc định của ELM327 nên adapter không gửi ACK lên bus.

### BleTransport (FR-001…005)
- `requestDevice({acceptAllDevices:true, optionalServices})` – clone đặt tên tùy tiện nên không lọc theo tên.
- Dò: `getPrimaryServices()` (dự phòng: `getPrimaryService(uuid)` từng cái) → sắp theo thứ tự ưu tiên → trong mỗi service tìm cặp đã biết, nếu không thì cặp notify + write đầu tiên.
- Kiểu ghi `auto`: dùng write-without-response nếu có, lỗi thì chuyển sang có phản hồi và nhớ lại.
- Kết nối lại: `watchAdvertisements()` (chờ ≤ 6 s) rồi `gatt.connect()` trên cùng đối tượng device.

### Dashboard (FR-030…041)
- Ô lưới vuông: `cell = min(W/≈100px, (H − gap)/hàng)`, hàng = 4 khi ngang, 8 khi dọc; `cols = floor(W / cell)` (tối thiểu 4); span của đồng hồ bị giới hạn bởi `cols`.
- Nội suy: `disp += (target − disp)·(1 − e^(−dt/τ))`; cảnh báo xét theo giá trị thật, không theo giá trị đang nội suy.
- Mặt đồng hồ kim kiểu Thể thao (FR-043): chuyển từ `preview/themes.html` (viewBox 300, tâm 150) sang viewBox 200 tâm 100, nhân kích thước với 2/3. Bán kính: mặt 93, vùng cảnh báo 89,5 (nét 2,5), cung nền/giá trị 82,5 (nét 7), vạch 72→85 (chính) và 78,5→85 (phụ, bước = vạch chính / 4), số thang 60. Cung giá trị dùng `stroke-dasharray` theo tỉ lệ và `visibility:hidden` khi bằng 0. Màu cố định của bản xem trước (#39d0ff) thay bằng `--c` của từng đồng hồ.
- Thanh trên: `#dash` dịch `top` theo trạng thái hiện/ẩn của thanh; ResizeObserver tính lại lưới.

## Đánh đổi đã chọn

| Vấn đề | Chọn | Lý do |
|---|---|---|
| Canvas hay SVG cho kim | SVG | Co giãn miễn phí, mỗi khung chỉ đổi 1 thuộc tính `transform` |
| Demo giả lập giá trị hay giả lập adapter | Giả lập adapter | Kiểm thử được parser, gộp PID, nhiều frame, reconnect (constitution 5.1) |
| Lọc thiết bị BLE theo tên | Không lọc | Tên clone rất lung tung |
| Framework UI | Không dùng | Constitution 3.1; app nhỏ |

## Rủi ro

- Một số clone không hiểu gộp PID hay hậu tố → đã có cơ chế tự tắt (FR-025/026).
- `getDevices()` / `watchAdvertisements()` có thể không có trên Android / Bluefy → khi đó chỉ kết nối lại được trong phiên, sau khi tải lại trang phải chọn lại thiết bị.
- Kênh SPP của vLinker MC+ không dùng được qua Web Bluetooth → dùng kênh BLE.
