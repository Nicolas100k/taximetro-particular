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
    waitSeconds: trip.waitSeconds,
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

  $('tripStatus').textContent = !trip.active
    ? 'Aguardando início'
    : trip.paused ? 'Pausada' : 'Em andamento';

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

  if (trip.lastPosition) {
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
    trip.paused = true;
    trip.resumedAt = null;
    trip.lastPosition = null;
    trip.speed = 0;
    stopGps();
    showToast('Corrida pausada.');
  } else {
    trip.paused = false;
    trip.resumedAt = Date.now();
    trip.lastPosition = null;
    startGps();
    showToast('Corrida retomada.');
  }

  persistActiveTrip();
  render();
}
