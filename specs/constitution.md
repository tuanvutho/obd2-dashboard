# Constitution – OBD2 Dashboard

Các nguyên tắc không được vi phạm. Spec, plan hay task nào mâu thuẫn với file này thì sửa file này trước (và ghi lý do), rồi mới làm.

## 1. Quy trình (Spec-Driven Development)

1. **Spec trước, code sau.** Mọi tính năng / thay đổi hành vi phải có trong `specs/NNN-ten/spec.md` (yêu cầu, có mã `FR-xxx`, tiêu chí chấp nhận `AC-xxx`) trước khi viết code.
2. **Plan** (`plan.md`) mô tả *cách làm*: module nào, giao diện nào, đánh đổi gì. Spec không nói tới công nghệ; plan thì có.
3. **Tasks** (`tasks.md`) chia plan thành việc nhỏ, mỗi task ghi FR nó phục vụ và trạng thái `[ ]` / `[x]`.
4. Sửa code xong → đánh dấu task, cập nhật spec/plan nếu hiểu biết thay đổi. **Spec luôn phản ánh đúng code đang chạy.**
5. Tính năng mới lớn → thư mục mới `specs/NNN-ten/` (đánh số tăng dần). Sửa nhỏ → cập nhật spec hiện có + thêm task.

## 2. Kiến trúc

1. **Ba lớp tách biệt:** `transport` (BLE / Serial / WiFi / demo) → `obd` (ELM327, PID, poller) → `ui`. Lớp dưới **không** được import lớp trên; lớp `obd` và `transport` **không** đụng DOM.
2. Lớp `obd` phải port được 1-1 sang Swift/Kotlin: logic thuần, không phụ thuộc thư viện ngoài.
3. Thêm kiểu kết nối mới = viết một class theo hợp đồng trong `specs/001-obd-dashboard/contracts/transport.md`, không sửa lớp `obd`.

## 3. Ràng buộc kỹ thuật

1. **Không build step, không dependency npm.** HTML + CSS + JS module thuần, mở được bằng bất kỳ static server nào và GitHub Pages.
2. Chạy được trên **Chrome Android** và **Bluefy (iPadOS)**. Không dùng API chỉ có trên desktop mà không có feature-detect.
3. Web Bluetooth chỉ chạy trên **https hoặc localhost**.
4. Mọi truy cập `localStorage` bọc `try/catch`. Cấu hình nạp vào luôn qua `sanitizeConfig`.
5. UI tiếng Việt, giao diện tối.

## 4. An toàn khi lái xe

1. Chỉ **đọc** dữ liệu (Mode 01 + lệnh AT/ST thông tin). Không gửi lệnh ghi/xoá lỗi/điều khiển ECU khi chưa có spec riêng nêu rõ rủi ro.
2. Dashboard phải đọc được trong một cái liếc: chữ lớn, tương phản cao, cảnh báo bằng màu + chuyển động.

## 5. Kiểm thử

1. Chế độ demo phải đi qua **đúng** lớp ELM327 + poller thật (demo giả lập adapter, không giả lập giá trị trực tiếp).
2. Trước khi đánh dấu xong task, chạy demo trên trình duyệt: không có lỗi console, chẩn đoán hiển thị Hz > 0.
