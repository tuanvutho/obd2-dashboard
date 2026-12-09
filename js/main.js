// Điểm khởi động: nối lớp giao diện ↔ phiên OBD ↔ transport.
import { loadConfig, saveConfig, sanitizeConfig, defaultConfig } from './core/storage.js';
import { ObdSession, STATE_TEXT } from './obd/obd-session.js';
import { BleTransport, parseUuidList } from './transport/ble-transport.js';
import { SerialTransport } from './transport/serial-transport.js';
import { DemoTransport } from './transport/demo-transport.js';
import { Dashboard } from './ui/dashboard.js';
import { WidgetEditor } from './ui/editor.js';
import { Diagnostics } from './ui/diagnostics.js';
import { PIDS } from './obd/pids.js';

const $ = (id) => document.getElementById(id);
const body = document.body;

const config = loadConfig();
const settings = config.settings;
const session = new ObdSession(settings);

// ------------------------------------------------------------------ tiện ích

let toastTimer;
function toast(msg, ms = 2500) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

function persist() {
  if (!saveConfig(config)) toast('Không lưu được cấu hình (localStorage bị chặn hoặc đầy)');
}

// ------------------------------------------------------------------ dashboard

const dashboard = new Dashboard({
  root: $('dash'),
  grid: $('grid'),
  tabs: $('pageTabs'),
  dots: $('pageDots'),
  session,
  config,
});
const editor = new WidgetEditor($('widgetDlg'));
const diag = new Diagnostics($('diag'), session, toast);

dashboard.on('activepids', (set) => session.setActive(set));
dashboard.on('change', persist);
dashboard.on('tap', () => showBar());
dashboard.on('pagechange', (p) => {
  if (body.classList.contains('bar-hidden')) toast(p.name, 900);
});
dashboard.on('edit', async (w) => applyEditorResult(await editor.open(w)));
dashboard.on('add', async () => applyEditorResult(await editor.open(null)));
dashboard.on('remove', (w) => {
  if (!confirm(`Xoá đồng hồ "${w.label || PIDS[w.pid].short}"?`)) return;
  dashboard.page.widgets = dashboard.page.widgets.filter((x) => x.id !== w.id);
  dashboard.changed();
});

function applyEditorResult(r) {
  if (!r) return;
  const list = dashboard.page.widgets;
  if (r.action === 'delete') {
    dashboard.page.widgets = list.filter((x) => x.id !== r.widget.id);
  } else {
    const i = list.findIndex((x) => x.id === r.widget.id);
    if (i >= 0) list[i] = r.widget;
    else list.push(r.widget);
  }
  dashboard.changed();
}

// ------------------------------------------------------------------ chế độ sửa

function setEditing(flag) {
  dashboard.setEditing(flag);
  $('editBar').hidden = !flag;
  body.classList.toggle('editing', flag);
  showBar();
  if (!flag) persist();
}

$('btnEdit').addEventListener('click', () => setEditing(!dashboard.editing));
$('btnEditDone').addEventListener('click', () => setEditing(false));
$('btnAddWidget').addEventListener('click', async () => applyEditorResult(await editor.open(null)));
$('btnAddPage').addEventListener('click', () => {
  const name = prompt('Tên trang mới', `Trang ${config.pages.length + 1}`);
  if (name == null) return;
  config.pages.push({ id: Math.random().toString(36).slice(2), name: name.trim().slice(0, 30) || 'Trang', widgets: [] });
  dashboard.setPage(config.pages.length - 1);
  persist();
});
$('btnRenamePage').addEventListener('click', () => {
  const name = prompt('Đổi tên trang', dashboard.page.name);
  if (name == null || !name.trim()) return;
  dashboard.page.name = name.trim().slice(0, 30);
  dashboard.changed();
});
$('btnMovePage').addEventListener('click', () => {
  const i = dashboard.pageIndex;
  if (i === 0) return;
  [config.pages[i - 1], config.pages[i]] = [config.pages[i], config.pages[i - 1]];
  dashboard.setPage(i - 1);
  persist();
});
$('btnDelPage').addEventListener('click', () => {
  if (config.pages.length <= 1) return toast('Phải còn ít nhất một trang');
  if (!confirm(`Xoá trang "${dashboard.page.name}" và mọi đồng hồ trong đó?`)) return;
  config.pages.splice(dashboard.pageIndex, 1);
  dashboard.setPage(Math.max(0, dashboard.pageIndex - 1));
  persist();
});

// ------------------------------------------------------------------ thanh trên tự ẩn

let barTimer;
const anyDialogOpen = () => !!document.querySelector('dialog[open]');
const canAutoHide = () =>
  settings.autoHideBar && !dashboard.editing && session.state === 'ready' && $('diag').hidden && !anyDialogOpen();

function showBar() {
  body.classList.remove('bar-hidden');
  clearTimeout(barTimer);
  barTimer = setTimeout(() => {
    if (canAutoHide()) body.classList.add('bar-hidden');
  }, 4000);
}

// ------------------------------------------------------------------ trạng thái kết nối

session.on('state', (state, detail) => {
  const dot = $('statusDot');
  dot.className = 'dot s-' + state;
  const name = session.transport?.name;
  $('statusText').textContent =
    state === 'ready' ? `${name || 'Đã kết nối'}` : state === 'reconnecting' ? `${STATE_TEXT[state]} (${detail})` : STATE_TEXT[state] || state;
  if (state === 'ready') toast(`Đã kết nối ${name || ''}`.trim());
  if (state === 'error') toast(detail || 'Lỗi', 5000);
  if (state === 'nocar') toast('Adapter đã kết nối nhưng chưa thấy ECU – bật chìa khoá ON hoặc nổ máy', 5000);
  showBar();
});

async function startSession(transport) {
  try {
    await session.start(transport);
  } catch (e) {
    toast('Kết nối thất bại: ' + (e?.message || e), 6000);
  }
}

// ------------------------------------------------------------------ hộp thoại kết nối

const connectDlg = $('connectDlg');

function openConnect() {
  const warn = [];
  if (!window.isSecureContext) warn.push('Trang không chạy trên https/localhost → trình duyệt tắt Web Bluetooth.');
  if (!BleTransport.supported)
    warn.push('Trình duyệt này không có Web Bluetooth. Android: dùng Chrome. iPhone/iPad: dùng app Bluefy.');
  $('connectWarn').hidden = !warn.length;
  $('connectWarn').innerHTML = warn.join('<br>');
  $('btnBle').disabled = !BleTransport.supported;
  const last = settings.lastDevice;
  $('btnBleLast').hidden = !(last && BleTransport.canGetDevices);
  if (last) $('btnBleLast').textContent = `Kết nối lại: ${last.name}`;
  $('btnSerial').hidden = !SerialTransport.supported;
  $('btnDisconnect').hidden = !session.running;
  connectDlg.showModal();
}

function makeBle() {
  const { ok, bad } = parseUuidList(settings.customUuids);
  if (bad.length) toast(`Bỏ qua UUID không hợp lệ: ${bad.join(', ')}`, 4000);
  return new BleTransport({ extraServices: ok, writeMode: settings.writeMode, chunkSize: settings.chunkSize });
}

$('btnStatus').addEventListener('click', openConnect);

$('btnBle').addEventListener('click', async () => {
  const t = makeBle();
  try {
    await t.request();
  } catch (e) {
    if (e?.name !== 'NotFoundError') toast(e?.message || String(e), 5000); // NotFoundError = người dùng huỷ
    return;
  }
  settings.lastDevice = { id: t.device.id, name: t.name };
  persist();
  connectDlg.close();
  startSession(t);
});

async function connectLastDevice(silent = false) {
  const last = settings.lastDevice;
  if (!last) return;
  try {
    const dev = await BleTransport.findKnownDevice(last.id);
    if (!dev) {
      if (!silent) toast('Trình duyệt không còn nhớ thiết bị – hãy chọn lại bằng nút Bluetooth LE', 5000);
      return;
    }
    const t = makeBle();
    t.useDevice(dev);
    if (!silent) toast(`Đang tìm ${last.name}…`);
    await t.waitAdvertisement(6000);
    await startSession(t);
  } catch (e) {
    if (!silent) toast(e?.message || String(e), 5000);
  }
}

$('btnBleLast').addEventListener('click', () => {
  connectDlg.close();
  connectLastDevice(false);
});

$('btnSerial').addEventListener('click', async () => {
  const t = new SerialTransport();
  try {
    await t.request();
  } catch (e) {
    if (e?.name !== 'NotFoundError') toast(e?.message || String(e), 5000);
    return;
  }
  connectDlg.close();
  startSession(t);
});

$('btnDemo').addEventListener('click', () => {
  connectDlg.close();
  startSession(new DemoTransport());
});

$('btnDisconnect').addEventListener('click', async () => {
  connectDlg.close();
  await session.stop();
});

// ------------------------------------------------------------------ chẩn đoán

$('btnDiag').addEventListener('click', () => {
  diag.open();
  showBar();
});
$('btnDiagClose').addEventListener('click', () => {
  diag.close();
  showBar();
});

// ------------------------------------------------------------------ cài đặt

const settingsDlg = $('settingsDlg');
const sForm = $('settingsForm');
const BOOL_KEYS = ['mirror', 'wakeLock', 'autoHideBar', 'multiPid', 'respCount', 'autoReconnect'];
const NUM_KEYS = ['smoothingMs', 'slowIntervalMs', 'chunkSize'];
const STR_KEYS = ['customUuids', 'writeMode'];

$('btnSettings').addEventListener('click', () => {
  for (const k of BOOL_KEYS) sForm.elements[k].checked = !!settings[k];
  for (const k of [...NUM_KEYS, ...STR_KEYS]) sForm.elements[k].value = settings[k];
  settingsDlg.returnValue = '';
  settingsDlg.showModal();
});

settingsDlg.addEventListener('close', () => {
  if (settingsDlg.returnValue !== 'save') return;
  for (const k of BOOL_KEYS) settings[k] = sForm.elements[k].checked;
  for (const k of NUM_KEYS) {
    const v = Number(sForm.elements[k].value);
    if (isFinite(v)) settings[k] = v;
  }
  for (const k of STR_KEYS) settings[k] = sForm.elements[k].value.trim();
  const { bad } = parseUuidList(settings.customUuids);
  if (bad.length) toast(`UUID không hợp lệ: ${bad.join(', ')}`, 5000);
  // Nếu tắt gộp PID / hậu tố trong lúc đang chạy thì áp dụng ngay.
  if (!settings.multiPid) session.info.multiPid = false;
  if (!settings.respCount) session.info.respCount = false;
  applyDisplaySettings();
  persist();
});

$('btnExport').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `obd2-dashboard-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
$('btnImport').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    replaceConfig(sanitizeConfig(JSON.parse(await file.text())));
    toast('Đã nhập cấu hình');
  } catch (err) {
    toast('File không hợp lệ: ' + err.message, 5000);
  }
});
$('btnReset').addEventListener('click', () => {
  if (!confirm('Khôi phục dashboard và cài đặt mặc định?')) return;
  const def = defaultConfig();
  def.settings.lastDevice = settings.lastDevice;
  replaceConfig(def);
  settingsDlg.close();
  toast('Đã khôi phục mặc định');
});

// Thay nội dung config tại chỗ (giữ nguyên tham chiếu mà session/dashboard đang dùng).
function replaceConfig(next) {
  config.pages = next.pages;
  Object.assign(settings, next.settings);
  dashboard.setPage(0);
  applyDisplaySettings();
  persist();
}

// ------------------------------------------------------------------ hiển thị: gương, giữ sáng, toàn màn hình

let wakeLock = null;
async function applyWakeLock() {
  if (!settings.wakeLock) {
    await wakeLock?.release().catch(() => {});
    wakeLock = null;
    return;
  }
  if (wakeLock || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => (wakeLock = null));
  } catch (e) {
    console.warn('Wake Lock không khả dụng', e);
  }
}
document.addEventListener('visibilitychange', applyWakeLock);
// Một số trình duyệt chỉ cho phép sau thao tác người dùng.
document.addEventListener('pointerdown', () => applyWakeLock(), { passive: true });

function applyDisplaySettings() {
  $('dash').classList.toggle('mirror', !!settings.mirror);
  applyWakeLock();
  showBar();
}

const fsSupported = document.fullscreenEnabled || document.webkitFullscreenEnabled;
$('btnFull').hidden = !fsSupported;
$('btnFull').addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  } catch (e) {
    toast('Không bật được toàn màn hình');
  }
});

// ------------------------------------------------------------------ khởi động

dashboard.render();
applyDisplaySettings();

// Tự kết nối lại thiết bị BLE lần trước (nếu trình duyệt hỗ trợ getDevices()).
if (settings.autoReconnect && settings.lastDevice && BleTransport.canGetDevices) {
  connectLastDevice(true);
}

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
}

// Cho phép mở nhanh demo qua URL: ?demo
if (new URLSearchParams(location.search).has('demo')) startSession(new DemoTransport());

// Lộ ra để debug trong console.
window.obd = { session, dashboard, config };
