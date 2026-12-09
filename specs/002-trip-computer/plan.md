# Plan 002 – Trip computer

Phục vụ `spec.md` cùng thư mục. Tuân theo `specs/constitution.md` (3 lớp, không build, không DOM trong `obd`).

## Module mới / thay đổi

```
js/obd/fuel.js        hàm thuần: L/h từ 015E / MAF / speed-density, hằng số nhiên liệu
js/obd/trip.js        TripRecorder: máy trạng thái chuyến, tích phân, gộp chuyến (không DOM, không storage)
js/core/trip-store.js lưu/nạp chuyến, chuyến đang ghi, lần đổ xăng (localStorage, try/catch)
js/obd/pids.js        + PID 0131, 015E; + thông số "calc" (trip_*) cho dashboard
js/obd/obd-session.js + setBackground(keys): bộ PID nền luôn đọc (FR-106); đọc 0131 theo lịch
js/ui/trips.js        bảng tổng kết, màn hình lịch sử, nhập lần đổ xăng
js/main.js            nối TripRecorder ↔ session ↔ store ↔ UI
tests/index.html      trang kiểm thử hàm thuần (FR AC-109), chạy bằng trình duyệt
```

Chiều phụ thuộc giữ nguyên: `ui → obd → core`. `trip.js` nhận mẫu và thời gian từ ngoài vào → kiểm thử được, port 1-1 sang Swift/Kotlin.

## Luồng dữ liệu

```
ObdSession ──'sample'({key, v, t})──▶ TripRecorder ──'tick'(số liệu chuyến)──▶ session.values (trip_*) ──▶ Dashboard
     │                                    │ 'end'(trip) ──▶ trip-store.save ──▶ UI bảng tổng kết
     └── 'state'(nocar / reconnecting) ──▶│ (điều kiện kết thúc FR-102)
                                          └ mỗi 10 s ──▶ trip-store.saveActive (FR-105)
```

- `ObdSession.#setValue` phát thêm sự kiện `sample`. TripRecorder phát `publish` mỗi giây; `main.js` ghi vào `dashboard.calcValues` (Map riêng, **không** dùng `session.values` vì map đó bị xoá khi ngắt kết nối – số liệu chuyến phải còn sau khi tắt máy). Dashboard đọc `values.get(key) ?? calcValues.get(key)`; `kind: 'calc'` không bao giờ được poller gửi lệnh.
- Sự kiện TripRecorder: `start`, `resume`, `ended` (→ bảng tổng kết), `closed` (→ lưu lịch sử; bỏ chuyến < 100 m và < 2 phút), `needOdo` (→ `session.requestOnce('odo')`), `publish`.
- Thời gian dùng `Date.now()` (cần sống qua lần tải lại trang), không dùng `performance.now()`.

## TripRecorder – máy trạng thái

```
idle ──rpm>300──▶ running ──(dừng ≥30 s: rpm=0 | ECU mất | adapter mất)──▶ ended(chờ gộp)
  ▲                  ▲                                                        │
  │                  └──────── rpm>300 trong ≤ N phút (FR-103) ───────────────┤
  └──────────────────────────── quá N phút / người dùng bắt đầu mới ──────────┘ → phát 'end'
```

Bảng tổng kết hiện ngay khi vào `ended` (số liệu đã đủ); nếu sau đó gộp tiếp thì chuyến chỉ được **lưu** vào lịch sử khi thực sự đóng.

Trạng thái lưu tạm (FR-105): `{ id, startAt, lastSampleAt, distInt, fuelL, odoStart, odoLast, idleS, moveS, maxSpeed, maxRpm, gapS, source }`.

## Công thức (đơn vị rõ ràng)

- Tích phân hình thang: `Δ = (v₁ + v₂)/2 × (t₂ − t₁)`, bỏ qua nếu `t₂ − t₁ > 5 s` (cộng vào `gapS`).
- Quãng đường: tốc độ km/h × giờ.
- MAF → L/h: `MAF[g/s] × 3600 / (AFR × ρ[g/L])`. Xăng AFR 14,7 ρ 745; dầu AFR 14,5 ρ 832.
- Speed-density: `MAF[g/s] = RPM/120 × V[L] × VE × MAP[kPa] × 28,97 / (8,314 × (IAT[°C] + 273,15))`.
- `015E`: `(A·256 + B) / 20` L/h.
- `0131`: `A·256 + B` km; hiệu hợp lệ khi `0 ≤ Δ ≤ 2 × distInt + 5`.
- Hệ số hiệu chỉnh đề xuất = lít thực tế / lít app tính (từ lần đổ đầy trước), làm tròn 2 số.

## Ảnh hưởng tới poller (spec 001)

- `setBackground(keys)`: tập PID nền gộp với tập đang hiển thị trước khi chia nhóm → không gửi lệnh thừa. Nguồn nhiên liệu nền (`maf` hoặc `map`+`iat`) đọc theo nhịp PID chậm nhưng tối đa 500 ms để tích phân đủ mịn.
- `0131` không nằm trong vòng thường: TripRecorder yêu cầu đọc qua `session.requestOnce('odo')` lúc bắt đầu / kết thúc / mỗi 60 s.

## Lưu trữ

- Khoá: `obd2dash.trips.v1` (mảng chuyến, tối đa 1000), `obd2dash.trip.active.v1`, `obd2dash.fuelups.v1`.
- Một chuyến ≈ 300 byte → 1000 chuyến ≈ 300 KB, vừa hạn mức localStorage (~5 MB).
- Xuất/nhập JSON của spec 001 thêm trường `trips`, `fuelups` (tuỳ chọn khi nhập).

## Demo

- Xe ảo thêm bộ đếm km (`0131`), trạng thái máy tắt/nổ; khi tắt: `010C` trả `NO DATA`, điện áp 12,5 V.
- Nút "Giả lập tắt máy / nổ máy" ở màn hình chẩn đoán (chỉ demo).

## Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| MAF của clone đọc chậm (3 PID/lệnh) → tích phân thô | Nguồn nhiên liệu đọc ≥ 2 Hz; tích phân hình thang; hiệu chỉnh theo lần đổ xăng |
| Người dùng khoá màn hình → trình duyệt ngừng JS, mất mẫu | Wake Lock (spec 001); khoảng hở được ghi nhận, quãng đường bù bằng `0131` |
| `0131` độ phân giải 1 km | Chỉ dùng khi ≥ 2 km; chuyến ngắn dùng tích phân |
| Xe dầu: MAF không suy ra được nhiên liệu chính xác | Cảnh báo trong UI; khuyến khích hiệu chỉnh |
