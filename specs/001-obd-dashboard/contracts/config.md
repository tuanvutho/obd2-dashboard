# Hợp đồng: Cấu hình (localStorage `obd2dash.config.v1` / file JSON xuất ra)

```jsonc
{
  "version": 1,
  "pages": [
    {
      "id": "string",
      "name": "string (≤ 30 ký tự)",
      "widgets": [
        {
          "id": "string",
          "pid": "rpm | speed | coolant | throttle | load | iat | map | maf | fuel | ecuv | vbat",
          "type": "dial | bar | number",
          "size": "t (2×1) | s (2×2) | m (3×3) | l (4×4) | w (4×2) | f (hết ngang × 2)",
          "label": "string (rỗng = tên ngắn mặc định)",
          "color": "#rrggbb",
          "min": 0, "max": 8000,          // max > min
          "warnHigh": 6500,               // number | null
          "warnLow": null,                // number | null
          "decimals": 0                   // 0..3
        }
      ]
    }
  ],
  "settings": {
    "customUuids": "",        // UUID service BLE thêm, cách nhau bởi dấu phẩy/khoảng trắng
    "writeMode": "auto",      // auto | with | without
    "chunkSize": 20,          // byte mỗi lần ghi BLE
    "autoReconnect": true,
    "slowIntervalMs": 1000,
    "multiPid": true,
    "respCount": true,
    "smoothingMs": 120,       // 0 = tắt nội suy
    "mirror": false,
    "wakeLock": true,
    "autoHideBar": true,
    "lastDevice": null,       // { id, name } thiết bị BLE lần trước
    "adapterCaps": {          // điều đã học theo adapter (FR-025a); key = "<tên thiết bị>|<chuỗi ATI>"
      "OBDII|ELM327 v2.1": { "maxPids": 3, "respCount": true }
    }
  }
}
```

Quy tắc: dữ liệu nạp vào **luôn** đi qua `sanitizeConfig()` – widget có `pid` lạ bị bỏ, trường sai kiểu lấy giá trị mặc định, không còn trang nào thì dùng cấu hình mặc định. Đổi cấu trúc không tương thích → tăng `version` và viết hàm chuyển đổi.
