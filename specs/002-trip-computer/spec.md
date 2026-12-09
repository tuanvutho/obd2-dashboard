# Spec 002 – Trip computer (quãng đường, nhiên liệu theo chuyến)

- **Trạng thái:** Đã cài đặt, đạt AC bằng demo; chờ thử xe thật (người dùng duyệt 2026-12-09, dùng quyết định mặc định D1–D6)
- **Cập nhật:** 2026-12-09
- **Phụ thuộc:** Spec 001 (kết nối, poller, dashboard)

## Bối cảnh

Hub Vietmap cắm OBD2 cho biết quãng đường, nhiên liệu… của mỗi chuyến sau khi tắt máy. Người dùng muốn app này làm được tương tự.

Xe đã thử (log 2026-12-09, CAN 11/500, clone ELM327 v2.1) hỗ trợ: `010C` vòng tua, `010D` tốc độ, `0110` MAF, `010B` MAP, `010F` nhiệt độ khí nạp, `0131` quãng đường từ lần xoá lỗi, `0121` quãng đường khi đèn lỗi bật, `0142` điện áp ECU. **Không** hỗ trợ `012F` (mức xăng) và `015E` (lưu lượng nhiên liệu).

### Khác biệt với hub Vietmap (người dùng cần biết)

| | Hub Vietmap | App này |
|---|---|---|
| Nguồn điện | Cắm liên tục, tự ghi nền | Chỉ ghi khi trang đang mở và đã kết nối adapter |
| Chuyến không mở app | Vẫn có số liệu | Chỉ có quãng đường (suy từ `0131`), không có nhiên liệu |
| GPS / bản đồ | Có | Không (ngoài phạm vi) |

## User stories

- **US1** – Khi tắt máy, tôi muốn thấy tổng kết chuyến: quãng đường, thời gian, nhiên liệu đã tiêu, mức tiêu hao trung bình, chi phí.
- **US2** – Khi đang chạy, tôi muốn đặt các số liệu chuyến (km, lít, L/100 km tức thời…) lên dashboard như các đồng hồ khác.
- **US3** – Tôi muốn xem lại lịch sử các chuyến và tổng theo ngày/tháng.
- **US4** – Tôi muốn số nhiên liệu sát thực tế, bằng cách hiệu chỉnh theo lần đổ xăng.

## Yêu cầu chức năng

### Ghi chuyến

- **FR-101** Chuyến **bắt đầu** khi đã kết nối ECU và vòng tua > 300 rpm (máy nổ).
- **FR-102** Chuyến **kết thúc** khi một trong các điều kiện sau kéo dài liên tục ≥ 30 s: vòng tua = 0 hoặc không đọc được, ECU trả `NO DATA` / `UNABLE TO CONNECT`, mất kết nối adapter. Thời điểm kết thúc = mẫu hợp lệ cuối cùng (không tính 30 s chờ).
- **FR-103** **Gộp chuyến:** nếu máy nổ lại trong vòng N phút (mặc định 5, cài được; 0 = tắt) sau khi kết thúc thì nối tiếp chuyến cũ (vd dừng đổ xăng, rớt Bluetooth ngắn).
- **FR-104** Người dùng có thể **kết thúc chuyến thủ công** và **bắt đầu chuyến mới thủ công**.
- **FR-105** Chuyến đang ghi được lưu tạm mỗi 10 s; tải lại trang / app bị đóng thì khi mở lại khôi phục được (nếu chưa quá thời gian gộp ở FR-103, ngược lại đóng chuyến tại mẫu cuối).
- **FR-106** Khi tính năng chuyến bật, poller **luôn** đọc bộ thông số nền `rpm`, `speed`, nguồn nhiên liệu (FR-111), dù trang hiện tại không hiển thị chúng – ngoại lệ có chủ đích của FR-022 (spec 001). Bộ nền dùng chung lệnh gộp với các PID đang hiển thị, không gửi trùng.

### Quãng đường

- **FR-107** Quãng đường **trực tiếp** = tích phân tốc độ theo thời gian (hình thang). Khoảng trống giữa hai mẫu > 5 s không được tích phân (đánh dấu "khoảng hở").
- **FR-108** Nếu xe hỗ trợ `0131` ((A·256+B) km): đọc lúc bắt đầu, lúc kết thúc và mỗi 60 s. Quãng đường **cuối chuyến** = hiệu `0131` nếu ≥ 2 km và hợp lệ (không âm, không nhảy > 2× giá trị tích phân + 5 km), ngược lại dùng giá trị tích phân. Lưu cả hai để so sánh.
- **FR-109** `0131` bị xoá về 0 khi xoá mã lỗi và quay vòng ở 65535 → phát hiện và bỏ qua hiệu không hợp lệ.
- **FR-110** Có `0131` thì giữa hai chuyến ghi được (người dùng không mở app), app ghi nhận **"quãng đường không theo dõi"** = hiệu `0131` cuối chuyến trước → đầu chuyến này (để tổng theo tháng không thiếu).

### Nhiên liệu

- **FR-111** Nguồn tính lưu lượng nhiên liệu, theo thứ tự ưu tiên (chọn cái đầu tiên xe hỗ trợ; người dùng có thể ép chọn):
  1. `015E` – lưu lượng nhiên liệu (A·256+B)/20 L/h.
  2. `0110` MAF: L/h = MAF(g/s) × 3600 / (AFR × khối lượng riêng g/L). Xăng: AFR 14,7, 745 g/L. Dầu: AFR 14,5, 832 g/L (dầu đốt nghèo nên chỉ ước lượng thô – cảnh báo trong UI).
  3. Speed-density từ `010B` MAP + `010F` IAT + `010C` RPM + dung tích động cơ + hiệu suất nạp VE (mặc định 0,85): MAF ≈ RPM/120 × MAP/(R·T) × dung tích × VE × 28,97, rồi như (2).
- **FR-112** Nhiên liệu chuyến = tích phân L/h theo thời gian (cùng quy tắc khoảng hở FR-107). Nhân với **hệ số hiệu chỉnh** (mặc định 1,00).
- **FR-113** Khi đổ xăng đầy bình, người dùng nhập số lít thực tế; app so với nhiên liệu đã tính từ lần đổ đầy trước và đề xuất hệ số hiệu chỉnh mới (người dùng bấm áp dụng). Lưu lịch sử đổ xăng.
- **FR-114** Mức tiêu hao **tức thời**: L/100 km khi tốc độ ≥ 5 km/h; L/h khi đứng yên nổ máy. Làm mượt trung bình trượt 3 s.
- **FR-115** Mức tiêu hao **trung bình chuyến** = lít / km × 100 (chỉ hiện khi quãng đường ≥ 0,5 km).
- **FR-116** Chi phí = lít × giá nhiên liệu (VNĐ/L, cài được).

### Số liệu khác trong chuyến

- **FR-117** Thời gian chuyến, thời gian chạy (tốc độ > 0), thời gian nổ máy đứng yên, tốc độ trung bình (theo thời gian chạy), tốc độ tối đa, vòng tua tối đa, nhiên liệu tiêu khi đứng yên.

### Hiển thị

- **FR-120** Thêm các thông số "chuyến" vào danh sách chọn của đồng hồ (dùng mọi kiểu/kích thước như spec 001): quãng đường chuyến (km), nhiên liệu chuyến (L), tiêu hao TB (L/100 km), tiêu hao tức thời (L/100 km), lưu lượng nhiên liệu (L/h), thời gian chuyến, tốc độ TB, chi phí chuyến.
- **FR-121** Khi chuyến kết thúc: hiện **bảng tổng kết** (toàn màn hình, chữ lớn) gồm các số FR-107…117; đóng bằng một chạm.
- **FR-122** Màn hình **Lịch sử chuyến**: danh sách mới nhất trước (ngày giờ, km, lít, L/100 km, chi phí), xem chi tiết, xoá chuyến, tổng theo ngày / tháng (kể cả "quãng đường không theo dõi" FR-110).
- **FR-123** Xuất lịch sử ra CSV.

### Cài đặt

- **FR-130** Bật/tắt ghi chuyến; loại nhiên liệu (xăng/dầu); dung tích động cơ (L, cho FR-111.3); nguồn nhiên liệu (tự động / ép chọn); hệ số hiệu chỉnh; giá nhiên liệu; thời gian gộp chuyến (phút); tự hiện bảng tổng kết.

### Lưu trữ

- **FR-140** Lưu chuyến và lần đổ xăng trong `localStorage` (bọc try/catch), tách khỏi cấu hình dashboard. Giữ tối đa 1000 chuyến gần nhất; báo người dùng khi lưu lỗi. Có trong file xuất/nhập JSON của spec 001.

### Demo

- **FR-150** Demo hỗ trợ `0131` (tăng theo quãng đường xe ảo) và nút "Giả lập tắt máy / nổ máy" để thử kết thúc / gộp chuyến.

## Tiêu chí chấp nhận

- **AC-101** Demo: chạy 2 phút → quãng đường chuyến ≈ tích phân tốc độ của xe ảo (sai lệch < 2 %), nhiên liệu > 0, L/100 km nằm trong khoảng hợp lý (3–30).
- **AC-102** Demo: bấm "Giả lập tắt máy" → sau ~30 s hiện bảng tổng kết; chuyến xuất hiện trong lịch sử.
- **AC-103** Demo: tắt máy rồi nổ lại trong 1 phút → vẫn là một chuyến.
- **AC-104** Tải lại trang giữa chuyến → chuyến tiếp tục, số liệu không về 0.
- **AC-105** Đồng hồ "Quãng đường chuyến" đặt trên trang 2 vẫn tăng khi đang xem trang 1 (FR-106).
- **AC-106** Hệ số hiệu chỉnh: nhập 40 L thực tế khi app tính 36 L → đề xuất hệ số 1,11.
- **AC-107** Xe thật: một chuyến ≥ 10 km → quãng đường theo `0131` và theo tích phân chênh < 5 %. *(chưa kiểm)*
- **AC-108** Xe thật: sau 1–2 lần hiệu chỉnh, lít tính được lệch < 10 % so với lít đổ thực tế. *(chưa kiểm)*
- **AC-109** Các hàm tính (tích phân, L/h từ MAF, speed-density, phát hiện quay vòng `0131`) có trang kiểm thử chạy trong trình duyệt, tất cả đạt.

## Ngoài phạm vi

- Ghi nền khi app đóng / màn hình tắt (trình duyệt không cho phép giữ Bluetooth ở nền).
- GPS, bản đồ lộ trình; đồng bộ đám mây.
- Đọc mức xăng trong bình khi xe không hỗ trợ `012F`.
- Chấm điểm phong cách lái (để spec sau).

## Quyết định mặc định (người dùng yêu cầu code khi chưa trả lời Q1–Q4; mọi giá trị đổi được trong Cài đặt)

- **Q1 → D1** Nhiên liệu: **xăng**. Dung tích động cơ: **1,5 L** (chỉ dùng cho speed-density; xe đã thử có MAF nên không ảnh hưởng). Người dùng trả lời sau (2026-12-09): xe **Toyota Innova 2017, 2,0 L xăng** → người dùng tự đặt 2,0 trong Cài đặt; mặc định chung giữ 1,5 L.
- **Q2 → D2** Giá nhiên liệu: **20.000 đ/L**.
- **Q3 → D3** Gộp chuyến: **5 phút**.
- **Q4 → D4** Bảng tổng kết **tự hiện** khi chuyến kết thúc (có thể tắt: FR-130 thêm "Tự hiện tổng kết").
- **D5** Mức tiêu hao trung bình tính bằng *lít / quãng đường tích phân* (cùng tập mẫu, không lệch khi có khoảng hở); quãng đường hiển thị dùng FR-108.
- **D6** Tiêu hao tức thời (L/100 km) để trống khi < 5 km/h; khi đó xem đồng hồ "Lưu lượng nhiên liệu (L/h)".
