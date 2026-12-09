# Tasks 002

Ký hiệu: `[x]` xong · `[ ]` chưa · `[~]` xong code, chưa kiểm trên xe thật. **Chưa bắt đầu – chờ duyệt spec và trả lời Q1–Q4.**

## Giai đoạn 1 – Hàm thuần + kiểm thử

- [ ] T101 `js/obd/fuel.js`: L/h từ 015E / MAF / speed-density, hằng số xăng/dầu (FR-111)
- [ ] T102 `js/obd/trip.js`: TripRecorder – máy trạng thái, tích phân, khoảng hở, gộp chuyến, xử lý `0131` (FR-101…110, FR-112, FR-114, FR-115, FR-117)
- [ ] T103 `tests/index.html`: kiểm thử T101, T102 với dữ liệu mẫu (AC-109)

## Giai đoạn 2 – Nối vào phiên OBD

- [ ] T104 `pids.js`: thêm `0131`, `015E`, các thông số `calc` trip_* (FR-120)
- [ ] T105 `obd-session.js`: sự kiện `sample`, `setBackground()`, `requestOnce()` (FR-106, FR-108)
- [ ] T106 `trip-store.js`: lưu chuyến, chuyến đang ghi mỗi 10 s, lần đổ xăng, giới hạn 1000 (FR-105, FR-140)
- [ ] T107 Demo: bộ đếm km `0131`, giả lập tắt/nổ máy (FR-150)

## Giai đoạn 3 – Giao diện

- [ ] T108 Bảng tổng kết chuyến (FR-121)
- [ ] T109 Màn hình lịch sử chuyến, tổng ngày/tháng, xoá, xuất CSV (FR-122, FR-123)
- [ ] T110 Nhập lần đổ xăng + đề xuất hệ số hiệu chỉnh (FR-113)
- [ ] T111 Cài đặt chuyến (FR-130); thêm trips/fuelups vào xuất/nhập JSON (FR-140)
- [ ] T112 Kết thúc / bắt đầu chuyến thủ công (FR-104)

## Kiểm thử chấp nhận

- [ ] AC-101 … AC-106, AC-109 bằng demo
- [ ] AC-107, AC-108 trên xe thật
