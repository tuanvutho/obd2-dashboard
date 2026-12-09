# Bàn giao – làm tiếp ở máy khác

> Cập nhật 2026-12-09. Agent mới: đọc `AGENTS.md` → file này → spec liên quan, rồi hỏi người dùng muốn làm việc nào trước. Trả lời bằng tiếng Việt.

## Bối cảnh

- Xe: **Toyota Innova 2017, xăng 2.0 L**. Trong Cài đặt app nên đặt dung tích động cơ = 2.0 (mặc định đang 1.5).
- Adapter: ELM327 clone "v2.1" BLE (service FFF0), chạy được. Sắp có **vLinker MC+**.
- Thiết bị: Android Chrome và iPad qua **Bluefy** (cả hai chạy tốt).
- Đã thử xe thật: tốc độ và vòng tua khớp đồng hồ xe (AC-06 đạt), khớp hơn vài app thương mại.
- Bản chạy thật: https://tuanvutho.github.io/obd2-dashboard/ (GitHub Pages, repo public, nhánh `main`).
- Git: chỉ dùng danh tính cá nhân cấu hình trong repo (`tuanvutho`, email noreply). Không đăng nhập hay dùng tài khoản GitHub công ty. Không commit `.claude/`.

## Đã xong gần đây

- **Spec 001:** FR-024 không đánh dấu PID là "không hỗ trợ" khi bitmask xác nhận có hỗ trợ mà chỉ trả NO DATA. Multi-PID thích ứng được lưu trong `settings.adapterCaps`.
- **Spec 002 – trip computer:** đã code và kiểm trong demo (T101–T113). Còn chờ thử trên xe thật cho AC-107 và AC-108. Test: `tests/index.html` (32 test pass).

## Việc đang dở / chờ quyết định

1. **Kiểu mặt đồng hồ (theme):** bản xem trước ở `preview/themes.html`, mở bằng `http://localhost:8080/preview/themes.html`.
   - Có 4 kiểu: Thể thao (hiện tại), Sang trọng (viền champagne, số serif nghiêng, kim phát sáng), Cổ điển (kim cam, vạch đỏ), Tối giản (chỉ cung và số lớn).
   - Người dùng chưa chọn. Khi chốt thì viết spec mới (tuỳ chọn theme trong Cài đặt).
   - Chỉ làm kiểu "lấy cảm hứng", **không** sao chép thiết kế hay logo của hãng xe.
2. **Spec 005 – ghi lộ trình GPS:** mới đề xuất, chờ người dùng đồng ý.
   - Dùng Geolocation API, ghi điểm có thời gian kèm tốc độ.
   - Xuất **GPX** (Google My Maps / Google Earth, và công cụ vẽ bản đồ lên video như Garmin VIRB Edit, Telemetry Overlay, DashWare) và **CSV**.
   - Gắn với chuyến đi của spec 002.
3. Người dùng nói còn đang nghĩ thêm tính năng. Backlog trong `specs/001-obd-dashboard/tasks.md`: 003 đọc/xoá DTC, 004 log và đồ thị, app native để sau.

## Cần thử trên xe / thiết bị thật

- AC-107, AC-108 (spec 002): quãng đường và nhiên liệu so với thực tế, hiệu chỉnh khi đổ xăng.
- AC-07: vLinker MC+ qua BLE.
- AC-08: tự kết nối lại khi tắt/bật adapter.
- T34: log có phản hồi không do app hỏi (`41100161`, `410578`, `41046A`…), nghi có thiết bị OBD khác trên bus.
