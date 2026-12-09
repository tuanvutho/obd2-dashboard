# Hướng dẫn cho AI agent / người tiếp quản

Dự án này phát triển theo **Spec-Driven Development**. Trước khi sửa bất cứ gì:

1. Đọc `specs/constitution.md` – nguyên tắc bắt buộc (kiến trúc 3 lớp, không build step, chỉ đọc dữ liệu xe…).
2. Đọc spec liên quan trong `specs/NNN-*/`: `spec.md` (yêu cầu FR/AC) → `plan.md` (kiến trúc) → `contracts/` → `tasks.md` (trạng thái).

## Quy trình mỗi thay đổi

1. **Spec:** thêm/sửa yêu cầu trong `spec.md` (mã `FR-xxx`, tiêu chí `AC-xx`). Tính năng lớn → tạo `specs/NNN-ten/` mới, chép cấu trúc của `001`.
2. **Plan:** ghi cách làm, module bị ảnh hưởng, đánh đổi vào `plan.md`.
3. **Tasks:** thêm task `[ ]` vào `tasks.md`, ghi FR liên quan.
4. **Code:** làm theo task; giữ đúng chiều phụ thuộc `ui → obd → transport → core`.
5. **Kiểm:** chạy `python -m http.server 8080`, mở `http://localhost:8080/?demo`; không lỗi console, màn hình chẩn đoán có Hz > 0. Kiểm các AC liên quan.
6. **Đóng:** đánh dấu task `[x]` (hoặc `[~]` nếu chưa thử thiết bị thật), cập nhật spec/plan cho khớp code.

## Lưu ý nhanh

- UI và tài liệu bằng tiếng Việt.
- Không thêm dependency npm hay bước build.
- Lớp `js/obd` và `js/transport` không được đụng DOM (để port sang Swift/Kotlin).
- Demo (`js/transport/demo-transport.js`) giả lập adapter ELM327 – khi thêm PID mới, thêm cả vào giả lập.
