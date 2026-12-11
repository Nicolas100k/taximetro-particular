'use strict';

const $ = id => document.getElementById(id);

const STORAGE = {
  history: 'taxi_history',
  pix: 'taxi_pix_config',
  settings: 'taxi_settings',
  activeTrip: 'taxi_active_trip'
};

const money = value => Number(value || 0).toLocaleString('pt-BR', {
  style: 'currency',
  currency: 'BRL'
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
  manualWaiting: false,
  waitStartedAt: null,
  elapsedBefore: 0,
  startedAt: null,
  resumedAt: null,
  lastPosition: null,
  speed: 0,
  watchId: null,
  lastTick: Date.now(),
  routePoints: []
};

let timerInterval = null;
let toastTimeout = null;
let tripMap = null;
let routeLine = null;
let carMarker = null;
let lastQrPayload = '';

function showToast(message) {
  const toast = $('toast');
  if (!toast) return;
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
  const liveWait = trip.manualWaiting && trip.active && !trip.paused && trip.waitStartedAt
    ? Math.max(0, (Date.now() - trip.waitStartedAt) / 1000)
    : 0;
  return Math.floor(trip.waitSeconds + liveWait);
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

/* Salva somente os dados da corrida. O identificador do GPS nunca vai para o armazenamento. */
function persistActiveTrip() {
  if (!trip.active) {
    localStorage.removeItem(STORAGE.activeTrip);
    return;
  }

  const snapshot = {
    active: true,
    paused: trip.paused,
    distance: trip.distance,
    waitSeconds: currentWaitSeconds(),
    manualWaiting: trip.manualWaiting,
    elapsedBefore: elapsedSeconds(),
    startedAt: trip.startedAt,
    resumedAt: trip.paused ? null : Date.now(),
    speed: trip.speed,
    routePoints: trip.routePoints.slice(-2000),
    savedAt: Date.now()
  };

  try {
    localStorage.setItem(STORAGE.activeTrip, JSON.stringify(snapshot));
  } catch (error) {
    console.warn('Não foi possível salvar a corrida em andamento:', error);
  }
}

function recoverActiveTrip() {
  const saved = safeRead(STORAGE.activeTrip, null);
  if (!saved || !saved.active) return false;

  let recoveredElapsed = Number(saved.elapsedBefore || 0);

  // Ao reabrir a página, recupera o tempo até o último salvamento e deixa a corrida pausada.
  if (!saved.paused && saved.resumedAt && saved.savedAt) {
    recoveredElapsed += Math.max(0, (Number(saved.savedAt) - Number(saved.resumedAt)) / 1000);
  }

  trip = {
    ...trip,
    active: true,
    paused: true,
    distance: Math.max(0, Number(saved.distance || 0)),
    waitSeconds: Math.max(0, Number(saved.waitSeconds || 0)),
    manualWaiting: Boolean(saved.manualWaiting),
    waitStartedAt: null,
    elapsedBefore: Math.max(0, recoveredElapsed),
    startedAt: saved.startedAt || new Date().toISOString(),
    resumedAt: null,
    lastPosition: null,
    speed: 0,
    watchId: null,
    lastTick: Date.now(),
    routePoints: Array.isArray(saved.routePoints) ? saved.routePoints : []
  };

  persistActiveTrip();
  return true;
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
  $('waitBtn').disabled = !trip.active || trip.paused;
  $('waitBtn').textContent = trip.manualWaiting ? '▶ Retomar deslocamento' : '⏱ Iniciar espera';
  $('waitBtn').classList.toggle('waiting-active', trip.manualWaiting);

  $('tripStatus').textContent = !trip.active
    ? 'Aguardando início'
    : trip.paused ? 'Pausada' : trip.manualWaiting ? 'Aguardando passageiro' : 'Em andamento';

  $('rateKm').disabled = trip.active;
  $('rateWait').disabled = trip.active;

  if ($('mapCard')) {
    $('mapCard').classList.toggle('visible', trip.active);
    if (trip.active) {
      initializeMap();
      window.setTimeout(() => {
        if (tripMap) tripMap.invalidateSize();
      }, 100);
    }
  }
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

/* MAPA: usa Leaflet e os mapas públicos do OpenStreetMap. */
function initializeMap() {
  if (!window.L || !$('tripMap')) return;

  if (!tripMap) {
    tripMap = L.map('tripMap', {
      zoomControl: true,
      attributionControl: true
    }).setView([0, 0], 2);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    }).addTo(tripMap);

    routeLine = L.polyline([], {
      color: '#d6ad55',
      weight: 5,
      opacity: 0.9
    }).addTo(tripMap);

    const carIcon = L.divIcon({
      className: 'taxi-car-marker',
      html: '<div style="font-size:27px;line-height:30px;text-shadow:0 1px 4px #000">🚕</div>',
      iconSize: [34, 34],
      iconAnchor: [17, 17]
    });

    if (trip.routePoints.length) {
      const points = trip.routePoints.map(point => [point.latitude, point.longitude]);
      routeLine.setLatLngs(points);
      const last = points[points.length - 1];
      carMarker = L.marker(last, { icon: carIcon }).addTo(tripMap);
      tripMap.setView(last, 16);
    }
  }
}

function updateMapPosition(coords) {
  if (!window.L || !$('tripMap')) return;
  initializeMap();
  if (!tripMap) return;

  const point = [coords.latitude, coords.longitude];
  if (!carMarker) {
    const carIcon = L.divIcon({
      className: 'taxi-car-marker',
      html: '<div style="font-size:27px;line-height:30px;text-shadow:0 1px 4px #000">🚕</div>',
      iconSize: [34, 34],
      iconAnchor: [17, 17]
    });
    carMarker = L.marker(point, { icon: carIcon }).addTo(tripMap);
    tripMap.setView(point, 16);
  } else {
    carMarker.setLatLng(point);
    tripMap.panTo(point, { animate: true, duration: 0.4 });
  }

  const points = trip.routePoints.map(item => [item.latitude, item.longitude]);
  routeLine.setLatLngs(points);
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

  // Só calcula distância quando a espera manual NÃO estiver ativa.
  if (trip.lastPosition && !trip.manualWaiting) {
    const meters = haversine(trip.lastPosition, coords);
    const seconds = Math.max(0, (now - trip.lastPosition.timestamp) / 1000);

    // Ignora saltos grandes causados por erro de GPS.
    if (meters <= 250 && seconds > 0 && seconds <= 90) {
      const segmentSpeed = (meters / seconds) * 3.6;

      if (meters >= 2 && segmentSpeed <= 180) {
        trip.distance += meters / 1000;
      }
    }
  }

  trip.speed = trip.manualWaiting
    ? 0
    : reportedSpeed !== null ? reportedSpeed : 0;

  trip.lastPosition = {
    latitude: coords.latitude,
    longitude: coords.longitude,
    timestamp: now
  };

  const lastPoint = trip.routePoints[trip.routePoints.length - 1];

  if (!lastPoint || haversine(lastPoint, coords) >= 3) {
    trip.routePoints.push({
      latitude: coords.latitude,
      longitude: coords.longitude
    });

    if (trip.routePoints.length > 2000) {
      trip.routePoints.shift();
    }
  }

  updateMapPosition(coords);
  persistActiveTrip();
  render();
}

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

  if (trip.lastPosition && !trip.manualWaiting) {
    const meters = haversine(trip.lastPosition, coords);
    const seconds = Math.max(0, (now - trip.lastPosition.timestamp) / 1000);

    // Ignora saltos grandes causados por erro de GPS.
    if (meters <= 250 && seconds > 0 && seconds <= 90) {
      const segmentSpeed = (meters / seconds) * 3.6;
      if (meters >= 2 && segmentSpeed <= 180) {
        trip.distance += meters / 1000;
      }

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

  const lastPoint = trip.routePoints[trip.routePoints.length - 1];
  if (!lastPoint ||
      haversine(lastPoint, coords) >= 3) {
    trip.routePoints.push({
      latitude: coords.latitude,
      longitude: coords.longitude
    });
    if (trip.routePoints.length > 2000) trip.routePoints.shift();
  }

  updateMapPosition(coords);
  persistActiveTrip();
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

function startTimer() {
  clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    render();
    persistActiveTrip();
  }, 1000);
}

function startTrip() {
  if (trip.active) return;

  trip.active = true;
  trip.paused = false;
  trip.distance = 0;
  trip.waitSeconds = 0;
  trip.manualWaiting = false;
  trip.waitStartedAt = null;
  trip.elapsedBefore = 0;
  trip.startedAt = new Date().toISOString();
  trip.resumedAt = Date.now();
  trip.lastPosition = null;
  trip.speed = 0;
  trip.routePoints = [];

  if (routeLine) routeLine.setLatLngs([]);
  if (carMarker && tripMap) {
    tripMap.removeLayer(carMarker);
    carMarker = null;
  }

  persistActiveTrip();
  startGps();
  startTimer();
  render();
  showToast('Corrida iniciada!');
}

function pauseTrip() {
  if (!trip.active) return;

  if (!trip.paused) {
    trip.elapsedBefore = elapsedSeconds();
    trip.waitSeconds = currentWaitSeconds();
    trip.waitStartedAt = null;
    trip.paused = true;
    trip.resumedAt = null;
    trip.lastPosition = null;
    trip.speed = 0;
    stopGps();
    showToast('Corrida pausada.');
  } else {
    trip.paused = false;
    trip.resumedAt = Date.now();
    if (trip.manualWaiting) trip.waitStartedAt = Date.now();
    trip.lastPosition = null;
    startGps();
    showToast('Corrida retomada.');
  }

  persistActiveTrip();
  render();
}

function toggleManualWait() {
  if (!trip.active || trip.paused) return;

  if (trip.manualWaiting) {
    trip.waitSeconds = currentWaitSeconds();
    trip.manualWaiting = false;
    trip.waitStartedAt = null;
    trip.lastPosition = null;
    showToast('Espera encerrada. Deslocamento retomado.');
  } else {
    trip.manualWaiting = true;
    trip.waitStartedAt = Date.now();
    trip.lastPosition = null;
    trip.speed = 0;
    showToast('Tempo de espera iniciado.');
  }

  persistActiveTrip();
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
  trip.manualWaiting = false;
  trip.waitStartedAt = null;
  trip.elapsedBefore = 0;
  trip.startedAt = null;
  trip.resumedAt = null;
  trip.lastPosition = null;
  trip.speed = 0;
  trip.routePoints = [];
  localStorage.removeItem(STORAGE.activeTrip);

  render();
  renderHistory();
  showToast('Corrida finalizada e salva!');

  showPixForTrip(record);
}

function showPixForTrip(record) {
  const overlay = $('qrOverlay');
  const qr = $('pixQr');
  const status = $('qrPixStatus');
  const value = $('qrFareValue');

  if (!overlay || !qr || !status || !value) {
    showToast('Corrida salva no histórico.');
    return;
  }

  qr.innerHTML = '';
  value.textContent = money(record.fare);
  status.textContent = '';
  lastQrPayload = '';
  // Evita deixar disponível um botão de cópia de uma corrida anterior.
  const oldCopyButton = $('copyPixCodeBtn');
  if (oldCopyButton) oldCopyButton.remove();

  if (!pixConfig || !pixConfig.key || !pixConfig.name) {
    status.textContent = 'Corrida salva! Para gerar o QR Code, cadastre sua chave PIX nas configurações.';
  } else if (typeof QRCode === 'undefined') {
    status.textContent = 'Não foi possível carregar o gerador de QR Code. Verifique sua conexão com a internet.';
  } else {
    try {
      lastQrPayload = buildPixPayload(record.fare);
      new QRCode(qr, {
        text: lastQrPayload,
        width: 230,
        height: 230,
        correctLevel: QRCode.CorrectLevel.M
      });
      status.textContent = 'Escaneie o QR Code pelo aplicativo do banco ou copie o código PIX.';
      addCopyPixButton();
    } catch (error) {
      console.error('Erro ao gerar QR Code:', error);
      status.textContent = 'Não foi possível gerar o QR Code desta corrida.';
    }
  }

  overlay.classList.add('open');
  overlay.setAttribute('aria-hidden', 'false');
}

function addCopyPixButton() {
  const panel = document.querySelector('.qr-panel');
  if (!panel || $('copyPixCodeBtn')) return;

  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'copyPixCodeBtn';
  button.className = 'btn btn-dark btn-wide';
  button.textContent = 'COPIAR CÓDIGO PIX';
  button.addEventListener('click', async () => {
    if (!lastQrPayload) return;
    try {
      await navigator.clipboard.writeText(lastQrPayload);
      showToast('Código PIX copiado!');
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = lastQrPayload;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
        showToast('Código PIX copiado!');
      } catch {
        showToast('Não foi possível copiar automaticamente.');
      }
      textarea.remove();
    }
  });

  const backButton = $('backToPanelBtn');
  panel.insertBefore(button, backButton);
}

function closePixScreen() {
  const overlay = $('qrOverlay');
  if (overlay) {
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
  }
  navigate('dashboard');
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

function renderHistory() {
  const container = $('historyList');
  if (!container) return;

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
      <div class="history-entry">
        <div class="history-entry-main">
          <div>
            <strong>${dateText}</strong>
            <small>${Number(item.distance || 0).toFixed(2).replace('.', ',')} km · ${formatClock(item.duration || 0)} · Espera ${formatMinutes(item.waitSeconds || 0)}</small>
          </div>
          <b>${money(item.fare)}</b>
        </div>
        <button class="btn btn-red btn-delete-trip" type="button" data-delete-trip="${Number(item.id)}">Excluir corrida</button>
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
  if (!status) return;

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

async function hashAdminPin(pin) {
  const bytes = new TextEncoder().encode(String(pin));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map(value => value.toString(16).padStart(2, '0')).join('');
}

async function authorizeAdmin() {
  if (!window.crypto || !crypto.subtle) {
    showToast('Não foi possível validar o PIN neste navegador.');
    return false;
  }

  let savedHash = localStorage.getItem('taxi_admin_pin_hash');
  if (!savedHash) {
    const first = window.prompt('Crie um PIN numérico de 4 a 8 dígitos para acessar a Administração:');
    if (first === null) return false;
    if (!/^\d{4,8}$/.test(first)) {
      showToast('O PIN deve ter de 4 a 8 números.');
      return false;
    }
    const confirmation = window.prompt('Digite novamente o PIN para confirmar:');
    if (confirmation !== first) {
      showToast('Os PINs não conferem. Tente novamente.');
      return false;
    }
    savedHash = await hashAdminPin(first);
    localStorage.setItem('taxi_admin_pin_hash', savedHash);
    showToast('PIN administrativo cadastrado.');
    return true;
  }

  const entered = window.prompt('Digite o PIN da Administração:');
  if (entered === null) return false;
  const enteredHash = await hashAdminPin(entered);
  if (enteredHash !== savedHash) {
    showToast('PIN incorreto.');
    return false;
  }
  return true;
}

function deleteTripRecord(id) {
  const item = history.find(entry => Number(entry.id) === Number(id));
  if (!item) return;
  if (!window.confirm('Deseja excluir esta corrida do histórico? Esta ação não pode ser desfeita.')) return;
  history = history.filter(entry => Number(entry.id) !== Number(id));
  saveHistory();
  renderHistory();
  showToast('Corrida excluída do histórico.');
}

function navigate(page) {
  document.querySelectorAll('.page').forEach(el => el.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('active'));

  const target = $('page-' + page);
  if (target) target.classList.add('active');

  const nav = document.querySelector(`.nav-btn[data-page="${page}"]`);
  if (nav) nav.classList.add('active');

  closeDrawer();
  if (page !== 'history') window.adminUnlocked = false;
  if (page === 'history') renderHistory();
  if (page === 'settings') loadSettings();

  if (page === 'dashboard' && trip.active) {
    initializeMap();
    setTimeout(() => {
      if (tripMap) tripMap.invalidateSize();
    }, 120);
  }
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

/* Eventos da interface */
$('menuOpen').addEventListener('click', openDrawer);
$('drawerBackdrop').addEventListener('click', closeDrawer);

document.querySelectorAll('.nav-btn').forEach(button => {
  button.addEventListener('click', async () => {
    const page = button.dataset.page;
    if (page === 'history') {
      if (await authorizeAdmin()) { window.adminUnlocked = true; navigate('history'); }
      return;
    }
    navigate(page);
  });
});

$('historyList').addEventListener('click', event => {
  const button = event.target.closest('[data-delete-trip]');
  if (button) deleteTripRecord(button.dataset.deleteTrip);
});

$('startBtn').addEventListener('click', startTrip);
$('pauseBtn').addEventListener('click', pauseTrip);
$('waitBtn').addEventListener('click', toggleManualWait);
$('finishBtn').addEventListener('click', finishTrip);
$('saveRatesBtn').addEventListener('click', saveRates);
$('savePixBtn').addEventListener('click', savePix);
$('enableNotificationsBtn').addEventListener('click', enableNotifications);
$('exportHistoryBtn').addEventListener('click', exportHistory);

if ($('backToPanelBtn')) {
  $('backToPanelBtn').addEventListener('click', closePixScreen);
}

document.addEventListener('visibilitychange', refreshAfterVisibility);
window.addEventListener('pageshow', refreshAfterVisibility);

window.addEventListener('pagehide', () => {
  persistActiveTrip();
});

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .catch(error => console.warn('Falha ao registrar Service Worker:', error));
  });
}

/* Inicialização */
const recovered = recoverActiveTrip();
loadSettings();
renderHistory();

if (recovered) {
  startTimer();
  render();
  showToast('Corrida recuperada e pausada. Toque em Continuar para retomar.');
  if (trip.routePoints.length) {
    initializeMap();
    const last = trip.routePoints[trip.routePoints.length - 1];
    updateMapPosition(last);
  }
}
