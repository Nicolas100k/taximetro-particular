
'use strict';

const $ = id => document.getElementById(id);
const STORAGE = {
  history: 'taxi_history',
  pix: 'taxi_pix_config',
  settings: 'taxi_settings'
};

const money = value => Number(value || 0).toLocaleString('pt-BR', {
  style: 'currency', currency: 'BRL'
});

const safeRead = (key, fallback) => {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
};

let settings = safeRead(STORAGE.settings, {
  rateKm: 3.50,
  rateWait: 0.50
});

let history = safeRead(STORAGE.history, []);
if (!Array.isArray(history)) history = [];

let pixConfig = safeRead(STORAGE.pix, {});
let trip = {
  active: false,
  paused: false,
  distance: 0,
  waitSeconds: 0,
  elapsedBefore: 0,
  startedAt: null,
  resumedAt: null,
  lastPosition: null,
  speed: 0,
  watchId: null,
  lastTick: Date.now()
};

let timerInterval = null;
let toastTimeout = null;

function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.remove('show'), 2600);
}

function saveSettings() {
  localStorage.setItem(STORAGE.settings, JSON.stringify(settings));
}

function saveHistory() {
  localStorage.setItem(STORAGE.history, JSON.stringify(history));
}

function elapsedSeconds() {
  if (!trip.active || trip.paused || !trip.resumedAt) {
    return trip.elapsedBefore;
  }
  return trip.elapsedBefore + Math.max(0, Math.floor((Date.now() - trip.resumedAt) / 1000));
}

function currentWaitSeconds() {
  return Math.floor(trip.waitSeconds);
}

function currentFare() {
  const kmFare = trip.distance * Number(settings.rateKm || 0);
  const waitFare = (currentWaitSeconds() / 60) * Number(settings.rateWait || 0);
  return kmFare + waitFare;
}

function formatClock(seconds) {
  seconds = Math.max(0, Math.floor(seconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h, m, s].map(v => String(v).padStart(2, '0')).join(':');
}

function formatMinutes(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function render() {
  $('fare').textContent = money(currentFare());
  $('distance').textContent = `${trip.distance.toFixed(2).replace('.', ',')} km`;
  $('timer').textContent = formatClock(elapsedSeconds());
  $('speed').textContent = `${Math.round(trip.speed)} km/h`;
  $('rateKmLabel').textContent = money(settings.rateKm);
  $('waitTime').textContent = formatMinutes(currentWaitSeconds());
  $('waitFare').textContent = money((currentWaitSeconds() / 60) * Number(settings.rateWait || 0));

  $('startBtn').disabled = trip.active;
  $('pauseBtn').disabled = !trip.active;
  $('finishBtn').disabled = !trip.active;
  $('pauseBtn').textContent = trip.paused ? '▶ Continuar' : 'Ⅱ Pausar';

  $('tripStatus').textContent = !trip.active
    ? 'Aguardando início'
    : trip.paused ? 'Pausada' : 'Em andamento';

  $('rateKm').disabled = trip.active;
  $('rateWait').disabled = trip.active;
}

function setGpsStatus(online, message) {
  const status = $('gpsStatus');
  status.textContent = message || (online ? 'GPS conectado' : 'GPS desligado');
  status.classList.toggle('on', Boolean(online));
}

function haversine(a, b) {
  const rad = n => n * Math.PI / 180;
  const R = 6371000;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const lat1 = rad(a.latitude);
  const lat2 = rad(b.latitude);
  const x = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function stopGps() {
  if (trip.watchId !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(trip.watchId);
  }
  trip.watchId = null;
  setGpsStatus(false, 'GPS desligado');
}

function handlePosition(position) {
  if (!trip.active || trip.paused) return;

  const coords = position.coords;
  if (coords.accuracy > 80) {
    setGpsStatus(false, 'GPS procurando');
    return;
  }

  setGpsStatus(true, 'GPS conectado');

  const now = Date.now();
  const reportedSpeed = Number.isFinite(coords.speed) && coords.speed >= 0
    ? coords.speed * 3.6
    : null;

  if (trip.lastPosition) {
    const meters = haversine(trip.lastPosition, coords);
    const seconds = Math.max(0, (now - trip.lastPosition.timestamp) / 1000);

    // Ignora saltos grandes causados por erro de GPS.
    if (meters <= 250 && seconds > 0 && seconds <= 90) {
      const segmentSpeed = (meters / seconds) * 3.6;
      if (meters >= 2 && segmentSpeed <= 180) {
        trip.distance += meters / 1000;
      }

      // Considera espera quando o veículo está praticamente parado.
      const isStopped = (reportedSpeed !== null && reportedSpeed <= 3.6) ||
        (reportedSpeed === null && segmentSpeed <= 3.6);

      if (isStopped && seconds <= 30) {
        trip.waitSeconds += seconds;
      }
    }
  }

  trip.speed = reportedSpeed !== null ? reportedSpeed : 0;
  trip.lastPosition = {
    latitude: coords.latitude,
    longitude: coords.longitude,
    timestamp: now
  };

  render();
}

function handleGpsError(error) {
  if (error.code === 1) {
    setGpsStatus(false, 'GPS sem permissão');
    showToast('Permita o acesso à localização para iniciar.');
  } else if (error.code === 2) {
    setGpsStatus(false, 'GPS indisponível');
  } else {
    setGpsStatus(false, 'GPS sem sinal');
  }
}

function startGps() {
  if (!navigator.geolocation) {
    showToast('Este navegador não oferece suporte ao GPS.');
    return;
  }

  stopGps();
  setGpsStatus(false, 'Conectando GPS...');

  trip.watchId = navigator.geolocation.watchPosition(
    handlePosition,
    handleGpsError,
    {
      enableHighAccuracy: true,
      maximumAge: 1000,
      timeout: 20000
    }
  );
}

function startTrip() {
  if (trip.active) return;

  trip.active = true;
  trip.paused = false;
  trip.distance = 0;
  trip.waitSeconds = 0;
  trip.elapsedBefore = 0;
  trip.startedAt = new Date().toISOString();
  trip.resumedAt = Date.now();
  trip.lastPosition = null;
  trip.speed = 0;

  startGps();
  timerInterval = setInterval(render, 1000);
  render();
  showToast('Corrida iniciada!');
}

function pauseTrip() {
  if (!trip.active) return;

  if (!trip.paused) {
    trip.elapsedBefore = elapsedSeconds();
    trip.paused = true;
    trip.resumedAt = null;
    trip.lastPosition = null;
    stopGps();
    showToast('Corrida pausada.');
  } else {
    trip.paused = false;
    trip.resumedAt = Date.now();
    trip.lastPosition = null;
    startGps();
    showToast('Corrida retomada.');
  }

  render();
}

function finishTrip() {
  if (!trip.active) return;

  const totalSeconds = elapsedSeconds();
  const totalWait = currentWaitSeconds();
  const totalDistance = trip.distance;
  const totalFare = currentFare();

  const record = {
    id: Date.now(),
    date: new Date().toISOString(),
    distance: totalDistance,
    duration: totalSeconds,
    waitSeconds: totalWait,
    rateKm: Number(settings.rateKm || 0),
    rateWait: Number(settings.rateWait || 0),
    fare: totalFare
  };

  history.unshift(record);
  saveHistory();

  stopGps();
  clearInterval(timerInterval);
  timerInterval = null;

  trip.active = false;
  trip.paused = false;
  trip.distance = 0;
  trip.waitSeconds = 0;
  trip.elapsedBefore = 0;
  trip.startedAt = null;
  trip.resumedAt = null;
  trip.lastPosition = null;
  trip.speed = 0;

  render();
  renderHistory();
  showToast('Corrida finalizada e salva!');

  showPixForTrip(record);
}

function showPixForTrip(record) {
  if (!pixConfig || !pixConfig.key || !pixConfig.name) {
    showToast('Corrida salva. Cadastre sua chave PIX nas configurações.');
    return;
  }

  const confirmed = window.confirm(
    `Corrida finalizada!\nValor: ${money(record.fare)}\n\nDeseja gerar o QR Code PIX?`
  );

  if (confirmed) {
    openPixPage(record);
  }
}

function crc16(payload) {
  let crc = 0xFFFF;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
      crc &= 0xFFFF;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function emvField(id, value) {
  const text = String(value);
  return id + String(text.length).padStart(2, '0') + text;
}

function normalizePixText(value, maxLength) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 $%*+\-./:]/g, '')
    .trim()
    .toUpperCase()
    .slice(0, maxLength);
}

function buildPixPayload(amount) {
  const key = String(pixConfig.key || '').trim();
  const name = normalizePixText(pixConfig.name, 25);
  const city = normalizePixText(pixConfig.city || 'BRASIL', 15);

  const gui = emvField('00', 'BR.GOV.BCB.PIX');
  const pixKey = emvField('01', key);
  const merchantAccount = emvField('26', gui + pixKey);
  const merchantCategory = emvField('52', '0000');
  const currency = emvField('53', '986');
  const transactionAmount = emvField('54', Number(amount).toFixed(2));
  const country = emvField('58', 'BR');
  const merchantName = emvField('59', name);
  const merchantCity = emvField('60', city);
  const txid = emvField('05', '***');
  const additionalData = emvField('62', txid);

  const payload =
    emvField('00', '01') +
    emvField('01', '12') +
    merchantAccount +
    merchantCategory +
    currency +
    transactionAmount +
    country +
    merchantName +
    merchantCity +
    additionalData +
    '6304';

  return payload + crc16(payload);
}

function openPixPage(record) {
  const payload = buildPixPayload(record.fare);
  const win = window.open('', '_blank');

  if (!win) {
    showToast('Permita pop-ups para abrir o QR Code PIX.');
    return;
  }

  win.document.write(`
    <!doctype html>
    <html lang="pt-BR">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <title>PIX da corrida</title>
      <style>
        body{margin:0;background:#090909;color:#f7f4ed;font-family:Arial,sans-serif;text-align:center;padding:25px}
        h2{color:#f2d58a}
        .amount{font-size:32px;color:#f2d58a;font-weight:bold;margin:18px}
        #qr{background:white;padding:14px;border-radius:12px;width:max-content;margin:20px auto}
        button{background:#d6ad55;color:#111;border:0;border-radius:10px;padding:14px 20px;font-weight:bold;margin:7px}
        textarea{width:100%;max-width:420px;height:85px;background:#171717;color:white;border:1px solid #51452d;border-radius:8px;padding:10px}
      </style>
    </head>
    <body>
      <h2>PIX • TAXÍMETRO PREMIUM</h2>
      <div>Valor da corrida</div>
      <div class="amount">${money(record.fare)}</div>
      <div id="qr"></div>
      <p>Escaneie o QR Code pelo aplicativo do seu banco.</p>
      <textarea id="payload" readonly>${payload}</textarea><br>
      <button id="copy">Copiar código PIX</button>
      <script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"><\/script>
      <script>
        new QRCode(document.getElementById('qr'), {
          text: ${JSON.stringify(payload)},
          width: 230,
          height: 230,
          correctLevel: QRCode.CorrectLevel.M
        });
        document.getElementById('copy').addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(${JSON.stringify(payload)});
            alert('Código PIX copiado!');
          } catch {
            document.getElementById('payload').select();
            alert('Selecione e copie o código PIX.');
          }
        });
      <\/script>
    </body>
    </html>
  `);
  win.document.close();
}

function renderHistory() {
  const container = $('historyList');
  if (!history.length) {
    container.innerHTML = '<div class="empty">Nenhuma corrida registrada ainda.</div>';
    return;
  }

  container.innerHTML = history.map(item => {
    const date = item.date ? new Date(item.date) : new Date(item.id || Date.now());
    const dateText = Number.isNaN(date.getTime())
      ? 'Data não disponível'
      : date.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

    return `
      <div class="list-item">
        <div>
          <strong>${dateText}</strong>
          <small>${Number(item.distance || 0).toFixed(2).replace('.', ',')} km · ${formatClock(item.duration || 0)}</small>
        </div>
        <b>${money(item.fare)}</b>
      </div>
    `;
  }).join('');
}

function loadSettings() {
  $('rateKm').value = Number(settings.rateKm ?? 3.50).toFixed(2);
  $('rateWait').value = Number(settings.rateWait ?? 0.50).toFixed(2);

  $('pixName').value = pixConfig.name || '';
  $('pixCity').value = pixConfig.city || '';
  $('pixKey').value = '';

  $('pixSavedStatus').textContent = pixConfig.key
    ? 'Existe uma chave PIX salva neste navegador. Digite uma nova chave somente se desejar substituí-la.'
    : 'Nenhuma chave PIX cadastrada neste navegador.';

  renderNotificationStatus();
  render();
}

function saveRates() {
  const km = Number($('rateKm').value);
  const wait = Number($('rateWait').value);

  if (!Number.isFinite(km) || km < 0 || !Number.isFinite(wait) || wait < 0) {
    showToast('Informe valores válidos para as tarifas.');
    return;
  }

  settings.rateKm = km;
  settings.rateWait = wait;
  saveSettings();
  render();
  showToast('Tarifas salvas!');
}

function savePix() {
  const name = $('pixName').value.trim();
  const city = $('pixCity').value.trim();
  const newKey = $('pixKey').value.trim();

  if (!name || !city) {
    showToast('Preencha o nome e a cidade do recebedor.');
    return;
  }

  const key = newKey || pixConfig.key;
  if (!key) {
    showToast('Digite sua chave PIX.');
    return;
  }

  // Validação de UUID para chave aleatória.
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(key)) {
    showToast('A chave aleatória deve estar no formato UUID.');
    return;
  }

  pixConfig = { key, name, city };
  localStorage.setItem(STORAGE.pix, JSON.stringify(pixConfig));
  $('pixKey').value = '';
  $('pixSavedStatus').textContent = 'Chave PIX salva neste navegador.';
  showToast('Configuração PIX salva!');
}

function renderNotificationStatus() {
  const status = $('notificationStatus');
  if (!('Notification' in window)) {
    status.textContent = 'Este navegador não oferece suporte a notificações.';
    return;
  }

  const permission = Notification.permission;
  status.textContent = permission === 'granted'
    ? 'Notificações permitidas neste navegador.'
    : permission === 'denied'
      ? 'Notificações bloqueadas nas configurações do navegador.'
      : 'Permissão ainda não solicitada.';
}

async function enableNotifications() {
  if (!('Notification' in window)) {
    showToast('Notificações não suportadas neste navegador.');
    renderNotificationStatus();
    return;
  }

  try {
    const permission = await Notification.requestPermission();
    renderNotificationStatus();
    showToast(permission === 'granted'
      ? 'Notificações autorizadas!'
      : 'Permissão de notificações não concedida.');
  } catch {
    showToast('Não foi possível solicitar a permissão.');
  }
}

function exportHistory() {
  if (!history.length) {
    showToast('Não há corridas para exportar.');
    return;
  }

  const rows = [
    ['Data', 'Distância (km)', 'Duração (segundos)', 'Espera (segundos)', 'Valor (R$)'],
    ...history.map(item => [
      item.date || '',
      item.distance || 0,
      item.duration || 0,
      item.waitSeconds || 0,
      Number(item.fare || 0).toFixed(2)
    ])
  ];

  const csv = rows.map(row => row.map(value =>
    `"${String(value).replace(/"/g, '""')}"`
  ).join(';')).join('\n');

  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'historico-taximetro.csv';
  a.click();
  URL.revokeObjectURL(url);
}

function navigate(page) {
  document.querySelectorAll('.page').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('active'));

  const target = $('page-' + page);
  if (target) target.classList.add('active');

  const nav = document.querySelector(`.nav-btn[data-page="${page}"]`);
  if (nav) nav.classList.add('active');

  closeDrawer();
  if (page === 'history') renderHistory();
  if (page === 'settings') loadSettings();
}

function openDrawer() {
  $('drawer').classList.add('open');
  $('drawerBackdrop').classList.add('open');
}

function closeDrawer() {
  $('drawer').classList.remove('open');
  $('drawerBackdrop').classList.remove('open');
}

function refreshAfterVisibility() {
  if (document.visibilityState === 'visible') {
    render();
    if (trip.active && !trip.paused && trip.watchId === null) {
      startGps();
    }
  }
}

$('menuOpen').addEventListener('click', openDrawer);
$('drawerBackdrop').addEventListener('click', closeDrawer);

document.querySelectorAll('.nav-btn').forEach(button => {
  button.addEventListener('click', () => navigate(button.dataset.page));
});

$('startBtn').addEventListener('click', startTrip);
$('pauseBtn').addEventListener('click', pauseTrip);
$('finishBtn').addEventListener('click', finishTrip);
$('saveRatesBtn').addEventListener('click', saveRates);
$('savePixBtn').addEventListener('click', savePix);
$('enableNotificationsBtn').addEventListener('click', enableNotifications);
$('exportHistoryBtn').addEventListener('click', exportHistory);

document.addEventListener('visibilitychange', refreshAfterVisibility);
window.addEventListener('pageshow', refreshAfterVisibility);

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .catch(error => console.warn('Falha ao registrar Service Worker:', error));
  });
}

loadSettings();
renderHistory();
