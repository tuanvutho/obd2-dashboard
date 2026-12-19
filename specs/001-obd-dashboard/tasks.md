# Tasks 001

Ký hiệu: `[x]` xong · `[ ]` chưa · `[~]` xong code, chưa kiểm trên thiết bị thật. Mỗi task ghi FR liên quan.

## Giai đoạn 1 – Demo + dashboard tùy biến

- [x] T01 Emitter, sleep, withTimeout – `js/core/events.js`
- [x] T02 Bảng PID + công thức + bitmask hỗ trợ (FR-020, FR-023) – `js/obd/pids.js`
- [x] T03 Cấu hình mặc định, sanitize, load/save có try/catch (FR-034) – `js/core/storage.js`
- [x] T04 Demo transport giả lập ELM327 + xe CAN, phản hồi nhiều frame, cắt gói 20 byte (FR-050) – `js/transport/demo-transport.js`
- [x] T05 Đồng hồ kim / thanh / số, vùng cảnh báo (FR-030, FR-036) – `js/ui/gauges.js`
- [x] T06 Lưới tự co giãn, nhiều trang, vuốt, chế độ sửa, sắp xếp, nội suy (FR-031…033, FR-035, FR-037, FR-040) – `js/ui/dashboard.js`
- [x] T07 Hộp thoại sửa đồng hồ (FR-031) – `js/ui/editor.js`
- [x] T08 Gương HUD, Wake Lock, thanh trên tự ẩn, toàn màn hình (FR-038, FR-039, FR-041) – `js/main.js`, `css/app.css`
- [x] T09 Xuất / nhập / khôi phục cấu hình (FR-034)
- [x] T10 Mở demo bằng `?demo` (FR-051)

## Giai đoạn 2 – Web Bluetooth + ELM327 + chẩn đoán

- [x] T11 Hợp đồng transport (FR-006) – `js/transport/transport.js`, `contracts/transport.md`
- [~] T12 BLE: optionalServices, UUID tùy chỉnh, tự dò characteristic, ghi theo phần, kiểu ghi auto (FR-001…003)
- [~] T13 BLE: kết nối lại bằng watchAdvertisements + getDevices (FR-004, FR-005)
- [~] T14 Web Serial thử nghiệm (FR-007)
- [x] T15 Elm327: hàng đợi, chờ `>`, drain sau timeout, phân loại lỗi, tách nhiều frame (FR-010…012, FR-027)
- [x] T16 ObdSession: khởi tạo, chờ ECU, dò PID hỗ trợ, poller nhanh/chậm, chỉ trang hiện tại (FR-013, FR-021…024)
- [x] T17 Gộp PID + hậu tố số phản hồi, tự tắt khi lỗi (FR-025, FR-026)
- [x] T18 Dò lại ECU sau 10 lỗi liên tiếp (FR-028)
- [x] T19 Tự kết nối lại với lùi dần + đếm rớt (FR-004, FR-062)
- [x] T20 Màn hình chẩn đoán: thẻ số liệu, bảng độ trễ, log, lệnh tay, PID hỗ trợ (FR-060…062, FR-064)
- [~] T21 Nhận diện adapter ATI / AT@1 / STI / STDI / ATIB 15 (FR-063) – cần đối chiếu với adapter thật

## Giai đoạn 3 – Chạy & triển khai

- [x] T22 PWA manifest, icon, service worker (FR-071)
- [x] T23 README: chạy local, deploy GitHub Pages, mở trên Android / Bluefy (FR-070)

## Sửa sau lần thử xe đầu tiên (2026-12-09, ELM327 clone v2.1, CAN 11/500)

Hiện tượng: khởi tạo OK, gộp PID qua phép thử, nhưng mỗi vòng có 1 timeout (60 vòng / 60 timeout / 302 s), độ trễ TB 265 ms; sau đó rớt BLE và kết nối lại thất bại ≥ 4 lần.

- [x] T24 Bảng độ trễ ghi cả timeout theo từng lệnh (FR-061)
- [x] T25 Hạ cấp khi timeout: hậu tố → gộp PID → bỏ thông số (FR-029)
- [~] T26 Ngắt GATT cũ trước khi kết nối lại (FR-004)
- [x] T27 Đọc log thật: `010C0D0511` (4 PID) luôn timeout, `010C0D05` (3 PID) OK; dò lại ECU bật lại gộp PID → lặp vô hạn; ATIB15/ATIB10 đều trả `KBusBaud=10400 OK`; BLE rớt khi tắt máy (12,5 V)

## Sửa sau log lần 2

- [x] T28 maxPids thích nghi: thử 6→4→3→2 lúc khởi tạo, giảm dần khi chạy (FR-025)
- [x] T29 Giữ điều đã học qua lần dò lại ECU; lưu theo adapter trong `settings.adapterCaps` (FR-025a)
- [x] T30 Timeout 1,2 s cho lệnh poll (FR-065)
- [x] T31 Nhận xét ATIB 15: phản hồi khác `OK` chuẩn → clone (FR-063)
- [x] T32 Thử lại trên xe với clone v2.1: đọc được RPM/tốc độ/nước mát/bướm ga/điện áp, maxPids = 3, ~135 ms/lệnh, không timeout (log 05:32 UTC)
- [x] T33 NO DATA không loại PID mà bitmask xác nhận hỗ trợ (FR-024)
- [x] T35 Thang tốc độ mặc định 0–200, tự chuyển cấu hình cũ max 220 → 200 (FR-042) – `js/obd/pids.js`, `js/core/storage.js`
- [x] T36 Mặt đồng hồ kim kiểu Thể thao theo bản xem trước (FR-043) – `js/ui/gauges.js`, `css/app.css`
- [~] T37 Nghe bus trong màn hình chẩn đoán: `Elm327.monitor`, `ObdSession.listenBus`, `bus-monitor.js` + test, giả lập HUD trong demo, nút + bảng kết quả (FR-066)
  - Thử xe 2026-12-09 (clone v2.1): nút trả `NO DATA` sau 0,2 s ở cả hai chế độ; gõ tay `ATAR` + `ATMA` thì TIMEOUT 8 s (= nghe liên tục). → bỏ `ATCF/ATCM`, lọc bằng phần mềm, thang lùi cấu hình.
  - Thử lần 2: cấu hình 1 và 2 đều `SEARCHING...` → trả lời `0100` → dừng sau 0,4 s (clone dò lại giao thức thay vì nghe). Logic cũ coi 1 gói là thành công nên không thử cấu hình 3–4 → sửa: tự dừng < 1,5 s luôn là dừng sớm.
  - Thử lần 3 (gõ tay `ATMA`, cấu hình mặc định ATH0): TIMEOUT 8 s, **không nhận dòng nào** dù HUD đang hỏi ~1 lần/s. **Kết luận: clone ELM327 "v2.1" không nghe bus được.** App giờ tự kết luận điều này. Còn chờ thử với vLinker MC+ (AC-07).
- [x] T38 Khung kết quả lệnh gõ tay dưới ô gửi lệnh thô (FR-064) – log chạy liên tục nên không đọc kịp
- [x] T39 Lệnh TIMEOUT vẫn giữ các dòng đã nhận (`partial`), hiện trong khung lệnh gõ tay (FR-064)
- [~] T40 Hạ cấp tạm không lưu vĩnh viễn; NO DATA của lệnh gộp với PID đã xác nhận không hạ cấp; bỏ bản caps cũ để dò lại (FR-025a, FR-029) – người dùng thấy đồng hồ chậm, trễ dần (2026-12-13)
- [~] T41 Phản hồi lạ không làm hạ cấp, khớp lại khi lệch nhịp, tự khôi phục sau hạ cấp tạm, parser không nhận nhầm `0x41`, bước thử gộp thử lại 3 lần và bỏ bản caps v2 (FR-025a, FR-027, FR-029, FR-067) – người dùng báo trễ và tốc độ sai (2026-12-19); giả lập: HUD chen 2 lần liền làm trễ TB ~215 → ~385 ms, có từ trước Nghe bus; chờ thử xe
- [ ] T34 Làm rõ phản hồi "lạ" trong log (`41100161` MAF, `410578`, `41046A`… dù app không hỏi) – nghi có thiết bị OBD khác cùng hỏi trên bus

## Kiểm thử chấp nhận

- [x] AC-01, AC-02, AC-03, AC-04, AC-05 – đã chạy trong trình duyệt (demo) ngày 2026-12-09
- [x] AC-06 ELM327 clone BLE trên xe thật – 2026-12-09, clone "ELM327 v2.1" (OBDII, FFF0), CAN 11/500: tốc độ và vòng tua khớp đồng hồ xe khi chạy thử; người dùng đánh giá phản hồi tốt hơn vài app đã cài
- [ ] AC-07 vLinker MC+ (BLE)
- [ ] AC-08 Tự kết nối lại khi tắt/bật adapter thật
- [x] AC-09 Bluefy trên iPad – 2026-12-09, người dùng xác nhận chạy được (iPhone dùng cùng cách, chưa thử)

## Việc tiếp theo (ứng viên cho spec mới)

- [~] 002 – Trip computer: quãng đường, nhiên liệu, lịch sử chuyến → `specs/002-trip-computer/` (xong code + demo, chờ thử xe thật)
- [x] Kiểu mặt đồng hồ – 2026-12-09 người dùng chọn "Thể thao" trong `preview/themes.html`, áp vào app (FR-043, T36); không làm tuỳ chọn theme
- [ ] 003 – Đọc / xoá mã lỗi (Mode 03/04) – cần mục rủi ro theo constitution 4.1
- [ ] 004 – Ghi log chi tiết + đồ thị theo thời gian
- [ ] (để sau, khi tính năng ổn định) – App native: ưu tiên Android bọc bằng Capacitor (ghi chuyến nền, tự kết nối khi lên xe); iOS cần Apple Developer 99 USD/năm. Cần sửa constitution (bước build riêng cho thư mục app). Ghi nhận 2026-12-09.
