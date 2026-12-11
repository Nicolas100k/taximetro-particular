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

  // Calcula distância somente quando não estiver em espera.
  if (trip.lastPosition && !trip.manualWaiting) {
    const meters = haversine(trip.lastPosition, coords);
    const seconds = Math.max(
      0,
      (now - trip.lastPosition.timestamp) / 1000
    );

    // Ignora saltos grandes causados por erro do GPS.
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
