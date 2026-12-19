# Spec 001 – OBD2 Dashboard tùy biến

- **Trạng thái:** Đã cài đặt (v1), chưa thử trên xe thật
- **Cập nhật:** 2026-12-09

## Bối cảnh

Người dùng muốn tự làm web app dashboard OBD2 tùy biến để thay các app trả phí.

**Phần cứng**
- Đang có: adapter ELM327 clone giá rẻ, Bluetooth LE 4.0.
- Sắp có: Vgate vLinker MC+ (BT3.0 + BLE4.0, lệnh ELM327/ELM329 và STN). Kênh BLE tên "vLinker MC-IOS"; kênh Bluetooth thường "vLinker MC-Android" (PIN 1234).
- Thiết bị chạy: điện thoại Android (Chrome) trước, sau đó iPad (trình duyệt Bluefy). Chưa có tài khoản Apple Developer → chưa làm app iOS native.

## User stories

- **US1** – Là tài xế, tôi muốn xem vòng tua, tốc độ, nhiệt độ… trên điện thoại gắn trong xe, cập nhật mượt.
- **US2** – Tôi muốn tự chọn thông số, kiểu đồng hồ, màu, ngưỡng cảnh báo, sắp xếp thành nhiều trang.
- **US3** – Tôi muốn thử giao diện khi không có xe (demo).
- **US4** – Tôi muốn biết adapter của mình nhanh/chậm, rớt bao nhiêu lần, là clone hay hàng xịn.
- **US5** – Tôi muốn app tự kết nối lại khi Bluetooth chập chờn.
- **US6** – Sau này tôi muốn thêm kiểu kết nối khác hoặc port sang app native mà không viết lại từ đầu.

## Yêu cầu chức năng

### Kết nối (US1, US5, US6)

- **FR-001** Kết nối adapter qua Web Bluetooth (BLE). `optionalServices` phải gồm: `0xFFF0` (notify FFF1 / write FFF2), `0xFFE0` (FFE1), `0x18F0` (2AF0 / 2AF1), `e7810a71-73ae-499d-8c15-faa9aef0c3f2` (Vgate/vLinker) và các UUID tùy chỉnh người dùng nhập.
- **FR-002** Tự dò characteristic có notify (hoặc indicate) và có write (hoặc write-without-response). Ưu tiên cặp đã biết của từng service.
- **FR-003** Dữ liệu dài hơn kích thước gói (mặc định 20 byte) được ghi thành nhiều phần.
- **FR-004** Khi mất kết nối ngoài ý muốn: tự thử kết nối lại (lùi dần 1 → 2 → 4 → 8 → 10 s), rồi khởi tạo lại ELM327. Đếm số lần rớt. Trước mỗi lần thử BLE, chủ động ngắt GATT cũ (Android có thể giữ trạng thái kết nối "treo").
- **FR-005** Khi mở lại trang: nếu trình duyệt có `navigator.bluetooth.getDevices()` thì tự kết nối lại thiết bị dùng lần trước, không cần chọn lại.
- **FR-006** Transport tách khỏi lớp OBD và UI (BLE / Web Serial / WiFi sau này / demo).
- **FR-007** (thử nghiệm) Web Serial cho Bluetooth thường (SPP) / USB, chỉ hiện khi trình duyệt hỗ trợ.

### ELM327 (US1)

- **FR-010** Khởi tạo theo thứ tự: `ATZ`, `ATE0`, `ATL0`, `ATS0`, `ATH0`, `ATSP0`, rồi `0100` với timeout dài (≥ 10 s) vì có thể hiện `SEARCHING...`.
- **FR-011** Mỗi lệnh chờ dấu nhắc `>`; lệnh được xếp hàng, không gửi chồng.
- **FR-012** Nhận diện và xử lý các phản hồi: `NO DATA`, `STOPPED`, `UNABLE TO CONNECT`, `?`, cùng `CAN ERROR`, `BUS INIT … ERROR`, `BUFFER FULL`, và timeout.
- **FR-013** Nếu `0100` thất bại (chưa bật chìa khoá) → báo trạng thái "chưa thấy ECU", thử lại mỗi 5 s, trong lúc chờ vẫn đọc `ATRV`.

### Đọc PID (US1)

- **FR-020** Hỗ trợ các thông số:

| Key | Lệnh | Công thức | Đơn vị | Nhanh? |
|---|---|---|---|---|
| rpm | 010C | (A·256+B)/4 | rpm | ✔ |
| speed | 010D | A | km/h | ✔ |
| coolant | 0105 | A−40 | °C | |
| throttle | 0111 | A·100/255 | % | |
| load | 0104 | A·100/255 | % | |
| iat | 010F | A−40 | °C | |
| map | 010B | A | kPa | |
| maf | 0110 | (A·256+B)/100 | g/s | |
| ecuv | 0142 | (A·256+B)/1000 | V | |
| vbat | ATRV | số trong chuỗi "12.6V" | V | |
| fuel | 012F | A·100/255 | % | |

- **FR-021** PID nhanh đọc mỗi vòng; PID chậm đọc theo chu kỳ cài được (mặc định 1000 ms), cái lâu chưa đọc nhất được ưu tiên.
- **FR-022** Chỉ đọc thông số có trên **trang đang hiển thị** (ngoại lệ: bộ PID nền của trip computer, spec 002 FR-106).
- **FR-023** Đọc `0100`, rồi `0120` / `0140` nếu bit tương ứng bật, để biết xe hỗ trợ PID nào; thông số không hỗ trợ thì không đọc và hiện "Xe không hỗ trợ".
- **FR-024** PID trả `NO DATA` 3 lần liên tiếp → coi như không hỗ trợ, **trừ khi** bitmask `0100/0120/0140` xác nhận xe hỗ trợ PID đó (khi đó `NO DATA` chỉ là lỗi tạm, vd bus có thiết bị khác cùng hỏi – log 2026-12-09 thấy `01111` thỉnh thoảng `NO DATA` 2 lần liền dù xe hỗ trợ `0111`).
- **FR-025** Nếu xe dùng CAN (ATDPN 6–C): gộp nhiều PID mỗi lệnh (vd `010C0D`). Số PID tối đa mỗi lệnh (**maxPids**, trần 6) do adapter quyết định:
  - Lúc khởi tạo, thử lần lượt gộp 6 → 4 → 3 → 2 PID xe hỗ trợ (timeout ngắn 1 s), lấy mức lớn nhất trả đủ dữ liệu; không mức nào được → tắt gộp.
  - Khi đang chạy, lệnh gộp N PID lỗi/timeout 2 lần → maxPids = N − 1; maxPids < 2 → tắt gộp.
  - Adapter trả `?` cho lệnh gộp → tắt gộp ngay.
  - *Ví dụ thật:* clone ELM327 v2.1 trên xe CAN 11/500 trả đúng `010C0D05` (3 PID, 2 frame) nhưng treo với `010C0D0511` (4 PID).
- **FR-025a** Những gì đã học về adapter (maxPids, có hỗ trợ hậu tố hay không) **không bị reset** khi dò lại ECU (FR-028), chỉ reset khi người dùng kết nối phiên mới. Kết quả được lưu theo adapter (tên thiết bị + chuỗi ATI) trong cấu hình, lần sau dùng luôn, bỏ qua bước thử gộp. **Chỉ lưu điều chắc chắn**: kết quả bước thử gộp lúc kết nối, và lệnh bị adapter trả `?` (không hiểu). Hạ cấp do timeout / `NO DATA` / phản hồi không tách được chỉ có hiệu lực trong phiên đó (có thể là lỗi tạm, vd thiết bị khác cùng hỏi trên bus – người dùng thấy đồng hồ chậm dần qua nhiều ngày, 2026-12-13). Bước thử gộp gặp thiếu dữ liệu / `NO DATA` thì thử lại mỗi mức tới 3 lần trước khi kết luận (HUD có thể chen đúng lúc dò). Bản lưu có số phiên bản (`v: 3`); bản số khác bị bỏ qua để dò lại một lần.
- **FR-026** Thêm hậu tố số phản hồi (vd `010C1`) khi chắc chắn phản hồi vừa 1 frame CAN (≤ 7 byte); tự tắt nếu adapter trả `?`.
- **FR-027** Tách được phản hồi nhiều frame CAN dạng `00E` / `0: …` / `1: …`, kể cả khi có dòng trả lời cho thiết bị khác chen giữa. Thông điệp phải bắt đầu bằng `41`; không dò `41` ở giữa (có thể là dữ liệu, vd 65 km/h = `0x41`).
- **FR-028** 10 lệnh lỗi liên tiếp → dò lại kết nối ECU (vd tắt máy rồi nổ lại).
- **FR-029** Tự hạ cấp khi **timeout** (clone "khai" hỗ trợ nhưng treo): lệnh có hậu tố số phản hồi timeout 2 lần → tắt hậu tố; lệnh gộp PID timeout 2 lần → giảm maxPids (FR-025); một thông số đọc riêng timeout 3 lần liên tiếp → coi như không hỗ trợ. Các hạ cấp này chỉ trong phiên (FR-025a). Lệnh gộp trả `NO DATA` mà mọi PID trong lệnh đều được bitmask xác nhận hỗ trợ thì **không** hạ cấp (lỗi tạm như FR-024). Mỗi lần hạ cấp ghi lý do vào log, ghi rõ "chỉ phiên này" hay "đã lưu". Hạ cấp maxPids / hậu tố tạm tự thử lại mức đã lưu sau 30 s, mỗi lần hỏng tiếp thì gấp đôi (tối đa 8 phút).
- **FR-067** Phản hồi chứa PID app không hỏi (câu trả lời cho thiết bị khác như HUD, hoặc lệch nhịp lệnh/phản hồi): không hạ cấp, vòng sau đọc lại ngay, đếm vào "phản hồi lạ" ở màn hình chẩn đoán. Nếu phản hồi đúng bằng câu trả lời của lệnh liền trước → chờ tối đa 300 ms để bỏ phản hồi thừa, khớp lại cặp lệnh/phản hồi.

### Dashboard (US1, US2)

- **FR-030** Kiểu đồng hồ: kim tròn, thanh ngang, số.
- **FR-031** Tùy chỉnh mỗi đồng hồ: thông số, kiểu, kích thước (2×1, 2×2, 3×3, 4×4, 4×2, hết chiều ngang), nhãn, màu, số chữ số thập phân, min, max, ngưỡng cảnh báo cao (≥) và thấp (≤).
- **FR-032** Nhiều trang: thêm, đổi tên, xoá, đổi thứ tự; chuyển trang bằng tab hoặc vuốt ngang.
- **FR-033** Sắp xếp đồng hồ trong trang (lên trước / ra sau).
- **FR-034** Lưu toàn bộ cấu hình vào `localStorage` (bọc try/catch, báo nếu lưu lỗi); xuất / nhập file JSON; khôi phục mặc định.
- **FR-035** Kim / số chạy mượt bằng nội suy (hằng số thời gian cài được, mặc định 120 ms).
- **FR-036** Cảnh báo: vượt ngưỡng cao → viền đỏ nhấp nháy, dưới ngưỡng thấp → viền vàng; vùng cảnh báo vẽ trên mặt đồng hồ.
- **FR-037** Giá trị cũ hơn 5 s hiển thị mờ.
- **FR-038** Chế độ gương HUD (lật ngang toàn dashboard).
- **FR-039** Giữ màn hình sáng bằng Wake Lock API, xin lại khi tab hiện lại.
- **FR-040** Giao diện tối; lưới tự co giãn theo chiều ngang/dọc và màn hình iPad; tôn trọng safe-area.
- **FR-041** Thanh trên tự ẩn sau 4 s khi đang chạy (chạm để hiện); có nút toàn màn hình nếu trình duyệt hỗ trợ.
- **FR-043** Mặt đồng hồ kim kiểu "Thể thao" (người dùng chọn 2026-12-09 từ `preview/themes.html`): mặt tròn kín có viền mảnh; cung nền xám quét 270°, cung giá trị màu của đồng hồ chạy từ min tới giá trị; vạch chính dài + 3 vạch phụ mỗi khoảng, nằm đè lên cung; số thang đậm bên trong; tên đồng hồ viết hoa ở nửa trên mặt; số giá trị lớn dưới tâm, đơn vị bên dưới (thang ×1000 ghi kèm đơn vị, vd `×1000 rpm`); kim mảnh đầu tròn từ tâm ra cung, tâm kim cùng màu. Màu vẫn theo từng đồng hồ (FR-031). Vùng cảnh báo (FR-036) vẽ thành dải mảnh ở mép ngoài, sát viền. Khi chưa có giá trị, cung giá trị ẩn hẳn (không để lại chấm tròn).
- **FR-042** Thang tốc độ mặc định 0–200 km/h (trước đây 0–220). Cấu hình đã lưu có đồng hồ tốc độ với max = 220 (mặc định cũ, người dùng chưa sửa) được tự chuyển sang 200 khi nạp; max do người dùng tự đặt khác 220 thì giữ nguyên.

### Demo (US3)

- **FR-050** Chế độ demo giả lập một adapter ELM327 nối xe CAN ảo (chu kỳ lái 40 s), đi qua đúng lớp ELM327 + poller thật, có độ trễ và gói dữ liệu bị cắt giống BLE.
- **FR-051** Mở demo nhanh bằng URL `?demo`.

### Chẩn đoán (US4)

- **FR-060** Log lệnh / phản hồi thô (có thời gian, độ trễ), tạm dừng, lọc chỉ lỗi, sao chép, xoá.
- **FR-061** Số liệu: tần số vòng đọc (Hz), giá trị/giây, lệnh/giây, độ trễ trung bình & gần nhất, bảng độ trễ theo từng lệnh (gần nhất / TB / min / max / số lần / lỗi); lỗi gồm cả timeout để biết lệnh nào bị treo.
- **FR-062** Đếm số lần rớt kết nối và số lần kết nối lại thành công, timeout, NO DATA, lỗi.
- **FR-063** Nút "Nhận diện adapter": gửi `ATI`, `AT@1`, `STI`, `STDI`, `ATDP`, `ATRV`, `ATIB 15` (sau đó `ATIB 10` để trả về mặc định), hiện phản hồi thô và nhận xét tham khảo (có chip STN không; v1.5/v2.1 hay bị clone khai; ATIB 15: trả đúng `OK` → hành vi v2.2+; trả `?` → thường là clone v1.4/v1.5; trả chuỗi khác kèm OK (vd `KBusBaud=10400 OK`) → clone "gật đầu mọi lệnh", firmware không chuẩn).
- **FR-065** Poller dùng timeout 1,2 s cho mỗi lệnh đọc PID (phản hồi bình thường < 300 ms) để hạ cấp nhanh khi adapter treo; khởi tạo và lệnh tay giữ timeout dài.
- **FR-066** Nút "Nghe bus" (app không gửi câu hỏi nào lên bus xe; riêng adapter clone lỗi có thể tự dò lại giao thức – gửi `0100`, vô hại – và app phải báo điều này): tạm dừng vòng đọc, cho adapter nghe thụ động bằng `ATMA` trong 10 / 20 / 30 s rồi trả lại cài đặt cũ và đọc tiếp. Hai chế độ:
  - **Chẩn đoán** – chỉ gói tin ID `7xx`: thấy thiết bị khác (vd HUD) hỏi gì và ECU trả lời gì.
  - **Tất cả** – mọi gói tin: xem cổng OBD có thấy dữ liệu xe tự phát (ID riêng của hãng) hay không.
  Lọc ID làm bằng phần mềm, **không** dùng `ATCF`/`ATCM` (thử xe 2026-12-09: clone "v2.1" trả `NO DATA` sau 0,2 s khi có đủ bộ lệnh cài đặt, nhưng `ATAR` + `ATMA` thì nghe liên tục). Cấu hình thử lần lượt, chuyển sang cấu hình sau nếu adapter tự dừng trước 1,5 s (nghe thật thì adapter không tự dừng, kể cả khi đã có gói – thử xe lần 2: clone in `SEARCHING...` rồi trả lời `0100` và dừng sau 0,4 s): (1) `ATH1 ATS1 ATCAF0`, (2) `ATH1 ATS1 ATCAF1`, (3) `ATH1 ATS0 ATCAF1`, (4) `ATH0 ATS0 ATCAF1` (không có ID, chỉ thấy dữ liệu). Mỗi lần thử đều gửi `ATAR` trước. Xong gửi `ATAR`, `ATCAF1`, `ATS0`, `ATH0`. Kết quả ghi cấu hình nào chạy được và các lần thử thất bại; thấy `SEARCHING...` thì báo "adapter dò lại giao thức (đã tự gửi 0100) – không phải nghe thật". Có lần dừng sớm mà cuối cùng vẫn 0 gói (hoặc mọi lần đều dừng sớm) thì kết luận adapter không nghe bus được – adapter nghe thật không bao giờ tự dừng. Dừng nghe bằng một ký tự không phải CR (CR sẽ lặp lại lệnh). Kết quả gom theo ID (và theo dịch vụ + PID với gói chẩn đoán một frame): số lần, lần/giây, dữ liệu gần nhất, giải nghĩa ("Hỏi 0105 – Nước mát" / "Trả 0105 – Nước mát = 80 °C"). Báo tổng số gói, gói/giây, lý do dừng (hết giờ / adapter tự dừng vd `BUFFER FULL`), dòng lỗi. Có nút sao chép kết quả dạng chữ. Log chỉ ghi lệnh và tóm tắt, không ghi từng gói. Demo giả lập một HUD hỏi định kỳ và vài gói tin tự phát; cờ `cloneQuirk` (`?demo&clone`) giả lập đúng clone "v2.1" đã thử trên xe (ATH1: `SEARCHING...` + trả lời `0100` / `NO DATA` rồi dừng sau 0,4 s; ATH0: đứng im) để thử cơ chế lùi cấu hình và kết luận.
- **FR-064** Gửi lệnh thô bằng tay (lệnh bị TIMEOUT vẫn hiện các dòng đã nhận, tối đa 50 dòng); đọc lại danh sách PID hỗ trợ; nút giả lập rớt kết nối (chỉ ở demo). Kết quả lệnh gõ tay hiện ngay dưới ô gửi (lệnh → phản hồi / lỗi, ms), giữ 20 lệnh gần nhất, có nút sao chép – không phải dò trong log đang chạy liên tục.

### Triển khai

- **FR-070** Chạy local bằng static server bất kỳ; deploy lên GitHub Pages (https).
- **FR-071** Cài được như PWA; service worker kiểu "mạng trước, cache sau" để mở được khi mất sóng.

## Tiêu chí chấp nhận

- **AC-01** Mở `?demo` → trong 3 s trạng thái "Đã kết nối", RPM và tốc độ chạy, console không có lỗi.
- **AC-02** Ở demo, màn hình chẩn đoán hiển thị ≥ 15 Hz, "Gộp PID: Có", "Hậu tố đếm: Có".
- **AC-03** Bấm "Giả lập rớt kết nối" → trạng thái "Mất kết nối – đang thử lại", sau vài giây quay về "Đã kết nối"; số lần rớt tăng 1.
- **AC-04** Sửa một đồng hồ rồi tải lại trang → thay đổi vẫn còn.
- **AC-05** Xoay ngang điện thoại (844×390) → hai đồng hồ 4×4 vừa khít chiều cao, không cần cuộn.
- **AC-06** Với ELM327 clone BLE thật: chọn thiết bị → khởi tạo xong → đọc được RPM khi nổ máy. *(chưa kiểm)*
- **AC-07** Với vLinker MC+ qua kênh BLE: tự dò ra service `e7810a71…`, đọc được RPM. *(chưa kiểm – chờ hàng về)*
- **AC-08** Tắt adapter trong lúc chạy, bật lại → app tự kết nối lại không cần thao tác. *(chưa kiểm trên thiết bị thật)*
- **AC-09** Mở trên Bluefy (iPad) → kết nối BLE và dashboard co giãn đúng. *(chưa kiểm)*

## Ngoài phạm vi (v1)

- Đọc / xoá mã lỗi (Mode 03 / 04), freeze frame (Mode 02), PID theo hãng (Mode 22).
- Ghi log hành trình ra file, đồ thị theo thời gian.
- Kết nối WiFi (cần TCP – trình duyệt không làm trực tiếp được).
- App native iOS / Android.

## Câu hỏi còn mở

- Ý nghĩa thật của `ATIB 15` trên từng đời firmware cần kiểm lại bằng adapter thật (đang theo kinh nghiệm cộng đồng). Đã biết: clone "ELM327 v2.1" (OBDII, FFF0) trả `KBusBaud=10400 OK` cho cả `ATIB15` lẫn `ATIB10`.
- Clone có thể tự ngủ khi điện áp < ~13 V (tắt máy) → BLE rớt và không kết nối lại được tới khi nổ máy. Đây là hành vi phần cứng, app chỉ cần tiếp tục thử lại.
- Chrome Android có hỗ trợ Web Serial qua Bluetooth SPP chưa (để dùng kênh "vLinker MC-Android")?
- `getDevices()` trên Chrome Android có bật sẵn không, hay cần flag?
