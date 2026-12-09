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
import { TripRecorder, summarize } from './obd/trip.js';
import { pickFuelSource, SOURCE_KEYS } from './obd/fuel.js';
import { saveTrip, loadActive, saveActive, loadTrips, loadFuelups, replaceTrips, replaceFuelups } from './core/trip-store.js';
import { TripsView } from './ui/trips.js';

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
session.on('caps', persist); // FR-025a: lưu điều đã học về adapter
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

// ------------------------------------------------------------------ trip computer (spec 002)

const recorder = new TripRecorder(settings);
const tripsView = new TripsView({ recorder, settings, toast, persist });

const isSupported = (key) => {
  const d = PIDS[key];
  if (!d || session.unsupported.has(key)) return false;
  return !!session.info.supported?.has(d.pid);
};

// FR-106, FR-111: chọn nguồn nhiên liệu và bộ PID đọc nền mỗi khi biết thêm về xe / đổi cài đặt.
function applyTripSettings() {
  const src = session.info.supported ? pickFuelSource(settings.fuelSource, isSupported) : recorder.source;
  recorder.setSource(src);
  session.setBackground(settings.tripEnabled ? ['rpm', 'speed', ...(src ? SOURCE_KEYS[src] : [])] : []);
}
session.on('support', applyTripSettings);
session.on('state', (st) => st === 'ready' && applyTripSettings());

session.on('sample', (key, v, t) => {
  if (settings.tripEnabled) recorder.onSample(key, v, t);
});
recorder.on('needOdo', () => {
  if (isSupported('odo')) session.requestOnce('odo');
});
recorder.on('publish', (vals) => {
  const t = performance.now();
  for (const [k, v] of Object.entries(vals)) {
    if (v == null) dashboard.calcValues.delete(k);
    else dashboard.calcValues.set(k, { v, t });
  }
});
recorder.on('ended', (s) => {
  saveActive(recorder.snapshot());
  if (settings.tripAutoSummary && s.durationS >= 60) tripsView.showSummary(s); // D4
  if (tripsView.isOpen) tripsView.render();
});
recorder.on('closed', (tr) => {
  // Nổ máy rồi tắt ngay (< 100 m và < 2 phút) thì không lưu vào lịch sử.
  const s = summarize(tr, settings);
  if (s.km >= 0.1 || s.durationS >= 120) saveTrip(s);
  saveActive(recorder.snapshot());
  if (tripsView.isOpen) tripsView.render();
});

// FR-105: khôi phục chuyến dở dang sau khi tải lại trang; lưu tạm mỗi 10 s và khi trang bị ẩn.
recorder.restore(loadActive());
setInterval(() => recorder.tick(), 1000);
setInterval(() => recorder.trip && saveActive(recorder.snapshot()), 10000);
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && saveActive(recorder.snapshot()));
window.addEventListener('pagehide', () => saveActive(recorder.snapshot()));

$('btnTrips').addEventListener('click', () => {
  tripsView.open();
  showBar();
});

$('btnSimEngine').addEventListener('click', () => {
  const t = session.transport;
  if (t?.kind !== 'demo') return;
  t.setEngine(!t.engineOn);
  $('btnSimEngine').textContent = t.engineOn ? 'Giả lập tắt máy' : 'Giả lập nổ máy';
  toast(t.engineOn ? 'Xe ảo: đã nổ máy' : 'Xe ảo: đã tắt máy – chuyến kết thúc sau 30 s');
});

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
  settings.autoHideBar && !dashboard.editing && session.state === 'ready' && $('diag').hidden && $('trips').hidden && !anyDialogOpen();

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
const BOOL_KEYS = ['mirror', 'wakeLock', 'autoHideBar', 'multiPid', 'respCount', 'autoReconnect', 'tripEnabled', 'tripAutoSummary'];
const NUM_KEYS = ['smoothingMs', 'slowIntervalMs', 'chunkSize', 'fuelPrice', 'fuelCalib', 'engineL', 'tripMergeMin'];
const STR_KEYS = ['customUuids', 'writeMode', 'fuelType', 'fuelSource'];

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
  session.refreshCaps();
  applyTripSettings();
  applyDisplaySettings();
  persist();
});

$('btnExport').addEventListener('click', () => {
  const data = { ...config, trips: loadTrips(), fuelups: loadFuelups() }; // plan 002: kèm lịch sử chuyến
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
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
    const raw = JSON.parse(await file.text());
    replaceConfig(sanitizeConfig(raw));
    const withTrips = Array.isArray(raw.trips) && raw.trips.length;
    if (withTrips && confirm(`File có ${raw.trips.length} chuyến đi. Thay lịch sử chuyến hiện tại bằng dữ liệu trong file?`)) {
      replaceTrips(raw.trips);
      if (Array.isArray(raw.fuelups)) replaceFuelups(raw.fuelups);
    }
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

// Spec 002: cấu hình cũ (trước khi có trip computer) được thêm trang "Chuyến" đúng một lần.
if (!settings.tripPageAdded) {
  const hasCalc = config.pages.some((p) => p.widgets.some((w) => PIDS[w.pid]?.kind === 'calc'));
  if (!hasCalc) config.pages.push(defaultConfig().pages.find((p) => p.name === 'Chuyến'));
  settings.tripPageAdded = true;
  persist();
}

dashboard.render();
applyDisplaySettings();

// Tự kết nối lại thiết bị BLE lần trước (nếu trình duyệt hỗ trợ getDevices()).
if (settings.autoReconnect && settings.lastDevice && BleTransport.canGetDevices) {
  connectLastDevice(true);
}

if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
}

// Cho phép mở nhanh demo qua URL: ?demo (thêm &clone để giả lập lỗi clone khi nghe bus, FR-066)
const qs = new URLSearchParams(location.search);
if (qs.has('demo')) {
  const demo = new DemoTransport();
  demo.cloneQuirk = qs.has('clone');
  startSession(demo);
}

// Lộ ra để debug trong console.
window.obd = { session, dashboard, config, recorder, tripsView };
