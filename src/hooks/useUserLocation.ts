import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  UserLocationData,
  UserLocationStatus,
  buildBlueDotHtml,
  computeAccuracyCircleSpec,
  formatLocationAccuracy,
  getGeolocationErrorMessage,
  getNextLocationActionOnButtonClick,
  isWithinPurworejoArea,
} from '../utils/userLocation';
import { toDMS } from '../utils/spatialRules';
import { soundEffects } from '../utils/audio';

interface UseUserLocationOptions {
  mapRef: React.RefObject<L.Map | null>;
  isMapAlive: (map: L.Map | null | undefined) => map is L.Map;
  onInspectCoordinate: (lat: number, lng: number) => void;
}

export function useUserLocation({
  mapRef,
  isMapAlive,
  onInspectCoordinate,
}: UseUserLocationOptions) {
  const [status, setStatus] = useState<UserLocationStatus>('idle');
  const [location, setLocation] = useState<UserLocationData | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const statusRef = useRef<UserLocationStatus>('idle');
  const watchIdRef = useRef<number | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const hasCenteredFirstFixRef = useRef<boolean>(false);
  const inspectCallbackRef = useRef(onInspectCoordinate);
  inspectCallbackRef.current = onInspectCoordinate;

  const setStatusSynced = useCallback((next: UserLocationStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const clearMapLayers = useCallback(() => {
    const map = mapRef.current;
    if (markerRef.current) {
      try {
        markerRef.current.closePopup();
        if (map && map.hasLayer(markerRef.current)) {
          map.removeLayer(markerRef.current);
        } else {
          markerRef.current.remove();
        }
      } catch {
        // Ignore cleanup errors if map was destroyed
      }
      markerRef.current = null;
    }

    if (accuracyCircleRef.current) {
      try {
        if (map && map.hasLayer(accuracyCircleRef.current)) {
          map.removeLayer(accuracyCircleRef.current);
        } else {
          accuracyCircleRef.current.remove();
        }
      } catch {
        // Ignore cleanup errors if map was destroyed
      }
      accuracyCircleRef.current = null;
    }
  }, [mapRef]);

  const stopWatching = useCallback(() => {
    if (
      watchIdRef.current !== null &&
      typeof navigator !== 'undefined' &&
      navigator.geolocation
    ) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const stopTracking = useCallback(() => {
    stopWatching();
    clearMapLayers();
    hasCenteredFirstFixRef.current = false;
    setLocation(null);
    setErrorMessage(null);
    setStatusSynced('idle');
  }, [clearMapLayers, setStatusSynced, stopWatching]);

  const ensureLocationPane = useCallback((map: L.Map) => {
    if (!map.getPane('userLocationPane')) {
      const pane = map.createPane('userLocationPane');
      pane.style.zIndex = '650';
    }
  }, []);

  const renderBlueDotOnMap = useCallback(
    (loc: UserLocationData) => {
      const map = mapRef.current;
      if (!isMapAlive(map)) return;

      ensureLocationPane(map);

      const latlng = L.latLng(loc.lat, loc.lng);
      const circleSpec = computeAccuracyCircleSpec(loc.accuracy);

      if (!accuracyCircleRef.current) {
        accuracyCircleRef.current = L.circle(latlng, {
          pane: 'userLocationPane',
          radius: circleSpec.radiusMeters,
          fillColor: circleSpec.fillColor,
          fillOpacity: circleSpec.fillOpacity,
          color: circleSpec.color,
          opacity: circleSpec.opacity,
          weight: circleSpec.weight,
          interactive: false,
        }).addTo(map);
      } else {
        accuracyCircleRef.current.setLatLng(latlng);
        accuracyCircleRef.current.setRadius(circleSpec.radiusMeters);
      }

      const blueDotIcon = L.divIcon({
        className: 'gmaps-blue-dot-icon',
        html: buildBlueDotHtml(),
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

      const inPurworejo = isWithinPurworejoArea(loc.lat, loc.lng);
      const accuracyLabel = formatLocationAccuracy(loc.accuracy);

      const buildPopupNode = () => {
        const wrapper = document.createElement('div');
        wrapper.style.fontFamily =
          'system-ui, -apple-system, BlinkMacSystemFont, sans-serif';
        wrapper.style.padding = '4px 6px';
        wrapper.style.minWidth = '205px';
        wrapper.style.color = '#0f172a';

        const title = document.createElement('div');
        title.style.fontSize = '12px';
        title.style.fontWeight = '800';
        title.style.color = '#1a73e8';
        title.style.display = 'flex';
        title.style.alignItems = 'center';
        title.style.gap = '6px';
        title.textContent = 'Lokasi Anda Saat Ini';
        wrapper.appendChild(title);

        const coords = document.createElement('div');
        coords.style.fontSize = '11px';
        coords.style.fontFamily = 'monospace';
        coords.style.fontWeight = '700';
        coords.style.color = '#0f172a';
        coords.style.marginTop = '4px';
        coords.textContent = `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`;
        wrapper.appendChild(coords);

        const dms = document.createElement('div');
        dms.style.fontSize = '9.5px';
        dms.style.color = '#64748b';
        dms.style.marginTop = '1px';
        dms.textContent = `${toDMS(loc.lat, true)} ${toDMS(loc.lng, false)} · ${accuracyLabel}`;
        wrapper.appendChild(dms);

        if (!inPurworejo) {
          const outsideNote = document.createElement('div');
          outsideNote.style.fontSize = '10px';
          outsideNote.style.color = '#b45309';
          outsideNote.style.backgroundColor = '#fffbeb';
          outsideNote.style.border = '1px solid #fde68a';
          outsideNote.style.borderRadius = '6px';
          outsideNote.style.padding = '4px 6px';
          outsideNote.style.marginTop = '6px';
          outsideNote.textContent =
            'Titik Anda berada di luar batas wilayah Kabupaten Purworejo.';
          wrapper.appendChild(outsideNote);
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Cek Zonasi / ITR di Lokasi Ini';
        btn.style.marginTop = '8px';
        btn.style.width = '100%';
        btn.style.padding = '6px 10px';
        btn.style.borderRadius = '8px';
        btn.style.border = 'none';
        btn.style.backgroundColor = '#1a73e8';
        btn.style.color = '#ffffff';
        btn.style.fontSize = '11px';
        btn.style.fontWeight = '700';
        btn.style.cursor = 'pointer';
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          soundEffects.playClick();
          markerRef.current?.closePopup();
          inspectCallbackRef.current(loc.lat, loc.lng);
        });
        wrapper.appendChild(btn);

        return wrapper;
      };

      if (!markerRef.current) {
        markerRef.current = L.marker(latlng, {
          pane: 'userLocationPane',
          icon: blueDotIcon,
          zIndexOffset: 1000,
        })
          .addTo(map)
          .bindPopup(buildPopupNode(), {
            closeButton: true,
            autoPan: true,
            offset: [0, -8],
          });
      } else {
        markerRef.current.setLatLng(latlng);
        markerRef.current.setIcon(blueDotIcon);
        markerRef.current.setPopupContent(buildPopupNode());
      }
    },
    [ensureLocationPane, isMapAlive, mapRef]
  );

  const startTracking = useCallback(() => {
    const map = mapRef.current;
    if (!isMapAlive(map)) return;

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErrorMessage(getGeolocationErrorMessage(0));
      setStatusSynced('error');
      return;
    }

    stopWatching();
    hasCenteredFirstFixRef.current = false;
    setErrorMessage(null);
    setStatusSynced('locating');

    const handlePosition = (pos: GeolocationPosition) => {
      const nextLoc: UserLocationData = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: pos.coords.accuracy,
        timestamp: pos.timestamp || Date.now(),
      };

      setLocation(nextLoc);
      setErrorMessage(null);

      const isFirstFix = !hasCenteredFirstFixRef.current;
      if (isFirstFix) {
        hasCenteredFirstFixRef.current = true;
        setStatusSynced('active');
      } else if (statusRef.current === 'locating') {
        setStatusSynced('active');
      }

      renderBlueDotOnMap(nextLoc);

      const currentMap = mapRef.current;
      if (isMapAlive(currentMap) && isFirstFix) {
        const targetZoom = Math.max(currentMap.getZoom(), 17);
        currentMap.flyTo([nextLoc.lat, nextLoc.lng], targetZoom, {
          duration: 0.9,
        });
      }
    };

    const handleError = (err: GeolocationPositionError) => {
      stopWatching();
      clearMapLayers();
      hasCenteredFirstFixRef.current = false;
      setLocation(null);
      setErrorMessage(getGeolocationErrorMessage(err.code, err.message));
      setStatusSynced('error');
    };

    watchIdRef.current = navigator.geolocation.watchPosition(
      handlePosition,
      handleError,
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 5000,
      }
    );
  }, [
    clearMapLayers,
    isMapAlive,
    mapRef,
    renderBlueDotOnMap,
    setStatusSynced,
    stopWatching,
  ]);

  const handleLocationButtonClick = useCallback(() => {
    soundEffects.playClick();
    if (statusRef.current === 'locating') return;

    const action = getNextLocationActionOnButtonClick(statusRef.current);
    if (action === 'stop') {
      stopTracking();
    } else {
      startTracking();
    }
  }, [startTracking, stopTracking]);

  const dismissError = useCallback(() => {
    setErrorMessage(null);
    if (statusRef.current === 'error') {
      setStatusSynced('idle');
    }
  }, [setStatusSynced]);

  useEffect(() => {
    return () => {
      stopWatching();
      clearMapLayers();
    };
  }, [clearMapLayers, stopWatching]);

  return {
    status,
    location,
    errorMessage,
    handleLocationButtonClick,
    stopTracking,
    startTracking,
    dismissError,
  };
}
