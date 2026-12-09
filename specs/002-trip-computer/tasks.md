# Tasks 002

Ký hiệu: `[x]` xong · `[ ]` chưa · `[~]` xong code, chưa kiểm trên xe thật. Cài đặt 2026-12-09 với quyết định mặc định D1–D6 (spec.md).

## Giai đoạn 1 – Hàm thuần + kiểm thử

- [x] T101 `js/obd/fuel.js`: L/h từ 015E / MAF / speed-density, hằng số xăng/dầu (FR-111)
- [x] T102 `js/obd/trip.js`: TripRecorder – máy trạng thái, tích phân, khoảng hở, gộp chuyến, xử lý `0131` (FR-101…110, FR-112, FR-114, FR-115, FR-117)
- [x] T103 `tests/index.html`: 32 kiểm thử T101, T102 với đồng hồ giả (AC-109)

## Giai đoạn 2 – Nối vào phiên OBD

- [x] T104 `pids.js`: thêm `0131`, `015E`, các thông số `calc` trip_* (FR-120)
- [x] T105 `obd-session.js`: sự kiện `sample`, `setBackground()` (PID nền ≥ 2 Hz), `requestOnce()` (FR-106, FR-108)
- [x] T106 `trip-store.js`: lưu chuyến, chuyến đang ghi mỗi 10 s + khi ẩn trang, lần đổ xăng, giới hạn 1000 (FR-105, FR-140)
- [x] T107 Demo: bộ đếm km `0131`, giả lập tắt/nổ máy, MAF thực tế hơn (speed-density 1,5 L) (FR-150)

## Giai đoạn 3 – Giao diện

- [x] T108 Bảng tổng kết chuyến, tự hiện khi chuyến ≥ 1 phút kết thúc (FR-121, D4)
- [x] T109 Màn hình Chuyến đi (nút 🛣): chuyến hiện tại, tổng hôm nay/tháng/tất cả, lịch sử, xoá, xuất CSV (FR-122, FR-123)
- [x] T110 Nhập lần đổ xăng + đề xuất hệ số hiệu chỉnh (FR-113)
- [x] T111 Cài đặt chuyến (FR-130); thêm trips/fuelups vào xuất/nhập JSON (FR-140)
- [x] T112 Kết thúc / bắt đầu chuyến thủ công (FR-104)
- [x] T113 Cấu hình cũ được thêm trang "Chuyến" đúng một lần (`settings.tripPageAdded`)

## Kiểm thử chấp nhận

- [x] AC-101 … AC-106, AC-109 bằng demo (2026-12-09): ghi chuyến, tắt máy 30 s → tổng kết tự hiện, khôi phục sau tải lại trang + gộp, kết thúc thủ công → lịch sử, đổ xăng 20 L app / 22 L thực tế → hệ số 1,10; 32/32 kiểm thử đạt
- [ ] AC-107, AC-108 trên xe thật
