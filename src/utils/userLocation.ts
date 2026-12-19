export type UserLocationStatus = 'idle' | 'locating' | 'active' | 'error';

export interface UserLocationData {
  lat: number;
  lng: number;
  accuracy: number;
  timestamp: number;
}

export interface AccuracyCircleSpec {
  radiusMeters: number;
  fillColor: string;
  fillOpacity: number;
  color: string;
  opacity: number;
  weight: number;
}

// Approximate bounding box covering Kabupaten Purworejo & immediate border
export const PURWOREJO_AREA_BOUNDS = {
  minLat: -7.95,
  maxLat: -7.45,
  minLng: 109.75,
  maxLng: 110.22,
};

export const isWithinPurworejoArea = (lat: number, lng: number): boolean => {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return (
    lat >= PURWOREJO_AREA_BOUNDS.minLat &&
    lat <= PURWOREJO_AREA_BOUNDS.maxLat &&
    lng >= PURWOREJO_AREA_BOUNDS.minLng &&
    lng <= PURWOREJO_AREA_BOUNDS.maxLng
  );
};

export const computeAccuracyCircleSpec = (accuracyMeters: number): AccuracyCircleSpec => {
  const safeAccuracy = Number.isFinite(accuracyMeters) && accuracyMeters > 0 ? accuracyMeters : 15;
  // Cap huge cell-tower fallback radii visually only if astronomically broken, keep realistic GPS/Wi-Fi radii accurate
  const clampedRadius = Math.min(Math.max(safeAccuracy, 4), 25000);
  return {
    radiusMeters: clampedRadius,
    fillColor: '#4285F4',
    fillOpacity: 0.14,
    color: '#4285F4',
    opacity: 0.36,
    weight: 1.2,
  };
};

export const formatLocationAccuracy = (accuracyMeters: number): string => {
  if (!Number.isFinite(accuracyMeters) || accuracyMeters <= 0) {
    return 'Akurasi tidak diketahui';
  }
  if (accuracyMeters < 1000) {
    return `Akurasi ±${Math.round(accuracyMeters)} m`;
  }
  const roundedKm = (Math.round(accuracyMeters / 100) / 10).toFixed(1).replace('.', ',');
  return `Akurasi ±${roundedKm} km`;
};

export const getGeolocationErrorMessage = (code: number, rawMessage?: string): string => {
  switch (code) {
    case 0:
      return 'Peramban Anda tidak mendukung fitur pelacakan lokasi (Geolocation).';
    case 1:
      return 'Izin akses lokasi ditolak. Aktifkan izin lokasi di pengaturan peramban untuk menampilkan titik lokasi Anda.';
    case 2:
      return 'Sinyal lokasi tidak tersedia saat ini. Pastikan GPS atau layanan lokasi perangkat aktif.';
    case 3:
      return 'Waktu pencarian lokasi habis. Periksa koneksi atau sinyal GPS Anda lalu coba lagi.';
    default:
      return rawMessage && rawMessage.trim()
        ? `Gagal mendeteksi lokasi: ${rawMessage}`
        : 'Gagal mendeteksi lokasi perangkat Anda.';
  }
};

export const getNextLocationActionOnButtonClick = (
  status: UserLocationStatus
): 'start' | 'stop' => {
  if (status === 'active') return 'stop';
  return 'start';
};

export const getLocationButtonAriaLabel = (status: UserLocationStatus): string => {
  switch (status) {
    case 'locating':
      return 'Mencari lokasi Anda saat ini';
    case 'active':
      return 'Lokasi saya aktif, klik untuk menyembunyikan';
    case 'error':
      return 'Coba deteksi lokasi saya lagi';
    default:
      return 'Aktifkan pelacakan lokasi saya (GPS)';
  }
};

export const buildBlueDotHtml = (): string => {
  return `
    <div class="gmaps-blue-dot-root" data-testid="user-location-blue-dot">
      <span class="gmaps-blue-dot-core" aria-hidden="true"></span>
    </div>
  `;
};
