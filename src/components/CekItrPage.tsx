import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
// Instalasi paket: npm install pmtiles
import * as pmtiles from 'pmtiles';
import { soundEffects } from '../utils/audio';
import {
  AturanZonasiItem,
  PolaRuangClassifiedResult,
  aturanZonasi,
  getAturanZonasi,
  classifyPolaRuangFeature,
  findMatchingKecamatanPreset,
  extractAdminFeatureProps,
  toDMS
} from '../utils/spatialRules';
import {
  KETENTUAN_PEMANFAATAN_RTRW_CSV_DATA,
  RtrwKetentuanRow,
  parseKetentuanPemanfaatanCsv,
  getKetentuanPemanfaatanForRtrwZone
} from '../utils/ketentuanPemanfaatanRtrw';
import {
  INTENSITAS_PWJ_KTA_FALLBACK,
  INTENSITAS_BORDER_YIA_FALLBACK,
  RdtrIntensitasRow,
  parseRdtrIntensitasCsv,
  resolveRdtrIntensitas
} from '../utils/rdtrIntensitas';
export {
  aturanZonasi,
  getAturanZonasi,
  classifyPolaRuangFeature
};
export type { AturanZonasiItem, PolaRuangClassifiedResult };
import {
  ArrowLeft,
  Compass,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Printer,
  ChevronRight,
  X,
  Layers,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Navigation,
  Landmark,
  Trees,
  Network,
  Maximize2,
  Minimize2,
  Plus,
  Minus,
  MapPin,
  Ruler,
  RotateCcw,
  Home,
  UploadCloud,
  FileCheck,
  Sliders,
  Check,
  Search,
  BookOpen,
  FolderTree,
  Sparkles,
  LocateFixed,
  Loader2,
  Info,
  ExternalLink
} from 'lucide-react';
import { useUserLocation } from '../hooks/useUserLocation';
import {
  formatLocationAccuracy,
  getLocationButtonAriaLabel,
  isWithinPurworejoArea
} from '../utils/userLocation';

interface CekItrPageProps {
  onBackToHome: () => void;
  onOpenKkprCalc: (zoneCode?: string, sourceLayer?: string, subZoneName?: string) => void;
}

export type DrawerTab = 'basemap' | 'layer';
export type MapTheme = 'administrasi' | 'pola_ruang' | 'struktur_ruang';

const CSRT21_PMTILES_URL =
  'https://huggingface.co/datasets/Nontonyutub/CSRT21/resolve/main/CSRT21.pmtiles';
const ESRI_WORLD_IMAGERY_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const CSRT21_NATIVE_ZOOM = 19;
const CSRT21_PANE_NAME = 'csrt21Pane';

interface CsrtTileImageElement extends HTMLImageElement {
  _csrtAbort?: AbortController;
  _csrtObjectUrl?: string;
  _csrtFinishLoading?: () => void;
  _csrtTriedDataUrl?: boolean;
}

const formatPmtilesError = (err: unknown, phase: string): string => {
  if (err instanceof Error) {
    const msg = err.message || err.name;
    if (/failed to fetch|networkerror|load failed/i.test(msg)) {
      return `${phase}: Failed to fetch (CORS / jaringan / ekstensi browser memblokir)`;
    }
    return `${phase}: ${msg}`;
  }
  return `${phase}: Gagal memuat data CSRT21`;
};

const inferRangePhase = (offset: number, length: number): string => {
  if (offset === 0 && length <= 16384) return 'Header';
  if (offset > 0 && offset < 500000) return 'Direktori';
  return 'Tile';
};

/**
 * FetchSource kustom tanpa paksaan cache: "no-store" khusus Chrome Windows
 * dan tanpa loop ETagMismatch bila server/proxy memodifikasi ETag.
 */
class SafeFetchSource implements pmtiles.Source {
  private url: string;

  constructor(url: string) {
    this.url = url;
  }

  getKey(): string {
    return this.url;
  }

  async getBytes(
    offset: number,
    length: number,
    signal?: AbortSignal
  ): Promise<pmtiles.RangeResponse> {
    const phase = inferRangePhase(offset, length);
    const rangeEnd = offset + length - 1;

    let res: Response;
    try {
      res = await fetch(this.url, {
        method: 'GET',
        mode: 'cors',
        redirect: 'follow',
        headers: {
          Range: `bytes=${offset}-${rangeEnd}`,
        },
        signal,
      });
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      throw new Error(formatPmtilesError(err, phase));
    }

    if (res.status === 429) {
      throw new Error(`${phase}: HTTP 429 (Batas laju HuggingFace tercapai)`);
    }
    if (res.status === 403 || res.status === 404) {
      throw new Error(`${phase}: HTTP ${res.status} (Akses file CSRT21 ditolak / tidak ditemukan)`);
    }
    if (res.status >= 300) {
      throw new Error(`${phase}: HTTP ${res.status} (${res.statusText || 'Error server'})`);
    }

    const contentLengthHeader = res.headers.get('Content-Length');
    if (
      res.status === 200 &&
      (!contentLengthHeader || Number(contentLengthHeader) > length)
    ) {
      throw new Error(`${phase}: Server tidak mendukung HTTP Byte Serving (Range)`);
    }

    const data = await res.arrayBuffer();
    const rawEtag = res.headers.get('ETag');
    const etag = rawEtag && !rawEtag.startsWith('W/') ? rawEtag : undefined;

    return {
      data,
      etag,
      cacheControl: res.headers.get('Cache-Control') || undefined,
      expires: res.headers.get('Expires') || undefined,
    };
  }
}

/**
 * Wrapper ResolvedValueCache yang:
 * 1) TIDAK PERNAH menyimpan Promise gagal (menghindari poisoned cache permanen).
 * 2) Meng-deduplikasi permintaan header/direktori bersamaan.
 * 3) Tidak membatalkan unduhan header/direktori bersama saat 1 tile di-abort.
 */
class SafePmtilesCache implements pmtiles.Cache {
  private inner: pmtiles.ResolvedValueCache;
  private inflightHeaders = new Map<string, Promise<pmtiles.Header>>();
  private inflightDirs = new Map<string, Promise<pmtiles.Entry[]>>();

  constructor(maxCacheEntries = 100) {
    this.inner = new pmtiles.ResolvedValueCache(maxCacheEntries);
  }

  getHeader(source: pmtiles.Source): Promise<pmtiles.Header> {
    const key = source.getKey();
    const existing = this.inflightHeaders.get(key);
    if (existing) return existing;

    const promise = this.inner.getHeader(source).finally(() => {
      if (this.inflightHeaders.get(key) === promise) {
        this.inflightHeaders.delete(key);
      }
    });
    this.inflightHeaders.set(key, promise);
    return promise;
  }

  getDirectory(
    source: pmtiles.Source,
    offset: number,
    length: number,
    header: pmtiles.Header
  ): Promise<pmtiles.Entry[]> {
    const key = `${source.getKey()}|${header.etag || ''}|${offset}|${length}`;
    const existing = this.inflightDirs.get(key);
    if (existing) return existing;

    // Sengaja tidak meneruskan AbortSignal milik 1 tile ke fetch direktori bersama
    const promise = this.inner
      .getDirectory(source, offset, length, header)
      .finally(() => {
        if (this.inflightDirs.get(key) === promise) {
          this.inflightDirs.delete(key);
        }
      });
    this.inflightDirs.set(key, promise);
    return promise;
  }

  async invalidate(source: pmtiles.Source): Promise<void> {
    const key = source.getKey();
    this.inflightHeaders.delete(key);
    for (const dirKey of Array.from(this.inflightDirs.keys())) {
      if (dirKey.startsWith(`${key}|`)) {
        this.inflightDirs.delete(dirKey);
      }
    }
    await this.inner.invalidate(source);
  }
}

const createSafeCsrt21Pmtiles = (): pmtiles.PMTiles => {
  const source = new SafeFetchSource(CSRT21_PMTILES_URL);
  const cache = new SafePmtilesCache(100);
  return new pmtiles.PMTiles(source, cache);
};

const arrayBufferToDataUrl = (buffer: ArrayBuffer, mimeType: string): string => {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
};

const detectImageMimeType = (data: ArrayBuffer): string => {
  const bytes = new Uint8Array(data);
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // Metadata CSRT21.pmtiles adalah JPEG meskipun header melaporkan tileType: 0
  return 'image/jpeg';
};

const ensureCsrt21Pane = (map: L.Map): HTMLElement => {
  const existing = map.getPane(CSRT21_PANE_NAME);
  if (existing) return existing;
  const pane = map.createPane(CSRT21_PANE_NAME);
  // Di atas tilePane default (200), jauh di bawah overlayPane (400) & desaLabelPane (460)
  pane.style.zIndex = '205';
  pane.style.pointerEvents = 'none';
  return pane;
};

const createCsrt21PmtilesLayer = (
  source: pmtiles.PMTiles,
  callbacks: {
    onLoadingStart: () => void;
    onLoadingEnd: () => void;
    onTileLoaded: () => void;
    onError: (msg: string | null) => void;
  }
): L.GridLayer => {
  const CsrtGridLayer = L.GridLayer.extend({
    createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
      const img = document.createElement('img') as CsrtTileImageElement;
      img.alt = '';
      img.decoding = 'async';
      img.setAttribute('role', 'presentation');

      const ac = new AbortController();
      img._csrtAbort = ac;

      let loadingFinished = false;
      const finishLoading = () => {
        if (loadingFinished) return;
        loadingFinished = true;
        callbacks.onLoadingEnd();
      };
      img._csrtFinishLoading = finishLoading;
      callbacks.onLoadingStart();

      // Pastikan koordinat permintaan selalu di native zoom 19 (upscale otomatis untuk Z20–Z22)
      let z = coords.z;
      let x = coords.x;
      let y = coords.y;
      if (z > CSRT21_NATIVE_ZOOM) {
        const scale = Math.pow(2, z - CSRT21_NATIVE_ZOOM);
        z = CSRT21_NATIVE_ZOOM;
        x = Math.floor(x / scale);
        y = Math.floor(y / scale);
      }

      source
        .getZxy(z, x, y, ac.signal)
        .then((res) => {
          if (ac.signal.aborted) {
            finishLoading();
            done(undefined, img);
            return;
          }

          if (!res) {
            img.style.display = 'none';
            finishLoading();
            done(undefined, img);
            return;
          }

          const mimeType = detectImageMimeType(res.data);
          const blob = new Blob([res.data], { type: mimeType });
          const objectUrl = URL.createObjectURL(blob);
          img._csrtObjectUrl = objectUrl;

          img.onload = () => {
            img.onload = null;
            img.onerror = null;
            finishLoading();
            callbacks.onTileLoaded();
            callbacks.onError(null);
            done(undefined, img);
          };

          img.onerror = () => {
            if (img._csrtObjectUrl) {
              URL.revokeObjectURL(img._csrtObjectUrl);
              img._csrtObjectUrl = undefined;
            }
            // Fallback otomatis ke data: URL base64 jika CSP memblokir img-src blob:
            if (!img._csrtTriedDataUrl && !ac.signal.aborted) {
              img._csrtTriedDataUrl = true;
              try {
                img.src = arrayBufferToDataUrl(res.data, mimeType);
                return;
              } catch {
                // lanjut ke laporan error di bawah
              }
            }
            img.onload = null;
            img.onerror = null;
            img.style.display = 'none';
            finishLoading();
            callbacks.onError('Decode: Gagal mendekode gambar JPEG tile CSRT21');
            done(new Error('Gagal mendekode tile CSRT21'), img);
          };

          img.src = objectUrl;
        })
        .catch((err: unknown) => {
          const isAbort =
            ac.signal.aborted ||
            (err instanceof Error && err.name === 'AbortError');
          finishLoading();
          if (isAbort) {
            done(undefined, img);
            return;
          }
          const detail = formatPmtilesError(err, 'Tile');
          console.warn('Gagal memuat tile CSRT21:', { z, x, y, detail, err });
          img.style.display = 'none';
          callbacks.onError(
            err instanceof Error && /^(Header|Direktori|Tile):/.test(err.message)
              ? err.message
              : detail
          );
          done(err instanceof Error ? err : new Error(detail), img);
        });

      return img;
    },

    _removeTile(key: string) {
      const tiles = (this as unknown as { _tiles?: Record<string, { el?: CsrtTileImageElement }> })._tiles;
      const entry = tiles?.[key];
      const el = entry?.el;
      if (el) {
        el.onload = null;
        el.onerror = null;
        if (el._csrtAbort) {
          el._csrtAbort.abort();
          el._csrtAbort = undefined;
        }
        if (el._csrtObjectUrl) {
          URL.revokeObjectURL(el._csrtObjectUrl);
          el._csrtObjectUrl = undefined;
        }
        if (el._csrtFinishLoading) {
          el._csrtFinishLoading();
          el._csrtFinishLoading = undefined;
        }
      }
      // @ts-expect-error Leaflet internal _removeTile cleanup
      L.GridLayer.prototype._removeTile.call(this, key);
    },
  });

  return new (CsrtGridLayer as unknown as new (options?: L.GridLayerOptions) => L.GridLayer)({
    pane: CSRT21_PANE_NAME,
    minZoom: 19,
    maxZoom: 22,
    minNativeZoom: CSRT21_NATIVE_ZOOM,
    maxNativeZoom: CSRT21_NATIVE_ZOOM,
    zIndex: 3,
    keepBuffer: 2,
    updateWhenZooming: false,
  });
};

// Konfigurasi sumber <iframe> Ketentuan ITBX per sub-layer RDTR
const RDTR_ITBX_IFRAME_CONFIG = {
  pwjKta: {
    title: 'Ketentuan ITBX — RDTR Perkotaan Purworejo-Kutoarjo',
    subtitle: 'Matriks Kegiatan dan Ketentuan Pemanfaatan Ruang (ITBX)',
    src: '/ITBX_Purworejo_Kutoarjo.html?embed=1',
  },
  borderYia: {
    title: 'Ketentuan ITBX — RDTR Perbatasan Sekitar YIA',
    subtitle: 'Matriks Kegiatan dan Ketentuan Pemanfaatan Ruang (ITBX)',
    src: '/ITBX_Perbatasan_YIA.html?embed=1',
  },
} as const;


interface ClickedItrResult {
  lat: number;
  lng: number;
  desaName?: string;
  kecamatanName: string;
  kodeWilayah?: string;
  luasKm2?: number;
  zoneCode: string;
  zoneName: string;
  category: string;
  status: 'SESUAI' | 'BERSYARAT' | 'TIDAK_DIIZINKAN';
  statusLabel: string;
  kdbMax: number;
  klbMax: number;
  kdhMin: number;
  kdbDisplay?: string;
  klbDisplay?: string;
  kdhDisplay?: string;
  intensitasNote?: string;
  description: string;
  permitRecommendations: string[];
  aturan?: AturanZonasiItem;
  polygonProps?: any;
  isOutsideBoneBolango?: boolean;
  sourceLayer?: string;
}

// 16 Kecamatan Kabupaten Purworejo (Perda No. 10 Tahun 2021 tentang RTRW 2021–2041)
export interface LegendKecamatanItem {
  name: string;
  codeName: string;
  colorHex: string;
  colorLabel: string;
}

export const RTRW_HAL_106_KECAMATAN_COLORS: LegendKecamatanItem[] = [
  { name: 'Kec. Purworejo', codeName: 'Purworejo', colorHex: '#FFB6C1', colorLabel: 'Merah Muda/Pink Pastel' },
  { name: 'Kec. Kutoarjo', codeName: 'Kutoarjo', colorHex: '#FA8072', colorLabel: 'Merah Bata Muda/Salmon' },
  { name: 'Kec. Banyuurip', codeName: 'Banyuurip', colorHex: '#D4E157', colorLabel: 'Hijau Lime' },
  { name: 'Kec. Bayan', codeName: 'Bayan', colorHex: '#AFEEEE', colorLabel: 'Hijau Tosca Muda' },
  { name: 'Kec. Grabag', codeName: 'Grabag', colorHex: '#F5DEB3', colorLabel: 'Krem/Cokelat Muda' },
  { name: 'Kec. Ngombol', codeName: 'Ngombol', colorHex: '#FFFACD', colorLabel: 'Kuning Pucat' },
  { name: 'Kec. Purwodadi', codeName: 'Purwodadi', colorHex: '#FFDAB9', colorLabel: 'Oranye Pastel' },
  { name: 'Kec. Bagelen', codeName: 'Bagelen', colorHex: '#87CEEB', colorLabel: 'Biru Langit Cerah' },
  { name: 'Kec. Kaligesing', codeName: 'Kaligesing', colorHex: '#6B8E23', colorLabel: 'Hijau Tua/Forest Green' },
  { name: 'Kec. Butuh', codeName: 'Butuh', colorHex: '#FFFF99', colorLabel: 'Kuning Cerah' },
  { name: 'Kec. Pituruh', codeName: 'Pituruh', colorHex: '#C1FFC1', colorLabel: 'Hijau Pupus' },
  { name: 'Kec. Kemiri', codeName: 'Kemiri', colorHex: '#98FB98', colorLabel: 'Hijau Muda Pastel' },
  { name: 'Kec. Bruno', codeName: 'Bruno', colorHex: '#8FBC8F', colorLabel: 'Hijau Zaitun Muda' },
  { name: 'Kec. Gebang', codeName: 'Gebang', colorHex: '#B4CDA0', colorLabel: 'Hijau Teh' },
  { name: 'Kec. Loano', codeName: 'Loano', colorHex: '#FFA07A', colorLabel: 'Oranye Terracotta' },
  { name: 'Kec. Bener', codeName: 'Bener', colorHex: '#E6E6FA', colorLabel: 'Ungu Lavender' },
];

export interface PolaRuangCategoryStandard {
  code: string;
  subCode?: string;
  name: string;
  category: 'lindung' | 'budidaya';
  color: string;
  borderColor: string;
  colorLabel: string;
  patternLabel?: string;
  icon?: string;
  featureCount?: number;
  subcategories?: {
    code: string;
    name: string;
    color: string;
    borderColor: string;
    colorLabel: string;
    featureCount?: number;
  }[];
  description: string;
}

export const POLA_RUANG_LINDUNG_STANDAR: PolaRuangCategoryStandard[] = [
  {
    code: 'BA',
    name: 'Badan Air (Sungai & Perairan Darat)',
    category: 'lindung',
    color: '#97dbf2',
    borderColor: 'transparent',
    colorLabel: 'Biru Cerah (R:151 G:219 B:242)',
    description: 'Badan air sungai, waduk, dan perairan darat Kabupaten Purworejo.'
  },
  {
    code: 'HL',
    name: 'Kawasan Lindung & Konservasi Ekologis',
    category: 'lindung',
    color: '#166534',
    borderColor: '#14532d',
    colorLabel: 'Hijau Tua',
    description: 'Perlindungan kawasan resapan air, lereng curam Perbukitan Menoreh & Pegunungan Serayu Selatan.'
  },
  {
    code: 'EM',
    name: 'Kawasan Ekosistem Mangrove (±92 Ha)',
    category: 'lindung',
    color: '#2d966e',
    borderColor: 'transparent',
    colorLabel: 'Hijau Mangrove (R:45 G:150 B:110)',
    description: 'Pelindungan ekosistem vegetasi mangrove pesisir selatan Kabupaten Purworejo.'
  },
  {
    code: 'SPS',
    name: 'Suaka Pesisir (±827 Ha)',
    category: 'lindung',
    color: '#46b4be',
    borderColor: 'transparent',
    colorLabel: 'Biru Tosca (R:70 G:180 B:190)',
    description: 'Suaka pesisir dan perlindungan habitat pesisir selatan Kabupaten Purworejo.'
  },
  {
    code: 'SS',
    name: 'Sempadan Sungai (Bogowonto, Jali, Wawar)',
    category: 'lindung',
    color: '#0ea5e9',
    borderColor: '#0369a1',
    colorLabel: 'Biru Muda di sepanjang sungai',
    description: 'Perlindungan koridor sungai besar dan kecil (DAS Bogowonto, Jali, Cokroyasan, Wawar).'
  },
  {
    code: 'DW',
    name: 'Kawasan Sekitar Waduk / Bendungan Bener',
    category: 'lindung',
    color: '#60a5fa',
    borderColor: '#2563eb',
    colorLabel: 'Biru Muda',
    description: 'Zona perlindungan sempadan PSN Bendungan Bener (Kec. Bener) dan embung strategis.'
  },
  {
    code: 'LGE-4',
    name: 'Cagar Alam Geologi & Sekitar Mata Air',
    category: 'lindung',
    color: '#fef08a',
    borderColor: '#ca8a04',
    colorLabel: 'Kuning Pucat',
    patternLabel: 'Pola garis aksen resapan',
    description: 'Pelindungan 59 titik mata air, bentang alam karst Kaligesing, dan kawasan imbuhan air tanah.'
  },
  {
    code: 'CB',
    name: 'Kawasan Cagar Budaya (17 Situs)',
    category: 'lindung',
    color: '#b45309',
    borderColor: '#78350f',
    colorLabel: 'Simbol khusus (titik/ikon)',
    icon: '🏛️',
    description: '17 situs cagar budaya Kabupaten Purworejo (Masjid Agung, Museum Tosan Aji, Pendopo, dll.).'
  }
];

export const POLA_RUANG_BUDIDAYA_STANDAR: PolaRuangCategoryStandard[] = [
  {
    code: 'KHP',
    name: 'Kawasan Hutan Produksi',
    category: 'budidaya',
    color: '#4b9b37',
    borderColor: 'transparent',
    colorLabel: 'Hijau Hutan (HPT & HP)',
    subcategories: [
      {
        code: 'HPT',
        name: 'Kawasan Hutan Produksi Terbatas (±2.863 Ha)',
        color: '#4b9b37',
        borderColor: 'transparent',
        colorLabel: 'Hijau Hutan Gelap (R:75 G:155 B:55)'
      },
      {
        code: 'HP',
        name: 'Kawasan Hutan Produksi Tetap (±886 Ha)',
        color: '#69b437',
        borderColor: 'transparent',
        colorLabel: 'Hijau Hutan Terang (R:105 G:180 B:55)'
      }
    ],
    description: 'Hutan Produksi Terbatas (2.863 Ha) dan Hutan Produksi Tetap (886 Ha) di wilayah perbukitan utara & timur.'
  },
  {
    code: 'P-1',
    name: 'Kawasan Tanaman Pangan (KP2B ±29.273 Ha)',
    category: 'budidaya',
    color: '#c8f546',
    borderColor: 'transparent',
    colorLabel: 'Hijau Limau Terang (R:200 G:245 B:70)',
    description: 'Kawasan Pertanian Pangan Berkelanjutan (KP2B ±29.273 Ha dari ±29.785 Ha tanaman pangan) di 16 kecamatan.'
  },
  {
    code: 'P-2',
    name: 'Kawasan Hortikultura (±12.900 Ha)',
    category: 'budidaya',
    color: '#e6ff4b',
    borderColor: 'transparent',
    colorLabel: 'Kuning Limau Cerah (R:230 G:255 B:75)',
    description: 'Kawasan hortikultura unggulan daerah (durian, manggis, dukuh, sayuran) di perbukitan & dataran tengah.'
  },
  {
    code: 'KR',
    name: 'Kawasan Perkebunan Rakyat (±25.002 Ha)',
    category: 'budidaya',
    color: '#9bdc9b',
    borderColor: 'transparent',
    colorLabel: 'Hijau Pastel (R:155 G:220 B:155)',
    description: 'Kawasan perkebunan rakyat (kelapa, cengkeh, kopi, kakao & agroforestri) di Purworejo.'
  },
  {
    code: 'P-4',
    name: 'Kawasan Peternakan (±405 Ha)',
    category: 'budidaya',
    color: '#78350f',
    borderColor: '#451a03',
    colorLabel: 'Cokelat',
    description: 'Sentra peternakan Kambing Peranakan Etawa (Kaligesing) dan ternak unggulan di Loano & Pituruh.'
  },
  {
    code: 'IK-2',
    name: 'Kawasan Perikanan Budi Daya (±1.137 Ha)',
    category: 'budidaya',
    color: '#82b9d2',
    borderColor: 'transparent',
    colorLabel: 'Biru Baja Muda (R:130 G:185 B:210)',
    description: 'Tambak udang & budidaya ikan pesisir selatan serta PPI Kertojayan Grabag.'
  },
  {
    code: 'MN',
    name: 'Kawasan Pertambangan Batuan (±96 Ha)',
    category: 'budidaya',
    color: '#5f7391',
    borderColor: 'transparent',
    colorLabel: 'Abu-abu Kebiruan (R:95 G:115 B:145)',
    description: 'Wilayah Izin Usaha Pertambangan (WIUP) komoditas batuan di Kecamatan Bagelen sesuai Perda 10/2021.'
  },
  {
    code: 'PTL',
    name: 'Kawasan Pembangkit Tenaga Listrik',
    category: 'budidaya',
    color: '#eab308',
    borderColor: '#ca8a04',
    colorLabel: 'Simbol khusus (ikon listrik)',
    icon: '⚡',
    description: 'Gardu Induk Purworejo 150 kV, PLTM/PLTA Bendungan Bener, dan jaringan SUTT.'
  },
  {
    code: 'KPI',
    name: 'Kawasan Peruntukan Industri (±1.250 Ha)',
    category: 'budidaya',
    color: '#690000',
    borderColor: 'transparent',
    colorLabel: 'Merah Marun Gelap (R:105 G:0 B:0)',
    description: 'KSK Industri selatan (Grabag 498 Ha, Ngombol 294 Ha, Bayan 150 Ha, Purwodadi 130 Ha, dll.).'
  },
  {
    code: 'W',
    name: 'Kawasan Pariwisata & KSPN BOB',
    category: 'budidaya',
    color: '#ffa5ff',
    borderColor: 'transparent',
    colorLabel: 'Merah Muda Magenta (R:255 G:165 B:255)',
    description: 'Otorita Pariwisata Borobudur (BOB) Perbukitan Menoreh, Goa Seplawan, & Pantai Jatimalang–Ketawang.'
  },
  {
    code: 'PK',
    name: 'Permukiman Perkotaan (±9.654 Ha)',
    category: 'budidaya',
    color: '#f59b1e',
    borderColor: 'transparent',
    colorLabel: 'Oranye Cerah (R:245 G:155 B:30)',
    description: 'Kawasan permukiman perkotaan PKL Purworejo, PKL Kutoarjo, dan koridor Bayan–Purwodadi (Border City YIA).'
  },
  {
    code: 'PD',
    name: 'Permukiman Perdesaan (±18.863 Ha)',
    category: 'budidaya',
    color: '#eb9b3c',
    borderColor: 'transparent',
    colorLabel: 'Oranye Hangat (R:235 G:155 B:60)',
    description: 'Kawasan permukiman perdesaan tersebar di 469 desa pada 16 kecamatan Kabupaten Purworejo.'
  },
  {
    code: 'HK',
    name: 'Kawasan Pertahanan dan Keamanan (±71 Ha)',
    category: 'budidaya',
    color: '#9b00ff',
    borderColor: 'transparent',
    colorLabel: 'Ungu Terang (R:155 G:0 B:255)',
    description: 'Instalasi TNI/Polri (Yonif Mekanis 412, Secata Rindam IV/Diponegoro, Kodim 0708, Polres Purworejo).'
  }
];


export const CekItrPage: React.FC<CekItrPageProps> = ({
  onBackToHome,
  onOpenKkprCalc,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const inspectionMarkerRef = useRef<L.Marker | null>(null);
  const measureLineRef = useRef<L.Polyline | null>(null);
  const uploadedLayerRef = useRef<L.GeoJSON | null>(null);

  const desaGeoJsonLayerRef = useRef<L.GeoJSON | null>(null);
  const selectedDesaLayerRef = useRef<L.Path | null>(null);
  const desaLabelsLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const desaLabelEntriesRef = useRef<Array<{ name: string; latlng: L.LatLng; area: number; marker: L.Marker }>>([]);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const basemapLayersRef = useRef<L.Layer[]>([]);
  const pmtilesInstanceRef = useRef<pmtiles.PMTiles | null>(null);

  // Pola Ruang & Struktur Ruang Layer Refs
  const polaRuangLayerRef = useRef<L.GeoJSON | null>(null);
  const rdtrPwjKtaLayerRef = useRef<L.GeoJSON | null>(null);
  const rdtrYiaLayerRef = useRef<L.GeoJSON | null>(null);
  const strukturRuangLayerRef = useRef<L.GeoJSON | null>(null);
  const strukturPerkotaanLayerRef = useRef<L.GeoJSON | null>(null);

  // UI State matching Modern GIS Portal Reference
  const [activeDrawer, setActiveDrawer] = useState<DrawerTab | null>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 768 ? 'layer' : null
  );
  const [selectedBasemap, setSelectedBasemap] = useState<'osm' | 'satelit' | 'csrt2021' | 'topo'>('osm');
  const [currentZoom, setCurrentZoom] = useState<number>(11);
  const [isZoomingToCsrt, setIsZoomingToCsrt] = useState<boolean>(false);
  const [csrtLoadingTiles, setCsrtLoadingTiles] = useState<number>(0);
  const [csrtLoadedTiles, setCsrtLoadedTiles] = useState<number>(0);
  const [csrtTileError, setCsrtTileError] = useState<string | null>(null);
  const csrtLoadingCountRef = useRef<number>(0);
  const csrtLoadedCountRef = useRef<number>(0);
  const csrtLayerRef = useRef<L.GridLayer | null>(null);

  // Layer Controls State (Administrasi: Batas Desa & Label Nama Desa)
  const [showAdministrasi, setShowAdministrasi] = useState<boolean>(true);
  const [adminOpacity, setAdminOpacity] = useState<number>(0.75);
  const [showBatasDesa, setShowBatasDesa] = useState<boolean>(true);
  const [showLabelDesa, setShowLabelDesa] = useState<boolean>(true);
  const [isAdminLayersLoaded, setIsAdminLayersLoaded] = useState<boolean>(false);
  const showAdministrasiRef = useRef<boolean>(true);
  const showLabelDesaRef = useRef<boolean>(true);

  useEffect(() => {
    showAdministrasiRef.current = showAdministrasi;
  }, [showAdministrasi]);

  useEffect(() => {
    showLabelDesaRef.current = showLabelDesa;
  }, [showLabelDesa]);

  // Pola Ruang Layer & 3 Sub-Layers State (nonaktif saat awal dibuka, hanya Layer Administrasi yang menyala)
  const [showPolaRuang, setShowPolaRuang] = useState<boolean>(false);
  const [showPolaRtrw, setShowPolaRtrw] = useState<boolean>(false);
  const [showPolaRdtrPwjKta, setShowPolaRdtrPwjKta] = useState<boolean>(false);
  const [showPolaRdtrYia, setShowPolaRdtrYia] = useState<boolean>(false);
  const [polaRuangOpacity, setPolaRuangOpacity] = useState<number>(0.75);
  const [isPolaRuangLoaded, setIsPolaRuangLoaded] = useState<boolean>(false);
  const [polaRuangFileName, setPolaRuangFileName] = useState<string>('pola_ruang.json');
  const [polaRuangTotalFeatures, setPolaRuangTotalFeatures] = useState<number>(0);
  const [isRdtrPwjKtaLoaded, setIsRdtrPwjKtaLoaded] = useState<boolean>(false);
  const [rdtrPwjKtaFileName, setRdtrPwjKtaFileName] = useState<string>('RDTR_PWJ-KTA.json');
  const [rdtrPwjKtaTotalFeatures, setRdtrPwjKtaTotalFeatures] = useState<number>(0);
  const [isRdtrYiaLoaded, setIsRdtrYiaLoaded] = useState<boolean>(false);
  const [rdtrYiaFileName, setRdtrYiaFileName] = useState<string>('RDTR_Border.json');
  const [rdtrYiaTotalFeatures, setRdtrYiaTotalFeatures] = useState<number>(0);
  const [polaRuangSearch, setPolaRuangSearch] = useState<string>('');
  const [selectedPolaCodeFilter, setSelectedPolaCodeFilter] = useState<string | null>(null);
  const [polaRuangCounts, setPolaRuangCounts] = useState<Record<string, number>>({});

  // Struktur Ruang Layer & 2 Sub-Layers State (auto-loaded from /struktur_ruang.json & /STRUKTUR_PERKOTAAN.json, nonaktif saat awal dibuka)
  const [showStrukturRuang, setShowStrukturRuang] = useState<boolean>(false);
  const [showStrukturTransportasi, setShowStrukturTransportasi] = useState<boolean>(false);
  const [showStrukturPerkotaan, setShowStrukturPerkotaan] = useState<boolean>(false);
  const [strukturRuangOpacity, setStrukturRuangOpacity] = useState<number>(0.9);
  const [isStrukturRuangLoaded, setIsStrukturRuangLoaded] = useState<boolean>(false);
  const [strukturRuangFileName, setStrukturRuangFileName] = useState<string>('struktur_ruang.json');
  const [strukturRuangTotalFeatures, setStrukturRuangTotalFeatures] = useState<number>(0);
  const [isStrukturPerkotaanLoaded, setIsStrukturPerkotaanLoaded] = useState<boolean>(false);
  const [strukturPerkotaanFileName, setStrukturPerkotaanFileName] = useState<string>('STRUKTUR_PERKOTAAN.json');
  const [strukturPerkotaanTotalFeatures, setStrukturPerkotaanTotalFeatures] = useState<number>(0);
  const [strukturRuangSearch, setStrukturRuangSearch] = useState<string>('');

  // Measure / Tool Mode
  const [isMeasuring, setIsMeasuring] = useState<boolean>(false);
  const [measurePoints, setMeasurePoints] = useState<L.LatLng[]>([]);
  const [measureDistance, setMeasureDistance] = useState<number | null>(null);

  // Live Coordinates at bottom right (Kabupaten Purworejo)
  const [cursorCoords, setCursorCoords] = useState<{ lat: number; lng: number }>({
    lat: -7.7075,
    lng: 110.0153,
  });

  // Selected ITR & Modals
  const [selectedKecamatanName, setSelectedKecamatanName] = useState<string>('');
  const [selectedItr, setSelectedItr] = useState<ClickedItrResult | null>(null);
  const [coordQuery, setCoordQuery] = useState<string>('');
  const [coordSearchError, setCoordSearchError] = useState<string | null>(null);
  const [isCoordSearchOpen, setIsCoordSearchOpen] = useState<boolean>(false);
  const coordInputRef = useRef<HTMLInputElement | null>(null);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState<boolean>(false);
  const [isItbxModalOpen, setIsItbxModalOpen] = useState<boolean>(false);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState<boolean>(false);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [rtrwKetentuanRows, setRtrwKetentuanRows] = useState<RtrwKetentuanRow[]>(
    KETENTUAN_PEMANFAATAN_RTRW_CSV_DATA
  );
  const rdtrPwjIntensitasRef = useRef<RdtrIntensitasRow[]>(INTENSITAS_PWJ_KTA_FALLBACK);
  const rdtrBorderIntensitasRef = useRef<RdtrIntensitasRow[]>(INTENSITAS_BORDER_YIA_FALLBACK);

  const getRdtrItbxConfig = (sourceLayer?: string) => {
    const lower = (sourceLayer || '').toLowerCase();
    if (!lower.includes('rdtr')) return null;
    if (lower.includes('yia') || lower.includes('perbatasan') || lower.includes('border')) {
      return RDTR_ITBX_IFRAME_CONFIG.borderYia;
    }
    return RDTR_ITBX_IFRAME_CONFIG.pwjKta;
  };

  const handleOpenItbxModal = () => {
    soundEffects.playClick();
    setIsItbxModalOpen(true);
  };

  const enablePolaRuangLayer = () => {
    setShowPolaRuang(true);
    if (!showPolaRtrw && !showPolaRdtrPwjKta && !showPolaRdtrYia) {
      setShowPolaRtrw(true);
      if (isRdtrPwjKtaLoaded) setShowPolaRdtrPwjKta(true);
      if (isRdtrYiaLoaded) setShowPolaRdtrYia(true);
    }
  };

  const getDesaFeatureStyle = (): L.PathOptions => {
    return {
      color: '#facc15',
      weight: 1.5,
      dashArray: '5, 5',
      opacity: Math.min(1, adminOpacity + 0.2),
      fillColor: '#ffffff',
      fillOpacity: 0
    };
  };

  const clearSelectedDesaHighlight = () => {
    if (selectedDesaLayerRef.current && desaGeoJsonLayerRef.current) {
      try {
        desaGeoJsonLayerRef.current.resetStyle(selectedDesaLayerRef.current);
      } catch {
        // Ignore if layer was removed
      }
    }
    selectedDesaLayerRef.current = null;
  };

  const escapeHtml = (value: string): string =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const computeRingAreaAndCentroid = (ring: number[][]): { area: number; lng: number; lat: number } => {
    if (!ring || ring.length < 3) return { area: 0, lng: 0, lat: 0 };
    let twiceArea = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x0, y0] = ring[j];
      const [x1, y1] = ring[i];
      const f = x0 * y1 - x1 * y0;
      twiceArea += f;
      cx += (x0 + x1) * f;
      cy += (y0 + y1) * f;
    }
    if (Math.abs(twiceArea) < 1e-12) {
      let sumX = 0;
      let sumY = 0;
      for (const [x, y] of ring) {
        sumX += x;
        sumY += y;
      }
      return { area: 0, lng: sumX / ring.length, lat: sumY / ring.length };
    }
    return {
      area: Math.abs(twiceArea) / 2,
      lng: cx / (3 * twiceArea),
      lat: cy / (3 * twiceArea)
    };
  };

  const getDesaLabelPoint = (feature: any): { lat: number; lng: number; area: number } | null => {
    const geom = feature?.geometry;
    if (!geom) return null;

    let targetRings: number[][][] | null = null;
    if (geom.type === 'Polygon' && Array.isArray(geom.coordinates) && geom.coordinates.length > 0) {
      targetRings = geom.coordinates;
    } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates) && geom.coordinates.length > 0) {
      let maxArea = -1;
      for (const poly of geom.coordinates) {
        if (!Array.isArray(poly) || !poly[0]) continue;
        const { area } = computeRingAreaAndCentroid(poly[0]);
        if (area > maxArea) {
          maxArea = area;
          targetRings = poly;
        }
      }
    }

    if (!targetRings || !targetRings[0] || targetRings[0].length === 0) return null;

    const outerRing = targetRings[0];
    const { area, lng, lat } = computeRingAreaAndCentroid(outerRing);

    if (Number.isFinite(lat) && Number.isFinite(lng) && isPointInPolygonCoords(lng, lat, targetRings)) {
      return { lat, lng, area };
    }

    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const [x, y] of outerRing) {
      if (x < minLng) minLng = x;
      if (x > maxLng) maxLng = x;
      if (y < minLat) minLat = y;
      if (y > maxLat) maxLat = y;
    }

    const centerLng = (minLng + maxLng) / 2;
    const centerLat = (minLat + maxLat) / 2;
    let bestPoint: { lat: number; lng: number } | null = null;
    let bestDist = Infinity;

    for (let gx = 1; gx <= 5; gx++) {
      for (let gy = 1; gy <= 5; gy++) {
        const testLng = minLng + ((maxLng - minLng) * gx) / 6;
        const testLat = minLat + ((maxLat - minLat) * gy) / 6;
        if (isPointInPolygonCoords(testLng, testLat, targetRings)) {
          const dist = Math.hypot(testLng - centerLng, testLat - centerLat);
          if (dist < bestDist) {
            bestDist = dist;
            bestPoint = { lat: testLat, lng: testLng };
          }
        }
      }
    }

    if (bestPoint) {
      return { lat: bestPoint.lat, lng: bestPoint.lng, area };
    }
    return { lat: centerLat, lng: centerLng, area };
  };

  const syncDesaLabels = (map: L.Map | null | undefined) => {
    const labelGroup = desaLabelsLayerGroupRef.current;
    if (!labelGroup || !isMapAlive(map)) return;

    const visible = showAdministrasiRef.current && showLabelDesaRef.current;
    if (!visible) {
      if (map.hasLayer(labelGroup)) {
        map.removeLayer(labelGroup);
      }
      return;
    }

    if (!map.hasLayer(labelGroup)) {
      labelGroup.addTo(map);
    }

    const zoom = map.getZoom();
    const mapSize = map.getSize();
    const entries = desaLabelEntriesRef.current;
    if (!entries.length || mapSize.x === 0 || mapSize.y === 0) return;

    const isZoomedIn = zoom >= 13;
    const padX = zoom <= 10 ? 28 : zoom === 11 ? 18 : zoom === 12 ? 10 : 4;
    const padY = zoom <= 10 ? 14 : zoom === 11 ? 10 : zoom === 12 ? 6 : 3;
    const charWidth = isZoomedIn ? 6.8 : 6.1;
    const estHeight = isZoomedIn ? 18 : 15;

    const placedBoxes: Array<{ left: number; right: number; top: number; bottom: number }> = [];

    for (const entry of entries) {
      const pt = map.latLngToContainerPoint(entry.latlng);
      const inView =
        pt.x >= -70 &&
        pt.x <= mapSize.x + 70 &&
        pt.y >= -35 &&
        pt.y <= mapSize.y + 35;

      let shouldShow = false;
      if (inView) {
        const estWidth = Math.max(40, entry.name.length * charWidth + 10);
        const halfW = estWidth / 2 + padX;
        const halfH = estHeight / 2 + padY;
        const left = pt.x - halfW;
        const right = pt.x + halfW;
        const top = pt.y - halfH;
        const bottom = pt.y + halfH;

        let overlaps = false;
        for (let i = 0; i < placedBoxes.length; i++) {
          const b = placedBoxes[i];
          if (left < b.right && right > b.left && top < b.bottom && bottom > b.top) {
            overlaps = true;
            break;
          }
        }

        if (!overlaps) {
          placedBoxes.push({ left, right, top, bottom });
          shouldShow = true;
        }
      }

      const isAdded = labelGroup.hasLayer(entry.marker);
      if (shouldShow) {
        const el = entry.marker.getElement();
        const span = el?.querySelector('.desa-label-halo');
        if (span) {
          span.classList.toggle('desa-label-halo--zoomed', isZoomedIn);
        }
        if (!isAdded) {
          labelGroup.addLayer(entry.marker);
          const addedEl = entry.marker.getElement();
          const addedSpan = addedEl?.querySelector('.desa-label-halo');
          if (addedSpan) {
            addedSpan.classList.toggle('desa-label-halo--zoomed', isZoomedIn);
          }
        }
      } else if (isAdded) {
        labelGroup.removeLayer(entry.marker);
      }
    }
  };

  const isMapAlive = (map: L.Map | null | undefined): map is L.Map => {
    if (!map || mapInstanceRef.current !== map) return false;
    const internal = map as unknown as { _mapPane?: HTMLElement; _container?: HTMLElement };
    return Boolean(internal._mapPane && internal._container && internal._container.isConnected);
  };

  const safeFitBounds = (
    map: L.Map | null | undefined,
    bounds: L.LatLngBoundsExpression,
    options?: L.FitBoundsOptions
  ) => {
    if (!isMapAlive(map)) return;
    try {
      const latLngBounds = bounds instanceof L.LatLngBounds ? bounds : L.latLngBounds(bounds);
      if (!latLngBounds.isValid()) return;
      map.fitBounds(latLngBounds, options);
    } catch (err) {
      console.warn('fitBounds dilewati karena status peta tidak aktif:', err);
    }
  };

  // Initialize Leaflet Map (Kabupaten Purworejo)
  useEffect(() => {
    if (!mapContainerRef.current) return;
    if (mapInstanceRef.current) return;

    let isActive = true;
    const abortController = new AbortController();

    const initialCenter: [number, number] = [-7.7075, 110.0153];
    const initialZoom = 11;
    const purworejoBounds: L.LatLngBoundsExpression = [[-7.91, 109.78], [-7.50, 110.16]];

    const map = L.map(mapContainerRef.current, {
      center: initialCenter,
      zoom: initialZoom,
      minZoom: 9,
      maxZoom: 22,
      zoomControl: false,
      attributionControl: false
    });
    mapInstanceRef.current = map;

    // Basemap: Default Clean OpenStreetMap (zIndex di bawah overlay RTRW/RDTR & poligon analisis)
    const tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 22,
      maxNativeZoom: 19,
      zIndex: 1,
    }).addTo(map);
    tileLayerRef.current = tileLayer;
    basemapLayersRef.current = [tileLayer];

    // Pane khusus untuk layer CSRT21 (di atas tilePane default, di bawah overlay RTRW/RDTR & analisis)
    ensureCsrt21Pane(map);

    // Pantau level zoom lewat zoomend tanpa mengganggu listener peta yang sudah ada
    const handleZoomChange = () => {
      if (!isActive || !isMapAlive(map)) return;
      const nextZoom = map.getZoom();
      setCurrentZoom(nextZoom);
      if (nextZoom < 19) {
        csrtLoadingCountRef.current = 0;
        csrtLoadedCountRef.current = 0;
        setCsrtLoadingTiles(0);
        setCsrtLoadedTiles(0);
        setCsrtTileError(null);
      }
    };
    setCurrentZoom(map.getZoom());
    map.on('zoomend', handleZoomChange);

    // Track Cursor Coordinates
    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      setCursorCoords({
        lat: Number(e.latlng.lat.toFixed(5)),
        lng: Number(e.latlng.lng.toFixed(5)),
      });
    });

    // Dedicated Pane for Village Name Halo Labels (above polygons, below markers/popups, click-through)
    const desaLabelPane = map.createPane('desaLabelPane');
    desaLabelPane.style.zIndex = '460';
    desaLabelPane.style.pointerEvents = 'none';

    const desaLabelsGroup = L.layerGroup().addTo(map);
    desaLabelsLayerGroupRef.current = desaLabelsGroup;

    // Load Official Purworejo Masking Polygon
    fetch('/bone_bolango_mask.geojson', { signal: abortController.signal })
      .then((res) => (res.ok && (res.headers.get('content-type') || '').includes('json') ? res.json() : null))
      .then((maskData) => {
        if (!isActive || !isMapAlive(map)) return;
        if (!maskData || !Array.isArray(maskData.features) || maskData.features.length === 0) return;
        L.geoJSON(maskData, {
          style: {
            color: '#0f172a',
            weight: 2,
            opacity: 0.9,
            fillColor: '#0f172a',
            fillOpacity: 0.25
          },
          interactive: false
        }).addTo(map);
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        console.warn('Masking Purworejo belum termuat:', err);
      });

    // Load Batas Administrasi Desa langsung dari GitHub
    const ADMIN_DESA_GITHUB_URL =
      'https://raw.githubusercontent.com/rdtrprojo123-glitch/SinTaru_Studio2/main/public/Adm_Desa_AR.json';

    const loadAdminGeoJson = async () => {
      const tryFetch = async (url: string) => {
        try {
          const res = await fetch(url, { signal: abortController.signal });
          if (!res.ok) return null;
          const text = await res.text();
          const parsed = JSON.parse(text);
          return parsed && Array.isArray(parsed.features) && parsed.features.length > 0 ? parsed : null;
        } catch (err: any) {
          if (err?.name === 'AbortError') throw err;
          return null;
        }
      };

      const desaData = await tryFetch('/Adm_Desa_AR.json').then((d) => {
        if (!isActive) return null;
        return d || tryFetch(ADMIN_DESA_GITHUB_URL);
      });

      if (!isActive || !isMapAlive(map)) return;

      if (!desaData) {
        safeFitBounds(map, purworejoBounds, { padding: [25, 25], animate: false });
        return;
      }

      const labelEntries: Array<{ name: string; latlng: L.LatLng; area: number; marker: L.Marker }> = [];

      const desaLayer = L.geoJSON(desaData, {
        style: () => getDesaFeatureStyle(),
        onEachFeature: (feature, layer) => {
          const p = feature?.properties || {};
          const { admName } = extractAdminFeatureProps(p);
          const desaName = p.WADMKD ? String(p.WADMKD) : (p.WADMKK ? String(p.WADMKK) : '-');
          const kecName = p.WADMKC ? String(p.WADMKC) : admName;

          if (desaName && desaName !== '-') {
            const labelPt = getDesaLabelPoint(feature);
            if (labelPt) {
              const marker = L.marker([labelPt.lat, labelPt.lng], {
                pane: 'desaLabelPane',
                interactive: false,
                keyboard: false,
                icon: L.divIcon({
                  className: 'desa-label-marker',
                  html: `<span class="desa-label-halo">${escapeHtml(desaName)}</span>`,
                  iconSize: [0, 0],
                  iconAnchor: [0, 0]
                })
              });
              labelEntries.push({
                name: desaName,
                latlng: L.latLng(labelPt.lat, labelPt.lng),
                area: labelPt.area,
                marker
              });
            }
          }

          const desaPopupHtml = `<div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif; padding: 3px 6px; color: #0f172a;">
            <div style="font-size: 11.5px; font-weight: 800; color: #0f172a;">Desa ${escapeHtml(desaName)}</div>
            <div style="font-size: 10.5px; color: #475569; margin-top: 1px;">Kec. ${escapeHtml(kecName)}</div>
          </div>`;

          layer.on({
            click: (e) => {
              if (!isMapAlive(map)) return;
              L.DomEvent.stopPropagation(e);
              soundEffects.playClick();

              const target = e.target as L.Path;
              clearSelectedDesaHighlight();
              target.setStyle({
                weight: 2.4,
                color: '#fde047',
                dashArray: '5, 5',
                fillOpacity: 0.16
              });
              selectedDesaLayerRef.current = target;

              const targetLatLng = e.latlng || (layer as L.Polygon).getBounds().getCenter();
              setSelectedKecamatanName(kecName);
              setSelectedItr(null);
              setActiveDrawer(null);
              if (inspectionMarkerRef.current) {
                map.removeLayer(inspectionMarkerRef.current);
                inspectionMarkerRef.current = null;
              }
              L.popup({ closeButton: true, autoPan: true })
                .setLatLng(targetLatLng)
                .setContent(desaPopupHtml)
                .openOn(map);
            }
          });
        }
      });

      if (!isActive || !isMapAlive(map)) return;
      labelEntries.sort((a, b) => b.area - a.area);
      desaLabelEntriesRef.current = labelEntries;

      desaLayer.addTo(map);
      desaGeoJsonLayerRef.current = desaLayer;
      desaLayer.bringToFront();

      const fitTarget = desaGeoJsonLayerRef.current;
      if (fitTarget && fitTarget.getLayers().length > 0 && fitTarget.getBounds().isValid()) {
        safeFitBounds(map, fitTarget.getBounds(), { padding: [25, 25], animate: false });
      } else {
        safeFitBounds(map, purworejoBounds, { padding: [25, 25], animate: false });
      }
      syncDesaLabels(map);
      setIsAdminLayersLoaded(true);
    };

    loadAdminGeoJson().catch((err) => {
      if (err?.name === 'AbortError' || !isActive || !isMapAlive(map)) return;
      console.warn('Gagal memuat GeoJSON Purworejo:', err);
      safeFitBounds(map, purworejoBounds, { padding: [25, 25], animate: false });
    });

    const handleSyncLabels = () => {
      if (isActive && isMapAlive(map)) {
        syncDesaLabels(map);
      }
    };
    map.on('zoomend', handleSyncLabels);
    map.on('moveend', handleSyncLabels);
    map.on('popupclose', () => {
      clearSelectedDesaHighlight();
    });

    // Map Click: Deselect inspection & desa highlight
    map.on('click', () => {
      clearSelectedDesaHighlight();
      setSelectedItr(null);
    });

    const handleMapResize = () => {
      if (isActive && isMapAlive(map)) {
        map.invalidateSize();
        syncDesaLabels(map);
      }
    };
    window.addEventListener('resize', handleMapResize);
    window.addEventListener('orientationchange', handleMapResize);

    const timer = setTimeout(() => {
      if (isActive && isMapAlive(map)) {
        map.invalidateSize();
        syncDesaLabels(map);
      }
    }, 200);

    return () => {
      isActive = false;
      abortController.abort();
      clearTimeout(timer);
      window.removeEventListener('resize', handleMapResize);
      window.removeEventListener('orientationchange', handleMapResize);
      map.off('zoomend', handleZoomChange);
      map.off('zoomend', handleSyncLabels);
      map.off('moveend', handleSyncLabels);
      basemapLayersRef.current.forEach((layer) => {
        try {
          if (map.hasLayer(layer)) map.removeLayer(layer);
        } catch {
          // abaikan saat pembersihan
        }
      });
      basemapLayersRef.current = [];
      try {
        map.stop();
        map.remove();
      } catch (err) {
        console.warn('Pembersihan peta dilewati:', err);
      }
      if (mapInstanceRef.current === map) {
        mapInstanceRef.current = null;
      }
      desaGeoJsonLayerRef.current = null;
      selectedDesaLayerRef.current = null;
      desaLabelsLayerGroupRef.current = null;
      desaLabelEntriesRef.current = [];
      tileLayerRef.current = null;
      inspectionMarkerRef.current = null;
      measureLineRef.current = null;
      uploadedLayerRef.current = null;
    };
  }, []);

  // Update styles & visibility for Batas Administrasi Desa & Label Nama Desa
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!isMapAlive(map)) return;

    if (desaGeoJsonLayerRef.current) {
      if (!showAdministrasi || !showBatasDesa) {
        clearSelectedDesaHighlight();
        if (map.hasLayer(desaGeoJsonLayerRef.current)) {
          map.removeLayer(desaGeoJsonLayerRef.current);
        }
      } else {
        if (!map.hasLayer(desaGeoJsonLayerRef.current)) {
          desaGeoJsonLayerRef.current.addTo(map);
        }
        desaGeoJsonLayerRef.current.options.style = () => getDesaFeatureStyle();
        desaGeoJsonLayerRef.current.setStyle(() => getDesaFeatureStyle());
        desaGeoJsonLayerRef.current.bringToFront();
      }
    }

    const labelPane = map.getPane('desaLabelPane');
    if (labelPane) {
      labelPane.style.opacity = String(Math.min(1, adminOpacity + 0.25));
    }
    syncDesaLabels(map);

    if (polaRuangLayerRef.current && map.hasLayer(polaRuangLayerRef.current)) {
      polaRuangLayerRef.current.bringToFront();
    }
    if (rdtrPwjKtaLayerRef.current && map.hasLayer(rdtrPwjKtaLayerRef.current)) {
      rdtrPwjKtaLayerRef.current.bringToFront();
    }
    if (rdtrYiaLayerRef.current && map.hasLayer(rdtrYiaLayerRef.current)) {
      rdtrYiaLayerRef.current.bringToFront();
    }
    if (strukturRuangLayerRef.current && map.hasLayer(strukturRuangLayerRef.current)) {
      strukturRuangLayerRef.current.bringToFront();
    }
    if (strukturPerkotaanLayerRef.current && map.hasLayer(strukturPerkotaanLayerRef.current)) {
      strukturPerkotaanLayerRef.current.bringToFront();
    }
  }, [showAdministrasi, adminOpacity, showBatasDesa, showLabelDesa, isAdminLayersLoaded]);

  // Pola Ruang 3 Sub-Layers Visibility & Opacity Effect
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!isMapAlive(map)) return;
    const styleFn = (feature: any) => getPolaRuangFeatureStyle(feature, polaRuangOpacity);

    const syncPolaSubLayer = (layer: L.GeoJSON | null, visible: boolean) => {
      if (!layer) return;
      if (!visible) {
        if (map.hasLayer(layer)) {
          map.removeLayer(layer);
        }
      } else {
        if (!map.hasLayer(layer)) {
          layer.addTo(map);
        }
        layer.options.style = styleFn;
        layer.setStyle(styleFn);
        layer.bringToFront();
      }
    };

    syncPolaSubLayer(polaRuangLayerRef.current, showPolaRuang && showPolaRtrw);
    syncPolaSubLayer(rdtrPwjKtaLayerRef.current, showPolaRuang && showPolaRdtrPwjKta);
    syncPolaSubLayer(rdtrYiaLayerRef.current, showPolaRuang && showPolaRdtrYia);

    if (strukturRuangLayerRef.current && map.hasLayer(strukturRuangLayerRef.current)) {
      strukturRuangLayerRef.current.bringToFront();
    }
    if (strukturPerkotaanLayerRef.current && map.hasLayer(strukturPerkotaanLayerRef.current)) {
      strukturPerkotaanLayerRef.current.bringToFront();
    }
  }, [
    showPolaRuang,
    showPolaRtrw,
    showPolaRdtrPwjKta,
    showPolaRdtrYia,
    polaRuangOpacity,
    selectedPolaCodeFilter,
    isPolaRuangLoaded,
    isRdtrPwjKtaLoaded,
    isRdtrYiaLoaded
  ]);

  // Struktur Ruang 2 Sub-Layers Visibility & Opacity Effect
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!isMapAlive(map)) return;

    const syncStrukturSubLayer = (layer: L.GeoJSON | null, visible: boolean) => {
      if (!layer) return;
      if (!visible) {
        if (map.hasLayer(layer)) {
          map.removeLayer(layer);
        }
      } else {
        if (!map.hasLayer(layer)) {
          layer.addTo(map);
        }
        const styleFn = (feature: any) => getStrukturRuangFeatureStyle(feature);
        layer.options.style = styleFn;
        layer.setStyle(styleFn);
        layer.eachLayer((subLayer: any) => {
          if (typeof subLayer.setOpacity === 'function') {
            subLayer.setOpacity(strukturRuangOpacity);
          }
        });
        layer.bringToFront();
      }
    };

    syncStrukturSubLayer(strukturRuangLayerRef.current, showStrukturRuang && showStrukturTransportasi);
    syncStrukturSubLayer(strukturPerkotaanLayerRef.current, showStrukturRuang && showStrukturPerkotaan);
  }, [
    showStrukturRuang,
    showStrukturTransportasi,
    showStrukturPerkotaan,
    strukturRuangOpacity,
    isStrukturRuangLoaded,
    isStrukturPerkotaanLoaded
  ]);

  // Helper for Pola Ruang Polygons Style matching QGIS RTRW symbology (solid fill, no outline unless fallback/filtered)
  const getPolaRuangFeatureStyle = (feature: any, opacity: number): L.PathOptions => {
    const c = classifyPolaRuangFeature(feature);
    const isMatchedFilter = Boolean(
      selectedPolaCodeFilter && (c.code === selectedPolaCodeFilter || c.subCode === selectedPolaCodeFilter)
    );
    const isFilteredOut = Boolean(selectedPolaCodeFilter && !isMatchedFilter);

    if (isFilteredOut) {
      return {
        stroke: true,
        color: '#94a3b8',
        weight: 0.7,
        dashArray: c.dashArray || undefined,
        fillColor: '#cbd5e1',
        fillOpacity: 0.2,
        opacity: 0.35
      };
    }

    if (isMatchedFilter) {
      return {
        stroke: true,
        color: '#0f172a',
        weight: 2.2,
        dashArray: c.dashArray || undefined,
        fillColor: c.color,
        fillOpacity: opacity,
        opacity: 0.95
      };
    }

    const hasBorder = Boolean(c.borderColor && c.borderColor !== 'transparent');
    return {
      stroke: hasBorder,
      color: hasBorder ? c.borderColor : 'transparent',
      weight: hasBorder ? 0.9 : 0,
      dashArray: c.dashArray || undefined,
      fillColor: c.color,
      fillOpacity: opacity,
      opacity: hasBorder ? 0.85 : 0
    };
  };

  // Helper for Struktur Ruang Features Style matching RTRW Standard (Sistem Jaringan Transportasi)
  const getStrukturRuangFeatureStyle = (feature: any) => {
    const cat = feature?.properties?._srCategory || '';
    const name = (feature?.properties?.NAMOBJ || feature?.properties?.NAMA_ || feature?.properties?.REMARK || '').toLowerCase();
    const op = strukturRuangOpacity;

    // 1. Transportasi Darat (9 kelas Sistem Jaringan Transportasi + fallback)
    if (name.includes('arteri') || name.includes('jkp-1') || name.includes('lintas')) {
      return { color: '#dc2626', weight: 4, opacity: op }; // Jalan Arteri Primer: Garis tebal Merah
    }
    if (name.includes('kolektor primer') || name.includes('jkp-2')) {
      return { color: '#ea580c', weight: 3.2, opacity: op }; // Jalan Kolektor Primer: Garis tebal Oranye
    }
    if (name.includes('kolektor sekunder')) {
      return { color: '#f59e0b', weight: 2.5, opacity: op }; // Jalan Kolektor Sekunder: Garis Amber
    }
    if (name.includes('kolektor')) {
      return { color: '#ea580c', weight: 3, opacity: op };
    }
    if (name.includes('strategis')) {
      return { color: '#16a34a', weight: 2.5, dashArray: '6, 4', opacity: op }; // Jalan Strategis: Garis putus-putus Hijau
    }
    if (name.includes('kereta') || name.includes('ka ') || name.includes('rel')) {
      return { color: '#0f172a', weight: 2.8, dashArray: '8, 4', opacity: op }; // Jaringan Jalur Kereta Api Antarkota: Putus-putus Hitam
    }
    if (name.includes('lokal primer')) {
      return { color: '#eab308', weight: 2, opacity: op }; // Jalan Lokal Primer: Kuning Emas
    }
    if (name.includes('lokal sekunder') || name.includes('lokal')) {
      return { color: '#ca8a04', weight: 1.5, opacity: op }; // Jalan Lokal Sekunder: Kuning Kecokelatan
    }
    if (name.includes('lingkungan')) {
      return { color: '#64748b', weight: 1.2, opacity: Math.max(0.25, op * 0.85) }; // Jalan Lingkungan Sekunder: Abu-abu Slate
    }
    if (name.includes('khusus')) {
      return { color: '#7c3aed', weight: 2.2, dashArray: '4, 3', opacity: op }; // Jalan Khusus: Putus-putus Ungu
    }
    if (name.includes('sekunder')) {
      return { color: '#facc15', weight: 1.6, opacity: op };
    }

    // 2. Transportasi Laut
    if (name.includes('pelayaran') || name.includes('alur')) {
      return { color: '#2563eb', weight: 2.2, dashArray: '6, 4', opacity: 0.95 }; // Alur Pelayaran: Putus-putus Biru
    }

    // 3. Jaringan Energi
    if (name.includes('sutt') || name.includes('sutet') || name.includes('tegangan tinggi') || name.includes('tegangan ekstra')) {
      return { color: '#dc2626', weight: 2.5, opacity: 0.95 }; // SUTT: Garis lurus panjang Merah
    }
    if (name.includes('sutm') || name.includes('tegangan menengah')) {
      return { color: '#2563eb', weight: 2, opacity: 0.95 }; // SUTM: Garis lurus panjang Biru
    }

    // 4. Telekomunikasi
    if (cat === 'telekomunikasi' || name.includes('telekomunikasi') || name.includes('serat optik') || name.includes('fiber')) {
      return { color: '#16a34a', weight: 2, dashArray: '5, 3', opacity: 0.95 }; // Serat Optik: Putus-putus Hijau
    }

    // 5. Sumber Daya Air
    if (name.includes('irigasi primer') || name.includes('primer')) {
      return { color: '#0284c7', weight: 3.5, opacity: 0.95 }; // Irigasi Primer: Garis biru tebal
    }
    if (name.includes('irigasi sekunder') || name.includes('sekunder') || name.includes('tanggul')) {
      return { color: '#38bdf8', weight: 2, opacity: 0.9 }; // Irigasi Sekunder: Garis biru tipis
    }
    if (name.includes('air baku') || name.includes('spam') || name.includes('bersih')) {
      return { color: '#0ea5e9', weight: 2.2, dashArray: '6, 3', opacity: 0.9 }; // Air Baku SPAM: Putus-putus Biru
    }
    if (cat === 'sumber_daya_air') {
      return { color: '#0284c7', weight: 2.5, opacity: 0.9 };
    }

    // 6. Prasarana Lainnya
    if (name.includes('evakuasi') || name.includes('bencana')) {
      return { color: '#f97316', weight: 2.5, dashArray: '6, 3', opacity: 0.95 }; // Jalur Evakuasi Bencana: Putus-putus Oranye/Merah
    }

    return { color: '#64748b', weight: 1.8, opacity: 0.85 };
  };

  // Helper to create point marker icon for Struktur Ruang
  const getStrukturRuangPointMarker = (feature: any, latlng: L.LatLng) => {
    const cat = feature?.properties?._srCategory || '';
    const rawName = feature?.properties?.NAMOBJ || feature?.properties?.NAMA_ || feature?.properties?.REMARK || '';
    const name = rawName.toLowerCase();
    const ket = feature?.properties?.KETOBJ || feature?.properties?.KETERANGAN || '';

    // 1. Sistem Perkotaan (Pusat Pelayanan) - Simbol Segitiga Berwarna-warni
    if (cat === 'pusat_permukiman' || name.includes('pkl') || name.includes('ppk') || name.includes('ppl')) {
      const isPkl = name.includes('pkl') || name.includes('kegiatan lokal');
      const isPpk = name.includes('ppk') || name.includes('pelayanan kawasan');
      const color = isPkl ? '#EF4444' : isPpk ? '#3B82F6' : '#10B981';
      const label = isPkl ? 'PKL' : isPpk ? 'PPK' : 'PPL';
      const tooltipTitle = isPkl
        ? 'Pusat Kegiatan Lokal (PKL)'
        : isPpk
        ? 'Pusat Pelayanan Kawasan (PPK)'
        : 'Pusat Pelayanan Lingkungan (PPL)';

      const triangleIcon = L.divIcon({
        className: 'sr-triangle-marker',
        html: `<div style="display:flex; flex-direction:column; align-items:center; cursor:pointer;">
          <svg width="26" height="26" viewBox="0 0 24 24" style="filter: drop-shadow(0 2px 4px rgba(0,0,0,0.35));">
            <polygon points="12,2 23,21 1,21" fill="${color}" stroke="#ffffff" stroke-width="2" />
          </svg>
          <span style="font-size:9px; font-weight:900; color:#ffffff; background-color:${color}; padding:0px 4px; border-radius:3px; margin-top:-3px; border:1px solid #ffffff; box-shadow:0 1px 3px rgba(0,0,0,0.25);">${label}</span>
        </div>`,
        iconSize: [26, 32],
        iconAnchor: [13, 19]
      });

      return L.marker(latlng, { icon: triangleIcon }).bindTooltip(
        `<div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif; font-size: 11.5px; color: #0f172a; padding: 2px;">
          <strong style="color: ${color}; font-size: 12px; font-weight: 800; display: block;">${tooltipTitle}</strong>
        </div>`,
        { sticky: true }
      );
    }

    // 2. Simpul Transportasi (Terminal B, Terminal C, Stasiun KA, Pelabuhan Pengumpan, Terminal Khusus)
    if (name.includes('terminal') && (name.includes('tipe b') || name.includes(' b'))) {
      const iconB = L.divIcon({
        className: 'sr-node-marker',
        html: `<div style="width:20px; height:20px; background:#000000; color:#ffffff; font-weight:900; font-size:11px; display:flex; align-items:center; justify-content:center; border-radius:3px; border:1.5px solid #ffffff; box-shadow:0 2px 4px rgba(0,0,0,0.3);">B</div>`,
        iconSize: [20, 20],
        iconAnchor: [10, 10]
      });
      return L.marker(latlng, { icon: iconB }).bindTooltip(`<strong>Terminal Penumpang Tipe B</strong>`, { sticky: true });
    }

    if (name.includes('terminal') && (name.includes('tipe c') || name.includes(' c'))) {
      const iconC = L.divIcon({
        className: 'sr-node-marker',
        html: `<div style="width:20px; height:20px; background:#000000; color:#ffffff; font-weight:900; font-size:11px; display:flex; align-items:center; justify-content:center; border-radius:3px; border:1.5px solid #ffffff; box-shadow:0 2px 4px rgba(0,0,0,0.3);">C</div>`,
        iconSize: [20, 20],
        iconAnchor: [10, 10]
      });
      return L.marker(latlng, { icon: iconC }).bindTooltip(`<strong>Terminal Penumpang Tipe C</strong>`, { sticky: true });
    }

    if (name.includes('stasiun')) {
      const iconRail = L.divIcon({
        className: 'sr-node-marker',
        html: `<div style="width:22px; height:22px; background:#0f172a; color:#ffffff; font-size:12px; display:flex; align-items:center; justify-content:center; border-radius:50%; border:2px solid #ffffff; box-shadow:0 2px 4px rgba(0,0,0,0.3);">🚆</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      });
      return L.marker(latlng, { icon: iconRail }).bindTooltip(`<strong>Stasiun Kereta Api</strong><br/>Jalur Lintas Selatan Jawa (Kutoarjo–Purworejo)`, { sticky: true });
    }

    if (name.includes('pelabuhan pengumpan') || name.includes('pengumpan') || name.includes('ppi')) {
      const iconPort = L.divIcon({
        className: 'sr-node-marker',
        html: `<div style="width:22px; height:22px; background:#2563eb; color:#ffffff; font-size:12px; display:flex; align-items:center; justify-content:center; border-radius:50%; border:2px solid #ffffff; box-shadow:0 2px 4px rgba(0,0,0,0.3);">⚓</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      });
      return L.marker(latlng, { icon: iconPort }).bindTooltip(`<strong>Pelabuhan Perikanan Pantai (PPI) Kertojayan</strong>`, { sticky: true });
    }

    if (name.includes('terminal khusus') || name.includes('pelabuhan khusus')) {
      const iconSpec = L.divIcon({
        className: 'sr-node-marker',
        html: `<div style="width:14px; height:14px; background:#000000; border:1.5px solid #ffffff; box-shadow:0 2px 4px rgba(0,0,0,0.3); border-radius:2px;"></div>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7]
      });
      return L.marker(latlng, { icon: iconSpec }).bindTooltip(`<strong>Terminal / Prasarana Khusus</strong><br/>Perikanan & Logistik Industri Selatan`, { sticky: true });
    }

    // 3. Jaringan Energi
    if (name.includes('gardu') || name.includes('plta') || name.includes('pltu') || name.includes('pltp') || name.includes('pltmh') || name.includes('plts') || name.includes('pltm')) {
      const iconPower = L.divIcon({
        className: 'sr-node-marker',
        html: `<div style="width:22px; height:22px; background:#eab308; color:#000000; font-size:12px; display:flex; align-items:center; justify-content:center; border-radius:50%; border:2px solid #ffffff; box-shadow:0 2px 4px rgba(0,0,0,0.3); font-weight:bold;">⚡</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      });
      return L.marker(latlng, { icon: iconPower }).bindTooltip(`<strong>[Energi] ${rawName}</strong><br/>${ket}`, { sticky: true });
    }

    // 4. Telekomunikasi (Menara BTS)
    if (name.includes('bts') || name.includes('menara') || cat === 'telekomunikasi') {
      const iconBts = L.divIcon({
        className: 'sr-node-marker',
        html: `<div style="width:22px; height:22px; background:#dc2626; color:#ffffff; font-size:12px; display:flex; align-items:center; justify-content:center; border-radius:50%; border:2px solid #ffffff; box-shadow:0 2px 4px rgba(0,0,0,0.3);">🗼</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      });
      return L.marker(latlng, { icon: iconBts }).bindTooltip(`<strong>Menara BTS (Jaringan Bergerak)</strong>`, { sticky: true });
    }

    // 5. Sumber Daya Air (Bendungan Bener, Waduk, Embung)
    if (name.includes('bendungan') || name.includes('waduk') || name.includes('embung') || cat === 'titik_sda') {
      const iconDam = L.divIcon({
        className: 'sr-node-marker',
        html: `<div style="width:22px; height:22px; background:#0284c7; color:#ffffff; font-size:12px; display:flex; align-items:center; justify-content:center; border-radius:6px; border:2px solid #ffffff; box-shadow:0 2px 4px rgba(0,0,0,0.3);">🌊</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      });
      return L.marker(latlng, { icon: iconDam }).bindTooltip(`<strong>Bendungan / Prasarana SDA</strong><br/>${rawName}`, { sticky: true });
    }

    // 6. Prasarana Lainnya (TPA, IPAL, B3, Evakuasi)
    if (name.includes('tpa') || name.includes('sampah')) {
      const iconTpa = L.divIcon({
        className: 'sr-node-marker',
        html: `<div style="width:22px; height:22px; background:#44403c; color:#ffffff; font-size:12px; display:flex; align-items:center; justify-content:center; border-radius:6px; border:2px solid #ffffff; box-shadow:0 2px 4px rgba(0,0,0,0.3);">🗑️</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      });
      return L.marker(latlng, { icon: iconTpa }).bindTooltip(`<strong>Tempat Pemrosesan Akhir (TPA)</strong><br/>Kab. Purworejo`, { sticky: true });
    }

    if (name.includes('ipal') || name.includes('iplt') || (name.includes('limbah') && !name.includes('b3'))) {
      const iconIpal = L.divIcon({
        className: 'sr-node-marker',
        html: `<div style="width:22px; height:22px; background:#0e7490; color:#ffffff; font-size:12px; display:flex; align-items:center; justify-content:center; border-radius:6px; border:2px solid #ffffff; box-shadow:0 2px 4px rgba(0,0,0,0.3);">💧</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      });
      return L.marker(latlng, { icon: iconIpal }).bindTooltip(`<strong>Instalasi Pengolahan Air Limbah (IPAL)</strong>`, { sticky: true });
    }

    if (name.includes('b3')) {
      const iconB3 = L.divIcon({
        className: 'sr-node-marker',
        html: `<div style="width:22px; height:22px; background:#f59e0b; color:#000000; font-size:12px; display:flex; align-items:center; justify-content:center; border-radius:6px; border:2px solid #ffffff; box-shadow:0 2px 4px rgba(0,0,0,0.3); font-weight:bold;">☣️</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      });
      return L.marker(latlng, { icon: iconB3 }).bindTooltip(`<strong>Sistem Pengelolaan Limbah B3</strong><br/>Kabupaten Purworejo`, { sticky: true });
    }

    if (name.includes('evakuasi')) {
      const iconEvac = L.divIcon({
        className: 'sr-node-marker',
        html: `<div style="width:22px; height:22px; background:#ea580c; color:#ffffff; font-size:12px; display:flex; align-items:center; justify-content:center; border-radius:50%; border:2px solid #ffffff; box-shadow:0 2px 4px rgba(0,0,0,0.3);">🚨</div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      });
      return L.marker(latlng, { icon: iconEvac }).bindTooltip(`<strong>Ruang / Titik Evakuasi Bencana</strong>`, { sticky: true });
    }

    return L.circleMarker(latlng, {
      radius: 5,
      fillColor: '#4f46e5',
      color: '#ffffff',
      weight: 1.5,
      opacity: 1,
      fillOpacity: 0.9
    }).bindTooltip(`<strong>${rawName || 'Simpul Struktur Ruang'}</strong>`, { sticky: true });
  };

  const createPolaRuangGeoJsonLayer = (
    data: any,
    sourceLayerLabel: string = 'Rencana Tata Ruang Wilayah Kab. Purworejo'
  ) => {
    const isRdtr = sourceLayerLabel.toLowerCase().includes('rdtr');
    const layer = L.geoJSON(data, {
      style: (feature) => getPolaRuangFeatureStyle(feature, polaRuangOpacity),
      onEachFeature: (feature, l) => {
        const p = feature?.properties || {};

        l.on({
          click: (e) => {
            L.DomEvent.stopPropagation(e);
            soundEffects.playClick();
            const aturan = getAturanZonasi(feature);
            const isLindung = aturan.category === 'Kawasan Lindung';
            const isKonservasi =
              aturan.kodeZona === 'HL' ||
              aturan.kodeZona === 'SP' ||
              aturan.kodeZona === 'EM' ||
              aturan.kodeZona === 'SPS' ||
              aturan.kodeZona === 'CB';
            const statusVal: 'SESUAI' | 'BERSYARAT' | 'TIDAK_DIIZINKAN' =
              isKonservasi || isLindung ? 'BERSYARAT' : 'SESUAI';
            const statusLabelVal = isRdtr
              ? isLindung
                ? `Pemanfaatan Bersyarat Ketat (Berdasarkan ${sourceLayerLabel})`
                : `Berdasarkan ${sourceLayerLabel}`
              : isLindung
              ? 'Pemanfaatan Bersyarat Ketat (Berdasarkan RTRW Kab. Purworejo)'
              : 'Berdasarkan RTRW Kab. Purworejo';

            const matchedDesa = findFeatureAtCoordinate(
              desaGeoJsonLayerRef.current,
              e.latlng.lat,
              e.latlng.lng
            );
            const desaProps = matchedDesa?.properties || {};
            const desaName = desaProps.WADMKD
              ? String(desaProps.WADMKD)
              : desaProps.WADMKK
              ? String(desaProps.WADMKK)
              : '';
            const kecName = desaProps.WADMKC
              ? String(desaProps.WADMKC)
              : p.WADMKC || p.KECAMATAN || 'Kabupaten Purworejo';

            if (inspectionMarkerRef.current) {
              inspectionMarkerRef.current.closePopup();
              inspectionMarkerRef.current.unbindPopup();
              inspectionMarkerRef.current.setIcon(createPinIcon(aturan.color || '#2563eb'));
              inspectionMarkerRef.current.setLatLng(e.latlng);
            } else if (mapInstanceRef.current) {
              const marker = L.marker(e.latlng, { icon: createPinIcon(aturan.color || '#2563eb') }).addTo(mapInstanceRef.current);
              inspectionMarkerRef.current = marker;
            }

            if (inspectionMarkerRef.current && (desaName || kecName)) {
              const pinPopupHtml = `<div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif; padding: 3px 6px; color: #0f172a;">
                ${desaName ? `<div style="font-size: 11.5px; font-weight: 800; color: #0f172a;">Desa ${desaName}</div>` : ''}
                <div style="font-size: 10.5px; color: #475569; margin-top: 1px;">Kec. ${kecName}</div>
              </div>`;
              inspectionMarkerRef.current.bindPopup(pinPopupHtml, { closeButton: true, autoPan: false }).openPopup();
            }

            const resolvedIntensitas = resolveRdtrIntensitas(
              sourceLayerLabel,
              p.NAMOBJ,
              aturan.namaKawasan,
              aturan.intensitasBangunan?.kdbMax ?? (isLindung ? 0 : 60),
              aturan.intensitasBangunan?.klbMax ?? (isLindung ? 0 : 2.0),
              aturan.intensitasBangunan?.kdhMin ?? (isLindung ? 90 : 20),
              rdtrPwjIntensitasRef.current,
              rdtrBorderIntensitasRef.current
            );

            setSelectedItr({
              lat: Number(e.latlng.lat.toFixed(5)),
              lng: Number(e.latlng.lng.toFixed(5)),
              desaName: desaName || undefined,
              kecamatanName: kecName,
              kodeWilayah: p.kode_zona || p.KODE_ZONA || aturan.kodeZona,
              luasKm2: p.LUASHA ? Number((Number(p.LUASHA) / 100).toFixed(2)) : undefined,
              zoneCode: aturan.kodeZona,
              zoneName: aturan.namaKawasan,
              category: aturan.category,
              status: statusVal,
              statusLabel: statusLabelVal,
              kdbMax: resolvedIntensitas.kdbMax,
              klbMax: resolvedIntensitas.klbMax,
              kdhMin: resolvedIntensitas.kdhMin,
              kdbDisplay: resolvedIntensitas.kdbDisplay,
              klbDisplay: resolvedIntensitas.klbDisplay,
              kdhDisplay: resolvedIntensitas.kdhDisplay,
              intensitasNote: resolvedIntensitas.note,
              description: `${aturan.namaKawasan} (${aturan.luasTotal} - ${aturan.rujukanLuas}). Ketentuan pemanfaatan: ${aturan.rujukanPemanfaatan}.`,
              permitRecommendations: aturan.ketentuanPemanfaatan.diperbolehkan || [],
              aturan: aturan,
              polygonProps: p,
              isOutsideBoneBolango: false,
              sourceLayer: sourceLayerLabel
            });
            setActiveDrawer(null);
          }
        });
      }
    });

    const nextCounts: Record<string, number> = {};
    for (const f of data.features || []) {
      const classified = classifyPolaRuangFeature(f);
      nextCounts[classified.code] = (nextCounts[classified.code] || 0) + 1;
      if (classified.subCode) {
        nextCounts[classified.subCode] = (nextCounts[classified.subCode] || 0) + 1;
      }
    }

    return { layer, nextCounts, totalFeatures: Array.isArray(data.features) ? data.features.length : 0 };
  };

  // Check and auto-load Pola Ruang (RTRW & RDTR) and Struktur Ruang JSON from /public
  useEffect(() => {
    let isActive = true;
    const abortController = new AbortController();

    const fetchOptionalGeoJson = async (url: string) => {
      try {
        const res = await fetch(url, { signal: abortController.signal });
        if (!res.ok) return null;
        const text = await res.text();
        const data = JSON.parse(text);
        return data && Array.isArray(data.features) && data.features.length > 0 ? data : null;
      } catch (err: any) {
        if (err?.name === 'AbortError') throw err;
        return null;
      }
    };

    const POLA_RUANG_GITHUB_URLS = [
      'https://raw.githubusercontent.com/nontonyutubyutub-lang/SinTaru2/main/public/pola_ruang.json',
      'https://raw.githubusercontent.com/rdtrprojo123-glitch/SinTaru_Studio2/main/public/pola_ruang.json',
    ];

    const loadPolaRuangRtrw = async () => {
      let data = await fetchOptionalGeoJson('/pola_ruang.json');
      if (!isActive) return;
      if (!data) {
        for (const fallbackUrl of POLA_RUANG_GITHUB_URLS) {
          data = await fetchOptionalGeoJson(fallbackUrl);
          if (!isActive) return;
          if (data) break;
        }
      }
      if (!data || !isActive) return;

      const validFeatures = (data.features || []).filter(
        (f: any) => f && f.geometry && Array.isArray(f.geometry.coordinates) && f.geometry.coordinates.length > 0
      );
      if (validFeatures.length === 0) return;

      const cleanData = { ...data, features: validFeatures };
      if (polaRuangLayerRef.current && mapInstanceRef.current?.hasLayer(polaRuangLayerRef.current)) {
        mapInstanceRef.current.removeLayer(polaRuangLayerRef.current);
      }
      const { layer, nextCounts, totalFeatures } = createPolaRuangGeoJsonLayer(
        cleanData,
        'Rencana Tata Ruang Wilayah Kab. Purworejo'
      );
      if (!isActive) return;
      polaRuangLayerRef.current = layer;
      setPolaRuangCounts(nextCounts);
      setPolaRuangTotalFeatures(totalFeatures);
      setIsPolaRuangLoaded(true);
      setPolaRuangFileName('pola_ruang.json');
    };

    loadPolaRuangRtrw().catch((err) => {
      if (err?.name === 'AbortError') return;
      console.warn('Pola Ruang RTRW belum termuat:', err);
    });

    fetchOptionalGeoJson('/RDTR_PWJ-KTA.json')
      .then((data) => {
        if (!data || !isActive) return;
        const validFeatures = (data.features || []).filter(
          (f: any) => f && f.geometry && Array.isArray(f.geometry.coordinates) && f.geometry.coordinates.length > 0
        );
        if (validFeatures.length === 0) return;

        const cleanData = { ...data, features: validFeatures };
        if (rdtrPwjKtaLayerRef.current && mapInstanceRef.current?.hasLayer(rdtrPwjKtaLayerRef.current)) {
          mapInstanceRef.current.removeLayer(rdtrPwjKtaLayerRef.current);
        }
        const { layer, totalFeatures } = createPolaRuangGeoJsonLayer(
          cleanData,
          'RDTR Perkotaan Purworejo-Kutoarjo'
        );
        if (!isActive) return;
        rdtrPwjKtaLayerRef.current = layer;
        setRdtrPwjKtaTotalFeatures(totalFeatures);
        setIsRdtrPwjKtaLoaded(true);
        setRdtrPwjKtaFileName('RDTR_PWJ-KTA.json');
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        console.warn('RDTR Perkotaan Purworejo-Kutoarjo belum termuat:', err);
      });

    fetchOptionalGeoJson('/RDTR_Border.json')
      .then((data) => {
        if (!data || !isActive) return;
        const validFeatures = (data.features || []).filter(
          (f: any) => f && f.geometry && Array.isArray(f.geometry.coordinates) && f.geometry.coordinates.length > 0
        );
        if (validFeatures.length === 0) return;

        const cleanData = { ...data, features: validFeatures };
        if (rdtrYiaLayerRef.current && mapInstanceRef.current?.hasLayer(rdtrYiaLayerRef.current)) {
          mapInstanceRef.current.removeLayer(rdtrYiaLayerRef.current);
        }
        const { layer, totalFeatures } = createPolaRuangGeoJsonLayer(
          cleanData,
          'RDTR Perbatasan Sekitar YIA'
        );
        if (!isActive) return;
        rdtrYiaLayerRef.current = layer;
        setRdtrYiaTotalFeatures(totalFeatures);
        setIsRdtrYiaLoaded(true);
        setRdtrYiaFileName('RDTR_Border.json');
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        console.warn('RDTR Perbatasan Sekitar YIA belum termuat:', err);
      });

    fetchOptionalGeoJson('/struktur_ruang.json')
      .then((data) => {
        if (!data || !isActive) return;
        const validFeatures = (data.features || []).filter(
          (f: any) => f && f.geometry && Array.isArray(f.geometry.coordinates) && f.geometry.coordinates.length > 0
        );
        if (validFeatures.length === 0) return;

        const cleanData = { ...data, features: validFeatures };
        if (strukturRuangLayerRef.current && mapInstanceRef.current?.hasLayer(strukturRuangLayerRef.current)) {
          mapInstanceRef.current.removeLayer(strukturRuangLayerRef.current);
        }

        const layer = L.geoJSON(cleanData, {
          style: (feature) => getStrukturRuangFeatureStyle(feature),
          pointToLayer: (feature, latlng) => getStrukturRuangPointMarker(feature, latlng),
          onEachFeature: (feature, l) => {
            const p = feature?.properties || {};
            const name = p.NAMOBJ || p.NAMA_ || p.REMARK || 'Sistem Jaringan Transportasi';
            const cat = p._srCategory
              ? String(p._srCategory).replace(/_/g, ' ')
              : 'Sistem Jaringan Transportasi';
            l.bindTooltip(
              `<div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif; font-size: 11.5px; min-width: 175px; color: #0f172a; padding: 2px;">
                <strong style="color: #0f172a; font-size: 12px; font-weight: 800; display: block; margin-bottom: 3px;">${name}</strong>
                <div style="font-size: 10px; color: #475569; padding-top: 3px; border-top: 1px solid #f1f5f9; display: flex; align-items: center; gap: 4px;">
                  <span style="display: inline-block; width: 6px; height: 6px; border-radius: 50%; background-color: #6366f1;"></span>
                  <span style="font-weight: 600; text-transform: capitalize;">${cat}</span>
                </div>
              </div>`,
              { sticky: true }
            );
          }
        });
        if (!isActive) return;
        strukturRuangLayerRef.current = layer;
        setStrukturRuangTotalFeatures(validFeatures.length);
        setIsStrukturRuangLoaded(true);
        setStrukturRuangFileName('struktur_ruang.json');
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        console.warn('Struktur Ruang belum termuat:', err);
      });

    fetchOptionalGeoJson('/STRUKTUR_PERKOTAAN.json')
      .then((data) => {
        if (!data || !isActive) return;
        const validFeatures = (data.features || [])
          .filter(
            (f: any) =>
              f &&
              f.geometry &&
              Array.isArray(f.geometry.coordinates) &&
              f.geometry.coordinates.length >= 2
          )
          .map((f: any) => {
            if (f.geometry.type === 'Point') {
              return {
                ...f,
                geometry: {
                  ...f.geometry,
                  coordinates: [Number(f.geometry.coordinates[0]), Number(f.geometry.coordinates[1])]
                }
              };
            }
            return f;
          });
        if (validFeatures.length === 0) return;

        const cleanData = { ...data, features: validFeatures };
        if (strukturPerkotaanLayerRef.current && mapInstanceRef.current?.hasLayer(strukturPerkotaanLayerRef.current)) {
          mapInstanceRef.current.removeLayer(strukturPerkotaanLayerRef.current);
        }

        const layer = L.geoJSON(cleanData, {
          style: (feature) => getStrukturRuangFeatureStyle(feature),
          pointToLayer: (feature, latlng) => getStrukturRuangPointMarker(feature, latlng),
          onEachFeature: (feature, l) => {
            if (l.getTooltip()) return;
            const p = feature?.properties || {};
            const name = p.NAMOBJ || p.NAMA_ || p.REMARK || 'Struktur Internal Perkotaan';
            l.bindTooltip(
              `<div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif; font-size: 11.5px; min-width: 175px; color: #0f172a; padding: 2px;">
                <strong style="color: #0f172a; font-size: 12px; font-weight: 800; display: block; margin-bottom: 3px;">${name}</strong>
                <div style="font-size: 10px; color: #475569; padding-top: 3px; border-top: 1px solid #f1f5f9;">
                  Struktur Internal Perkotaan
                </div>
              </div>`,
              { sticky: true }
            );
          }
        });
        if (!isActive) return;
        strukturPerkotaanLayerRef.current = layer;
        setStrukturPerkotaanTotalFeatures(validFeatures.length);
        setIsStrukturPerkotaanLoaded(true);
        setStrukturPerkotaanFileName('STRUKTUR_PERKOTAAN.json');
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        console.warn('Struktur Internal Perkotaan belum termuat:', err);
      });

    fetch('/assets/aistudio/Ketentuan_Pemanfaatan_RTRW_0c266888.csv', { signal: abortController.signal })
      .then((res) => (res.ok ? res.text() : ''))
      .then((csvText) => {
        if (!csvText || !isActive) return;
        const parsed = parseKetentuanPemanfaatanCsv(csvText);
        if (parsed.length > 0) {
          setRtrwKetentuanRows(parsed);
        }
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        console.warn('Ketentuan Pemanfaatan RTRW CSV fallback digunakan:', err);
      });

    fetch('/assets/aistudio/Intensitas_PWJ_40bc0335.csv', { signal: abortController.signal })
      .then((res) => (res.ok ? res.text() : ''))
      .then((csvText) => {
        if (!csvText || !isActive) return;
        const parsed = parseRdtrIntensitasCsv(csvText);
        if (parsed.length > 0) {
          rdtrPwjIntensitasRef.current = parsed;
        }
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        console.warn('Intensitas RDTR PWJ-KTA CSV fallback digunakan:', err);
      });

    fetch('/assets/aistudio/Intensitas_Border_7da0a76b.csv', { signal: abortController.signal })
      .then((res) => (res.ok ? res.text() : ''))
      .then((csvText) => {
        if (!csvText || !isActive) return;
        const parsed = parseRdtrIntensitasCsv(csvText);
        if (parsed.length > 0) {
          rdtrBorderIntensitasRef.current = parsed;
        }
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        console.warn('Intensitas RDTR Border YIA CSV fallback digunakan:', err);
      });

    return () => {
      isActive = false;
      abortController.abort();
      polaRuangLayerRef.current = null;
      rdtrPwjKtaLayerRef.current = null;
      rdtrYiaLayerRef.current = null;
      strukturRuangLayerRef.current = null;
      strukturPerkotaanLayerRef.current = null;
    };
  }, []);

  // Direct File Upload for Pola Ruang Sub-Layers JSON
  const handleUploadPolaSubLayerFile = (
    subLayerKey: 'rtrw' | 'rdtr_pwj_kta' | 'rdtr_yia',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file || !mapInstanceRef.current) return;
    const currentMap = mapInstanceRef.current;
    soundEffects.playSuccess();
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        if (!isMapAlive(currentMap)) return;
        const parsed = JSON.parse(event.target?.result as string);
        const validFeatures = (parsed?.features || []).filter(
          (f: any) => f && f.geometry && Array.isArray(f.geometry.coordinates) && f.geometry.coordinates.length > 0
        );
        if (!parsed || validFeatures.length === 0) {
          setUploadError('File JSON Pola Ruang kosong atau tidak memiliki fitur GeoJSON.');
          return;
        }
        const cleanData = { ...parsed, features: validFeatures };

        if (subLayerKey === 'rtrw') {
          if (polaRuangLayerRef.current && currentMap.hasLayer(polaRuangLayerRef.current)) {
            currentMap.removeLayer(polaRuangLayerRef.current);
          }
          const { layer, nextCounts, totalFeatures } = createPolaRuangGeoJsonLayer(
            cleanData,
            'Rencana Tata Ruang Wilayah Kab. Purworejo'
          );
          polaRuangLayerRef.current = layer;
          layer.addTo(currentMap);
          setPolaRuangCounts(nextCounts);
          setPolaRuangTotalFeatures(totalFeatures);
          setIsPolaRuangLoaded(true);
          setShowPolaRtrw(true);
          setPolaRuangFileName(file.name);
          safeFitBounds(currentMap, layer.getBounds(), { padding: [30, 30] });
        } else if (subLayerKey === 'rdtr_pwj_kta') {
          if (rdtrPwjKtaLayerRef.current && currentMap.hasLayer(rdtrPwjKtaLayerRef.current)) {
            currentMap.removeLayer(rdtrPwjKtaLayerRef.current);
          }
          const { layer, totalFeatures } = createPolaRuangGeoJsonLayer(
            cleanData,
            'RDTR Perkotaan Purworejo-Kutoarjo'
          );
          rdtrPwjKtaLayerRef.current = layer;
          layer.addTo(currentMap);
          setRdtrPwjKtaTotalFeatures(totalFeatures);
          setIsRdtrPwjKtaLoaded(true);
          setShowPolaRdtrPwjKta(true);
          setRdtrPwjKtaFileName(file.name);
          safeFitBounds(currentMap, layer.getBounds(), { padding: [30, 30] });
        } else {
          if (rdtrYiaLayerRef.current && currentMap.hasLayer(rdtrYiaLayerRef.current)) {
            currentMap.removeLayer(rdtrYiaLayerRef.current);
          }
          const { layer, totalFeatures } = createPolaRuangGeoJsonLayer(
            cleanData,
            'RDTR Perbatasan Sekitar YIA'
          );
          rdtrYiaLayerRef.current = layer;
          layer.addTo(currentMap);
          setRdtrYiaTotalFeatures(totalFeatures);
          setIsRdtrYiaLoaded(true);
          setShowPolaRdtrYia(true);
          setRdtrYiaFileName(file.name);
          safeFitBounds(currentMap, layer.getBounds(), { padding: [30, 30] });
        }

        if (strukturRuangLayerRef.current && currentMap.hasLayer(strukturRuangLayerRef.current)) {
          strukturRuangLayerRef.current.bringToFront();
        }
        if (strukturPerkotaanLayerRef.current && currentMap.hasLayer(strukturPerkotaanLayerRef.current)) {
          strukturPerkotaanLayerRef.current.bringToFront();
        }
        setShowPolaRuang(true);
        setUploadError(null);
      } catch (err) {
        setUploadError('File JSON Pola Ruang tidak valid. Pastikan berformat GeoJSON WGS84.');
      }
    };
    reader.readAsText(file);
  };

  // Direct File Upload for Struktur Ruang JSON
  const handleUploadStrukturRuangFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !mapInstanceRef.current) return;
    const currentMap = mapInstanceRef.current;
    soundEffects.playSuccess();
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        if (!isMapAlive(currentMap)) return;
        const parsed = JSON.parse(event.target?.result as string);
        const validFeatures = (parsed?.features || []).filter(
          (f: any) => f && f.geometry && Array.isArray(f.geometry.coordinates) && f.geometry.coordinates.length > 0
        );
        if (validFeatures.length === 0) {
          setUploadError('File JSON Struktur Ruang kosong atau tidak memiliki geometri GeoJSON yang valid.');
          return;
        }
        const cleanData = { ...parsed, features: validFeatures };
        if (strukturRuangLayerRef.current && currentMap.hasLayer(strukturRuangLayerRef.current)) {
          currentMap.removeLayer(strukturRuangLayerRef.current);
        }
        const layer = L.geoJSON(cleanData, {
          style: (feature) => getStrukturRuangFeatureStyle(feature),
          pointToLayer: (feature, latlng) => getStrukturRuangPointMarker(feature, latlng),
          onEachFeature: (feature, l) => {
            const p = feature?.properties || {};
            const name = p.NAMOBJ || p.NAMA_ || p.REMARK || p.FUNGSI || 'Struktur Ruang';
            const cat = p._srCategory
              ? String(p._srCategory).replace(/_/g, ' ')
              : 'Sistem Jaringan Transportasi';
            l.bindTooltip(
              `<div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif; font-size: 11.5px; min-width: 175px; color: #0f172a; padding: 2px;">
                <strong style="color: #0f172a; font-size: 12px; font-weight: 800; display: block; margin-bottom: 3px;">${name}</strong>
                <div style="font-size: 10px; color: #475569; padding-top: 3px; border-top: 1px solid #f1f5f9; display: flex; align-items: center; gap: 4px;">
                  <span style="display: inline-block; width: 6px; height: 6px; border-radius: 50%; background-color: #6366f1;"></span>
                  <span style="font-weight: 600; text-transform: capitalize;">${cat}</span>
                </div>
              </div>`,
              { sticky: true }
            );
          }
        });
        strukturRuangLayerRef.current = layer;
        layer.addTo(currentMap);
        layer.bringToFront();
        safeFitBounds(currentMap, layer.getBounds(), { padding: [30, 30] });
        setStrukturRuangTotalFeatures(validFeatures.length);
        setIsStrukturRuangLoaded(true);
        setShowStrukturRuang(true);
        setShowStrukturTransportasi(true);
        setStrukturRuangFileName(file.name);
        setUploadError(null);
      } catch (err) {
        setUploadError('File JSON Struktur Ruang tidak valid. Pastikan berformat GeoJSON WGS84.');
      }
    };
    reader.readAsText(file);
  };

  const getCsrt21Pmtiles = () => {
    if (!pmtilesInstanceRef.current) {
      pmtilesInstanceRef.current = createSafeCsrt21Pmtiles();
    }
    return pmtilesInstanceRef.current;
  };

  const resetCsrtStatus = () => {
    csrtLoadingCountRef.current = 0;
    csrtLoadedCountRef.current = 0;
    setCsrtLoadingTiles(0);
    setCsrtLoadedTiles(0);
    setCsrtTileError(null);
  };

  const clearBasemapLayers = (map: L.Map) => {
    basemapLayersRef.current.forEach((layer) => {
      try {
        if (map.hasLayer(layer)) {
          map.removeLayer(layer);
        }
      } catch {
        // abaikan jika layer sudah dilepas
      }
    });
    basemapLayersRef.current = [];
    csrtLayerRef.current = null;
    if (tileLayerRef.current) {
      try {
        if (map.hasLayer(tileLayerRef.current)) {
          map.removeLayer(tileLayerRef.current);
        }
      } catch {
        // abaikan
      }
      tileLayerRef.current = null;
    }
    resetCsrtStatus();
  };

  const mountCsrt21Layer = (map: L.Map): L.GridLayer => {
    ensureCsrt21Pane(map);
    const p = getCsrt21Pmtiles();
    const csrtLayer = createCsrt21PmtilesLayer(p, {
      onLoadingStart: () => {
        csrtLoadingCountRef.current += 1;
        setCsrtLoadingTiles(csrtLoadingCountRef.current);
      },
      onLoadingEnd: () => {
        csrtLoadingCountRef.current = Math.max(0, csrtLoadingCountRef.current - 1);
        setCsrtLoadingTiles(csrtLoadingCountRef.current);
      },
      onTileLoaded: () => {
        csrtLoadedCountRef.current += 1;
        setCsrtLoadedTiles(csrtLoadedCountRef.current);
      },
      onError: (msg) => {
        setCsrtTileError(msg);
      },
    }).addTo(map);
    csrtLayerRef.current = csrtLayer;
    return csrtLayer;
  };

  const handleRetryCsrt21 = () => {
    soundEffects.playClick();
    const map = mapInstanceRef.current;
    if (!isMapAlive(map)) return;

    // Buang instance & cache lama agar request HTTP baru benar-benar terkirim
    pmtilesInstanceRef.current = createSafeCsrt21Pmtiles();
    resetCsrtStatus();

    const oldLayer = csrtLayerRef.current;
    if (oldLayer) {
      try {
        if (map.hasLayer(oldLayer)) {
          map.removeLayer(oldLayer);
        }
      } catch {
        // abaikan
      }
      basemapLayersRef.current = basemapLayersRef.current.filter((l) => l !== oldLayer);
      csrtLayerRef.current = null;
    }

    const freshLayer = mountCsrt21Layer(map);
    basemapLayersRef.current = [...basemapLayersRef.current, freshLayer];
    freshLayer.redraw();
  };

  // Change Basemap
  const handleChangeBasemap = (type: 'osm' | 'satelit' | 'csrt2021' | 'topo') => {
    setSelectedBasemap(type);
    soundEffects.playClick();
    const map = mapInstanceRef.current;
    if (!isMapAlive(map)) return;

    clearBasemapLayers(map);

    if (type === 'csrt2021') {
      ensureCsrt21Pane(map);

      // a. Satelit Umum Utama (minZoom: 9, maxZoom: 18) di tilePane (zIndex: 200)
      const satelitUtama = L.tileLayer(ESRI_WORLD_IMAGERY_URL, {
        minZoom: 9,
        maxZoom: 18,
        zIndex: 1,
      }).addTo(map);

      // b. Satelit Umum Fallback (minZoom: 19, maxZoom: 22, maxNativeZoom: 18) di tilePane (zIndex: 200)
      const satelitFallback = L.tileLayer(ESRI_WORLD_IMAGERY_URL, {
        minZoom: 19,
        maxZoom: 22,
        maxNativeZoom: 18,
        zIndex: 2,
      }).addTo(map);

      // c. Custom PMTiles GridLayer CSRT21 dengan SafeFetchSource, cache anti-poison & MIME image/jpeg
      const csrtLayer = mountCsrt21Layer(map);

      basemapLayersRef.current = [satelitUtama, satelitFallback, csrtLayer];
      tileLayerRef.current = satelitUtama;
      return;
    }

    let url = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    let maxNativeZoom = 19;

    if (type === 'satelit') {
      url = ESRI_WORLD_IMAGERY_URL;
      maxNativeZoom = 18;
    } else if (type === 'topo') {
      url = 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png';
      maxNativeZoom = 17;
    }

    const newTile = L.tileLayer(url, {
      maxZoom: 22,
      maxNativeZoom,
      zIndex: 1,
    }).addTo(map);
    tileLayerRef.current = newTile;
    basemapLayersRef.current = [newTile];
  };

  // Pintasan: Arahkan peta ke titik tengah header PMTiles CSRT21 pada zoom 19
  const handleZoomToCsrt21 = async () => {
    soundEffects.playClick();
    const map = mapInstanceRef.current;
    if (!isMapAlive(map)) return;

    if (selectedBasemap !== 'csrt2021') {
      handleChangeBasemap('csrt2021');
    }

    setIsZoomingToCsrt(true);
    try {
      const p = getCsrt21Pmtiles();
      const header = await p.getHeader();
      if (!isMapAlive(map)) return;
      const centerLat = Number.isFinite(header.centerLat) ? header.centerLat : -7.7075;
      const centerLon = Number.isFinite(header.centerLon) ? header.centerLon : 110.0153;
      map.setView([centerLat, centerLon], 19, { animate: true });
    } catch (err) {
      const detail = formatPmtilesError(err, 'Header');
      setCsrtTileError(
        err instanceof Error && /^(Header|Direktori|Tile):/.test(err.message)
          ? err.message
          : detail
      );
      console.warn('Gagal memuat header CSRT21 PMTiles, menggunakan koordinat Purworejo:', err);
      if (isMapAlive(map)) {
        map.setView([-7.7075, 110.0153], 19, { animate: true });
      }
    } finally {
      setIsZoomingToCsrt(false);
    }
  };

  // Administrasi layer clicks no longer open Panel Informasi Zonasi.

  const createPinIcon = (color: string) => {
    return L.divIcon({
      className: 'custom-pin-marker',
      html: `
        <div style="position: relative; display: flex; flex-direction: column; align-items: center;">
          <div style="
            width: 30px;
            height: 30px;
            border-radius: 50% 50% 50% 0;
            background: ${color};
            transform: rotate(-45deg);
            border: 2.5px solid #ffffff;
            box-shadow: 0 4px 10px rgba(0,0,0,0.35);
            display: flex;
            align-items: center;
            justify-content: center;
          ">
            <div style="width: 7px; height: 7px; background: white; border-radius: 50%; transform: rotate(45deg);"></div>
          </div>
        </div>
      `,
      iconSize: [30, 40],
      iconAnchor: [15, 36]
    });
  };

  // Zoom to Kecamatan
  const handleFocusKecamatan = (codeName: string) => {
    setSelectedKecamatanName(codeName);
    soundEffects.playClick();
    if (!isMapAlive(mapInstanceRef.current)) return;

    const preset = findMatchingKecamatanPreset(codeName);
    mapInstanceRef.current.flyTo(preset.center, preset.zoom, { duration: 1.2 });
  };

  // Reset to full Purworejo
  const handleResetHome = () => {
    soundEffects.playClick();
    setSelectedKecamatanName('');
    if (!isMapAlive(mapInstanceRef.current)) return;
    if (
      desaGeoJsonLayerRef.current &&
      desaGeoJsonLayerRef.current.getLayers().length > 0 &&
      desaGeoJsonLayerRef.current.getBounds().isValid()
    ) {
      safeFitBounds(mapInstanceRef.current, desaGeoJsonLayerRef.current.getBounds(), {
        padding: [30, 30]
      });
    } else {
      safeFitBounds(mapInstanceRef.current, [[-7.91, 109.78], [-7.50, 110.16]], {
        padding: [30, 30]
      });
    }
  };

  // Geolocation handled via useUserLocation (Google Maps style Blue Dot)

  // Parse Decimal or DMS coordinate query (e.g. "-7.7105, 110.0080" or "7°42'37.8\"S 110°00'28.8\"E")
  const parseCoordinateInput = (raw: string): { lat: number; lng: number } | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    // 1. Try DMS format with N/S and E/W
    const dmsPattern = /(\d+(?:\.\d+)?)\s*[°º\s]\s*(\d+(?:\.\d+)?)?\s*['′’\s]?\s*(\d+(?:\.\d+)?)?\s*["″”]?\s*([NSEW])/gi;
    const dmsMatches = Array.from(trimmed.matchAll(dmsPattern));
    if (dmsMatches.length === 2) {
      let latVal: number | null = null;
      let lngVal: number | null = null;
      for (const m of dmsMatches) {
        const deg = parseFloat(m[1] || '0');
        const min = parseFloat(m[2] || '0');
        const sec = parseFloat(m[3] || '0');
        const dir = (m[4] || '').toUpperCase();
        if (Number.isNaN(deg) || Number.isNaN(min) || Number.isNaN(sec)) continue;
        const dd = (deg + min / 60 + sec / 3600) * (dir === 'S' || dir === 'W' ? -1 : 1);
        if (dir === 'N' || dir === 'S') latVal = dd;
        if (dir === 'E' || dir === 'W') lngVal = dd;
      }
      if (latVal !== null && lngVal !== null && Math.abs(latVal) <= 90 && Math.abs(lngVal) <= 180) {
        return { lat: latVal, lng: lngVal };
      }
    }

    // 2. Try Decimal Degrees
    let normalized = trimmed;
    if (normalized.includes(';')) {
      normalized = normalized
        .split(';')
        .map((part) => part.trim().replace(',', '.'))
        .join(' ');
    } else if (/^-?\d+,\d+\s+-?\d+,\d+$/.test(normalized)) {
      normalized = normalized.replace(/,/g, '.');
    } else {
      normalized = normalized.replace(/,/g, ' ');
    }

    const tokens = normalized.split(/\s+/).filter(Boolean);
    if (tokens.length !== 2) return null;

    const first = Number(tokens[0]);
    const second = Number(tokens[1]);
    if (!Number.isFinite(first) || !Number.isFinite(second)) return null;

    let lat = first;
    let lng = second;
    if (Math.abs(first) > 90 && Math.abs(second) <= 90) {
      lat = second;
      lng = first;
    }

    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { lat, lng };
  };

  // Ray-casting point-in-polygon helper for GeoJSON Polygon & MultiPolygon
  const isPointInRing = (lng: number, lat: number, ring: number[][]): boolean => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0];
      const yi = ring[i][1];
      const xj = ring[j][0];
      const yj = ring[j][1];
      const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  };

  const isPointInPolygonCoords = (lng: number, lat: number, rings: number[][][]): boolean => {
    if (!rings.length || !isPointInRing(lng, lat, rings[0])) return false;
    for (let i = 1; i < rings.length; i++) {
      if (isPointInRing(lng, lat, rings[i])) return false;
    }
    return true;
  };

  const findFeatureAtCoordinate = (geoJsonLayer: L.GeoJSON | null, lat: number, lng: number): any | null => {
    if (!geoJsonLayer) return null;
    let matched: any | null = null;
    const targetLatLng = L.latLng(lat, lng);

    geoJsonLayer.eachLayer((subLayer: any) => {
      if (matched) return;
      if (typeof subLayer.getBounds === 'function') {
        const bounds = subLayer.getBounds();
        if (bounds && !bounds.contains(targetLatLng)) return;
      }
      const geom = subLayer.feature?.geometry;
      if (!geom) return;
      if (geom.type === 'Polygon' && isPointInPolygonCoords(lng, lat, geom.coordinates || [])) {
        matched = subLayer.feature;
      } else if (geom.type === 'MultiPolygon') {
        for (const polyCoords of geom.coordinates || []) {
          if (isPointInPolygonCoords(lng, lat, polyCoords)) {
            matched = subLayer.feature;
            break;
          }
        }
      }
    });
    return matched;
  };

  const inspectCoordinateOnMap = (
    lat: number,
    lng: number,
    options?: { autoEnablePolaRuang?: boolean; skipItrCheck?: boolean }
  ) => {
    const map = mapInstanceRef.current;
    if (!isMapAlive(map)) return;

    const skipItr = Boolean(options?.skipItrCheck);
    const autoEnable = !skipItr && Boolean(options?.autoEnablePolaRuang);
    if (autoEnable && !showPolaRuang) {
      enablePolaRuangLayer();
    }

    const targetLatLng = L.latLng(lat, lng);
    map.flyTo(targetLatLng, Math.max(map.getZoom(), 16), { duration: 0.9 });

    const matchedDesa = findFeatureAtCoordinate(desaGeoJsonLayerRef.current, lat, lng);
    const matchedRdtrYia =
      !skipItr && (autoEnable || (showPolaRuang && showPolaRdtrYia))
        ? findFeatureAtCoordinate(rdtrYiaLayerRef.current, lat, lng)
        : null;
    const matchedRdtrPwjKta =
      !skipItr && !matchedRdtrYia && (autoEnable || (showPolaRuang && showPolaRdtrPwjKta))
        ? findFeatureAtCoordinate(rdtrPwjKtaLayerRef.current, lat, lng)
        : null;
    const matchedRtrw =
      !skipItr &&
      !matchedRdtrYia &&
      !matchedRdtrPwjKta &&
      (autoEnable || (showPolaRuang && showPolaRtrw))
        ? findFeatureAtCoordinate(polaRuangLayerRef.current, lat, lng)
        : null;
    const matchedPola = matchedRdtrYia || matchedRdtrPwjKta || matchedRtrw;
    const matchedPolaSource = matchedRdtrYia
      ? 'RDTR Perbatasan Sekitar YIA'
      : matchedRdtrPwjKta
      ? 'RDTR Perkotaan Purworejo-Kutoarjo'
      : 'Rencana Tata Ruang Wilayah Kab. Purworejo';

    const desaProps = matchedDesa?.properties || {};
    const desaName = desaProps.WADMKD
      ? String(desaProps.WADMKD)
      : desaProps.WADMKK
      ? String(desaProps.WADMKK)
      : '';
    const kecName = desaProps.WADMKC
      ? String(desaProps.WADMKC)
      : matchedPola?.properties?.WADMKC || matchedPola?.properties?.KECAMATAN || '';

    if (kecName) {
      setSelectedKecamatanName(kecName);
    }

    let pinColor = '#2563eb';
    let popupContent = `<div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif; padding: 3px 6px; color: #0f172a; min-width: 170px;">
      <div style="font-size: 11px; font-weight: 800; color: #0f172a;">Titik Koordinat</div>
      <div style="font-size: 10.5px; font-family: monospace; color: #2563eb; margin-top: 2px;">${lat.toFixed(5)}, ${lng.toFixed(5)}</div>
      <div style="font-size: 9.5px; color: #64748b;">${toDMS(lat, true)} ${toDMS(lng, false)}</div>
      ${desaName || kecName ? `<div style="font-size: 10.5px; color: #334155; margin-top: 4px; padding-top: 4px; border-top: 1px solid #e2e8f0;">${desaName ? `<strong>Desa ${desaName}</strong>` : ''}${desaName && kecName ? '<br/>' : ''}${kecName ? `Kec. ${kecName}` : ''}</div>` : ''}
    </div>`;

    if (matchedPola) {
      const p = matchedPola.properties || {};
      const aturan = getAturanZonasi(matchedPola);
      const isRdtr = matchedPolaSource.toLowerCase().includes('rdtr');
      const isLindung = aturan.category === 'Kawasan Lindung';
      const isKonservasi =
        aturan.kodeZona === 'HL' ||
        aturan.kodeZona === 'SP' ||
        aturan.kodeZona === 'EM' ||
        aturan.kodeZona === 'SPS' ||
        aturan.kodeZona === 'CB';
      const statusVal: 'SESUAI' | 'BERSYARAT' | 'TIDAK_DIIZINKAN' =
        isKonservasi || isLindung ? 'BERSYARAT' : 'SESUAI';
      const statusLabelVal = isRdtr
        ? isLindung
          ? `Pemanfaatan Bersyarat Ketat (Berdasarkan ${matchedPolaSource})`
          : `Berdasarkan ${matchedPolaSource}`
        : isLindung
        ? 'Pemanfaatan Bersyarat Ketat (Berdasarkan RTRW Kab. Purworejo)'
        : 'Berdasarkan RTRW Kab. Purworejo';

      pinColor = aturan.color || '#2563eb';
      popupContent = `<div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif; padding: 3px 6px; color: #0f172a; min-width: 185px;">
        <div style="font-size: 11px; font-weight: 800; color: #0f172a;">[${aturan.kodeZona}] ${aturan.namaKawasan}</div>
        <div style="font-size: 10.5px; font-family: monospace; color: #2563eb; margin-top: 2px;">${lat.toFixed(5)}, ${lng.toFixed(5)}</div>
        ${desaName || kecName ? `<div style="font-size: 10.5px; color: #334155; margin-top: 4px; padding-top: 4px; border-top: 1px solid #e2e8f0;">${desaName ? `<strong>Desa ${desaName}</strong>` : ''}${desaName && kecName ? ' &bull; ' : ''}${kecName ? `Kec. ${kecName}` : ''}</div>` : ''}
      </div>`;

      const resolvedIntensitas = resolveRdtrIntensitas(
        matchedPolaSource,
        p.NAMOBJ,
        aturan.namaKawasan,
        aturan.intensitasBangunan?.kdbMax ?? (isLindung ? 0 : 60),
        aturan.intensitasBangunan?.klbMax ?? (isLindung ? 0 : 2.0),
        aturan.intensitasBangunan?.kdhMin ?? (isLindung ? 90 : 20),
        rdtrPwjIntensitasRef.current,
        rdtrBorderIntensitasRef.current
      );

      setSelectedItr({
        lat: Number(lat.toFixed(5)),
        lng: Number(lng.toFixed(5)),
        desaName: desaName || undefined,
        kecamatanName: kecName || 'Kabupaten Purworejo',
        kodeWilayah: p.kode_zona || p.KODE_ZONA || aturan.kodeZona,
        luasKm2: p.LUASHA ? Number((Number(p.LUASHA) / 100).toFixed(2)) : undefined,
        zoneCode: aturan.kodeZona,
        zoneName: aturan.namaKawasan,
        category: aturan.category,
        status: statusVal,
        statusLabel: statusLabelVal,
        kdbMax: resolvedIntensitas.kdbMax,
        klbMax: resolvedIntensitas.klbMax,
        kdhMin: resolvedIntensitas.kdhMin,
        kdbDisplay: resolvedIntensitas.kdbDisplay,
        klbDisplay: resolvedIntensitas.klbDisplay,
        kdhDisplay: resolvedIntensitas.kdhDisplay,
        intensitasNote: resolvedIntensitas.note,
        description: `${aturan.namaKawasan} (${aturan.luasTotal} - ${aturan.rujukanLuas}). Ketentuan pemanfaatan: ${aturan.rujukanPemanfaatan}.`,
        permitRecommendations: aturan.ketentuanPemanfaatan.diperbolehkan || [],
        aturan: aturan,
        polygonProps: p,
        isOutsideBoneBolango: false,
        sourceLayer: matchedPolaSource
      });
      setActiveDrawer(null);
    } else {
      setSelectedItr(null);
    }

    if (inspectionMarkerRef.current) {
      map.removeLayer(inspectionMarkerRef.current);
      inspectionMarkerRef.current = null;
    }

    const marker = L.marker(targetLatLng, { icon: createPinIcon(pinColor) })
      .addTo(map)
      .bindPopup(popupContent, { closeButton: true, autoPan: false })
      .openPopup();
    inspectionMarkerRef.current = marker;
  };

  useEffect(() => {
    if (!isCoordSearchOpen) return;
    const focusTimer = window.setTimeout(() => {
      coordInputRef.current?.focus();
    }, 40);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsCoordSearchOpen(false);
        setCoordSearchError(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isCoordSearchOpen]);

  const handleSearchCoordinate = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseCoordinateInput(coordQuery);
    if (!parsed) {
      setCoordSearchError('Format koordinat tidak valid. Contoh: -7.7105, 110.0080');
      return;
    }

    setCoordSearchError(null);
    soundEffects.playClick();
    inspectCoordinateOnMap(parsed.lat, parsed.lng, { skipItrCheck: true });
    setIsCoordSearchOpen(false);
  };

  const {
    status: userLocationStatus,
    location: userLocation,
    errorMessage: userLocationError,
    handleLocationButtonClick,
    stopTracking: stopUserLocationTracking,
    startTracking: startUserLocationTracking,
    dismissError: dismissUserLocationError,
  } = useUserLocation({
    mapRef: mapInstanceRef,
    isMapAlive,
    onInspectCoordinate: (lat, lng) => {
      inspectCoordinateOnMap(lat, lng, { autoEnablePolaRuang: true });
    },
  });

  // Upload Spasial Handler (GeoJSON file picker)
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !mapInstanceRef.current) return;
    soundEffects.playSuccess();
    setUploadedFileName(file.name);

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const parsed = JSON.parse(text);

        if (!isMapAlive(mapInstanceRef.current)) return;
        const currentMap = mapInstanceRef.current;

        if (uploadedLayerRef.current && currentMap.hasLayer(uploadedLayerRef.current)) {
          currentMap.removeLayer(uploadedLayerRef.current);
        }

        const newLayer = L.geoJSON(parsed, {
          style: {
            color: '#dc2626',
            weight: 2,
            fillColor: '#ef4444',
            fillOpacity: 0.5
          }
        }).addTo(currentMap);

        uploadedLayerRef.current = newLayer;
        safeFitBounds(currentMap, newLayer.getBounds(), { padding: [40, 40] });
        setUploadError(null);
        setIsUploadModalOpen(false);
      } catch (err) {
        setUploadError('File JSON/GeoJSON tidak valid. Pastikan file berformat GeoJSON yang benar.');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="relative w-full h-[100dvh] bg-[#f1f5f9] text-slate-900 flex flex-col overflow-hidden font-sans select-none">
      {/* =========================================================================
          1. CLEAN TOP HEADER BAR (MODERN & SLIM)
         ========================================================================= */}
      <header className="relative z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-2.5 sm:px-4 py-2 sm:py-2.5 flex items-center justify-between gap-2 sm:gap-3 shadow-xs font-sans">
        {/* Left: Back & Branding */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          <button
            onClick={() => {
              soundEffects.playClick();
              onBackToHome();
            }}
            className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-all cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-blue-600" />
            <span>Kembali</span>
          </button>

          <div className="flex items-center gap-2 pl-2 sm:pl-3 border-l border-slate-200 min-w-0">
            <img
              src="/assets/aistudio/Logo_Kabupaten_Purworejo_75094340.png"
              alt="Lambang Kabupaten Purworejo"
              className="w-7 h-7 sm:w-8 sm:h-8 object-contain shrink-0"
            />
            <div className="min-w-0">
              <h1 className="font-bold text-xs sm:text-sm text-slate-900 leading-tight truncate">
                WebGIS <span className="hidden sm:inline">Tata Ruang &bull; </span><span className="text-blue-600 font-extrabold">Purworejo</span>
              </h1>
              <span className="hidden sm:block text-[10px] text-slate-500 font-medium truncate">
                Peta Rencana Tata Ruang
              </span>
            </div>
          </div>
        </div>

        {/* Right: Quick Status & Theme Pill */}
        <div className="flex items-center gap-2 shrink-0">
          <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-xs font-semibold">
            <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse"></span>
            16 Kecamatan Terintegrasi
          </span>

          <button
            onClick={() => {
              soundEffects.playClick();
              setActiveDrawer(activeDrawer === 'layer' ? null : 'layer');
            }}
            className="px-2.5 sm:px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs shrink-0"
          >
            <Sliders className="w-3.5 h-3.5 text-blue-400" />
            <span className="sm:hidden">Layer</span>
            <span className="hidden sm:inline">Panel Layer</span>
          </button>
        </div>
      </header>

      {/* =========================================================================
          2. MAP CANVAS (FULL VIEWPORT) + FLOATING TOOLBARS
         ========================================================================= */}
      <div className="relative flex-1 w-full h-full overflow-hidden">
        {/* LEAFLET MAP ELEMENT */}
        <div ref={mapContainerRef} className="w-full h-full absolute inset-0 z-10" />

        {/* -----------------------------------------------------------------------
            A. EXPANDABLE COORDINATE SEARCH POPUP (OPENED FROM LEFT ACTION BUTTON)
           ----------------------------------------------------------------------- */}
        {isCoordSearchOpen && (
          <div className="absolute top-3 left-14 right-3 sm:top-4 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:w-[380px] z-30">
            <form
              onSubmit={handleSearchCoordinate}
              className="bg-white/95 backdrop-blur-md border border-slate-200/90 rounded-2xl p-1.5 shadow-xl flex items-center gap-1.5"
            >
              <div className="pl-2 text-blue-600 shrink-0" aria-hidden="true">
                <MapPin className="w-4 h-4" />
              </div>
              <input
                ref={coordInputRef}
                type="text"
                value={coordQuery}
                onChange={(e) => {
                  setCoordQuery(e.target.value);
                  if (coordSearchError) setCoordSearchError(null);
                }}
                placeholder="Cari koordinat (-7.7105, 110.0080)"
                aria-label="Cari berdasarkan koordinat"
                className="flex-1 min-w-0 bg-transparent text-sm sm:text-xs font-mono text-slate-900 placeholder:text-slate-400 placeholder:font-sans focus:outline-none py-1.5"
              />
              <button
                type="button"
                onClick={() => {
                  if (coordQuery) {
                    setCoordQuery('');
                    setCoordSearchError(null);
                    if (inspectionMarkerRef.current && mapInstanceRef.current) {
                      mapInstanceRef.current.removeLayer(inspectionMarkerRef.current);
                      inspectionMarkerRef.current = null;
                    }
                    coordInputRef.current?.focus();
                  } else {
                    setCoordSearchError(null);
                    setIsCoordSearchOpen(false);
                  }
                }}
                aria-label={coordQuery ? 'Bersihkan pencarian koordinat' : 'Tutup pencarian koordinat'}
                className="p-1.5 sm:p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 min-h-[36px] sm:min-h-0 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-[11px] font-bold transition-colors cursor-pointer shrink-0 shadow-2xs"
              >
                <Search className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                <span>Cari</span>
              </button>
            </form>
            {coordSearchError && (
              <div className="mt-1.5 bg-rose-50/95 backdrop-blur-md border border-rose-200 text-rose-700 text-[11px] sm:text-[10.5px] font-medium px-3 py-1.5 rounded-xl shadow-sm flex items-center justify-between gap-2">
                <span>{coordSearchError}</span>
                <button
                  type="button"
                  onClick={() => setCoordSearchError(null)}
                  aria-label="Tutup peringatan koordinat"
                  className="text-rose-500 hover:text-rose-700 cursor-pointer shrink-0 p-1"
                >
                  <X className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* -----------------------------------------------------------------------
            B. LEFT GIS FLOATING TOOLBARS
           ----------------------------------------------------------------------- */}
        {/* Top-Left Tool Group */}
        <div className="absolute top-3 left-3 sm:top-4 sm:left-4 z-20 flex flex-col gap-1.5">
          <div className="bg-white rounded-xl shadow-md border border-slate-200/80 p-1 flex flex-col gap-1">
            <button
              onClick={() => {
                soundEffects.playClick();
                mapInstanceRef.current?.zoomIn();
              }}
              className="w-9 h-9 sm:w-8 sm:h-8 rounded-lg hover:bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer transition-colors"
              title="Perbesar (Zoom In)"
              aria-label="Perbesar Peta"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              onClick={() => {
                soundEffects.playClick();
                mapInstanceRef.current?.zoomOut();
              }}
              className="w-9 h-9 sm:w-8 sm:h-8 rounded-lg hover:bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer transition-colors"
              title="Perkecil (Zoom Out)"
              aria-label="Perkecil Peta"
            >
              <Minus className="w-4 h-4" />
            </button>
          </div>

          <div className="bg-white rounded-xl shadow-md border border-slate-200/80 p-1 flex flex-col gap-1">
            <button
              onClick={() => {
                soundEffects.playClick();
                handleResetHome();
              }}
              className="w-9 h-9 sm:w-8 sm:h-8 rounded-lg hover:bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer transition-colors"
              title="Home (Fokus Seluruh Wilayah)"
              aria-label="Fokus Seluruh Wilayah"
            >
              <Home className="w-4 h-4 text-blue-600" />
            </button>
            <button
              type="button"
              onClick={handleLocationButtonClick}
              aria-busy={userLocationStatus === 'locating'}
              aria-pressed={userLocationStatus === 'active'}
              data-location-status={userLocationStatus}
              className={`w-9 h-9 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
                userLocationStatus === 'active'
                  ? 'bg-[#1A73E8] text-white hover:bg-[#1557B0] shadow-xs'
                  : userLocationStatus === 'locating'
                  ? 'bg-blue-50 text-[#1A73E8]'
                  : userLocationStatus === 'error'
                  ? 'bg-rose-50 text-rose-600 hover:bg-rose-100'
                  : 'hover:bg-slate-100 text-slate-700'
              }`}
              title={getLocationButtonAriaLabel(userLocationStatus)}
              aria-label={getLocationButtonAriaLabel(userLocationStatus)}
            >
              {userLocationStatus === 'locating' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <LocateFixed className="w-4 h-4" />
              )}
            </button>
            <button
              onClick={() => {
                soundEffects.playClick();
                handleResetHome();
              }}
              className="w-9 h-9 sm:w-8 sm:h-8 rounded-lg hover:bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer transition-colors"
              title="Reset Orientasi Peta"
              aria-label="Reset Orientasi Peta"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              soundEffects.playClick();
              setCoordSearchError(null);
              setIsCoordSearchOpen((prev) => !prev);
            }}
            aria-expanded={isCoordSearchOpen}
            aria-label="Cari Koordinat"
            title="Cari Koordinat"
            className={`w-11 h-11 sm:w-10 sm:h-10 rounded-xl shadow-md border flex items-center justify-center cursor-pointer transition-colors ${
              isCoordSearchOpen
                ? 'bg-blue-600 border-blue-600 text-white hover:bg-blue-700'
                : 'bg-white border-slate-200/80 text-slate-700 hover:bg-slate-100 hover:text-blue-600'
            }`}
          >
            <Search className="w-4 h-4" />
          </button>
        </div>

        {/* -----------------------------------------------------------------------
            B2. FLOATING USER LOCATION STATUS BAR (BLUE DOT CONTROLS)
           ----------------------------------------------------------------------- */}
        {(userLocationStatus === 'locating' ||
          userLocationStatus === 'active' ||
          userLocationStatus === 'error') && (
            <div
              role="status"
              aria-live="polite"
              className={`absolute bottom-[94px] left-3 right-3 sm:bottom-auto sm:top-4 sm:left-16 sm:right-auto sm:max-w-[340px] z-20 ${
                selectedItr || activeDrawer ? 'hidden sm:block' : ''
              }`}
            >
              {userLocationStatus === 'error' && userLocationError ? (
                <div className="bg-rose-50/95 backdrop-blur-md border border-rose-200 text-rose-800 px-3 py-2 rounded-xl shadow-lg flex items-start justify-between gap-2 text-xs">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p className="font-semibold leading-snug">{userLocationError}</p>
                    <button
                      type="button"
                      onClick={() => {
                        soundEffects.playClick();
                        startUserLocationTracking();
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
                    >
                      Coba Lagi
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      soundEffects.playClick();
                      dismissUserLocationError();
                    }}
                    aria-label="Tutup pemberitahuan lokasi"
                    className="p-1 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-100 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : userLocationStatus === 'locating' ? (
                <div className="bg-white/95 backdrop-blur-md border border-slate-200/90 px-3 py-2 rounded-xl shadow-lg flex items-center justify-between gap-3 text-xs text-slate-700">
                  <div className="flex items-center gap-2 min-w-0">
                    <Loader2 className="w-3.5 h-3.5 text-[#1A73E8] animate-spin shrink-0" />
                    <span className="font-semibold truncate">Mendeteksi lokasi GPS Anda...</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      soundEffects.playClick();
                      stopUserLocationTracking();
                    }}
                    className="text-[11px] font-bold text-slate-500 hover:text-slate-900 px-2 py-1 rounded-lg hover:bg-slate-100 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Batal
                  </button>
                </div>
              ) : userLocation ? (
                <div className="bg-white/95 backdrop-blur-md border border-slate-200/90 px-3 py-2 rounded-xl shadow-lg space-y-1.5 text-xs text-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full bg-[#1A73E8] ring-2 ring-[#1A73E8]/25 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="font-mono font-bold text-[11px] text-slate-900 tabular-nums truncate">
                        {userLocation.lat.toFixed(5)}, {userLocation.lng.toFixed(5)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        soundEffects.playClick();
                        stopUserLocationTracking();
                      }}
                      aria-label="Hentikan pelacakan lokasi"
                      title="Matikan GPS"
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 text-[10.5px] text-slate-500 flex-wrap">
                    <span className="tabular-nums">{formatLocationAccuracy(userLocation.accuracy)}</span>
                    {!isWithinPurworejoArea(userLocation.lat, userLocation.lng) && (
                      <>
                        <span aria-hidden="true">&middot;</span>
                        <span className="text-amber-700 font-semibold">Di luar Purworejo</span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        soundEffects.playClick();
                        inspectCoordinateOnMap(userLocation.lat, userLocation.lng, {
                          autoEnablePolaRuang: true,
                        });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] text-white text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors"
                    >
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span>Cek Zonasi / ITR</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          )}

        {/* -----------------------------------------------------------------------
            C. BOTTOM-LEFT FLOATING: BADGE ZOOM CSRT21 & UPLOAD SPASIAL
           ----------------------------------------------------------------------- */}
        {selectedBasemap === 'csrt2021' && (
          <div
            className={`absolute bottom-[82px] left-3 sm:bottom-[86px] sm:left-4 z-20 ${
              selectedItr || activeDrawer ? 'hidden sm:flex' : 'flex'
            } flex-col items-start gap-1.5 max-w-[calc(100%-24px)] sm:max-w-[420px]`}
          >
            <div className="flex flex-wrap items-center gap-1.5 bg-white/95 backdrop-blur-md border border-slate-200 rounded-xl px-2.5 py-1.5 shadow-md">
              <span className="font-mono text-[10px] font-bold text-slate-800 bg-slate-100 border border-slate-200 rounded-md px-1.5 py-0.5 tabular-nums">
                Z{currentZoom}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 text-[10px] font-semibold ${
                  currentZoom < 19
                    ? 'text-slate-600'
                    : csrtLoadingTiles > 0
                    ? 'text-blue-700'
                    : csrtTileError
                    ? 'text-rose-700'
                    : 'text-emerald-700'
                }`}
              >
                {currentZoom >= 19 && csrtLoadingTiles > 0 ? (
                  <Loader2 className="w-3 h-3 animate-spin shrink-0 text-blue-600" />
                ) : (
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      currentZoom < 19
                        ? 'bg-amber-500'
                        : csrtTileError
                        ? 'bg-rose-500'
                        : 'bg-emerald-500'
                    }`}
                  />
                )}
                {currentZoom < 19
                  ? 'Satelit Umum'
                  : csrtLoadingTiles > 0
                  ? 'Memuat CSRT21...'
                  : csrtTileError
                  ? 'Gagal memuat CSRT21'
                  : csrtLoadedTiles > 0
                  ? `CSRT21 Aktif (${csrtLoadedTiles})`
                  : 'CSRT21 Aktif'}
              </span>
              <button
                type="button"
                onClick={handleZoomToCsrt21}
                disabled={isZoomingToCsrt}
                className="ml-0.5 inline-flex items-center gap-1 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white text-[10px] font-semibold px-2 py-1 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                {isZoomingToCsrt ? (
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                ) : (
                  <Compass className="w-3 h-3 shrink-0" />
                )}
                <span>Zoom ke Area CSRT21 (Z19)</span>
              </button>
            </div>

            {currentZoom >= 19 && csrtTileError && (
              <div className="w-full flex items-center justify-between gap-2 bg-rose-50/95 backdrop-blur-md border border-rose-200 text-rose-800 rounded-xl px-2.5 py-1.5 shadow-sm text-[10px] leading-snug">
                <span className="font-mono break-words min-w-0">{csrtTileError}</span>
                <button
                  type="button"
                  onClick={handleRetryCsrt21}
                  className="inline-flex items-center gap-1 bg-rose-600 hover:bg-rose-700 text-white font-semibold px-2 py-1 rounded-lg transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3 shrink-0" />
                  <span>Coba Lagi</span>
                </button>
              </div>
            )}
          </div>
        )}

        <div className="absolute bottom-5 left-4 z-20 hidden sm:block">
          <button
            type="button"
            onClick={() => {
              soundEffects.playClick();
              setUploadError(null);
              setIsUploadModalOpen(true);
            }}
            className="bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl p-2.5 pr-4 shadow-lg flex items-center gap-3 cursor-pointer hover:shadow-xl transition-all group"
          >
            <div className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-xs group-hover:scale-105 transition-transform">
              <UploadCloud className="w-4 h-4" />
            </div>
            <div className="text-left">
              <div className="text-xs font-bold text-slate-900 group-hover:text-blue-600 transition-colors">
                {uploadedFileName ? `Aktif: ${uploadedFileName}` : 'Upload Polygon'}
              </div>
              <div className="text-[10px] text-slate-500 font-mono">
                GeoJSON &bull; JSON WGS84
              </div>
            </div>
          </button>
        </div>

        {uploadError && (
          <div className="absolute top-[74px] sm:top-20 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-24px)] sm:w-auto max-w-md bg-rose-50 border border-rose-300 text-rose-900 px-3.5 sm:px-4 py-2.5 rounded-xl shadow-lg flex items-center justify-between gap-3 text-xs font-semibold">
            <span>{uploadError}</span>
            <button
              type="button"
              onClick={() => setUploadError(null)}
              aria-label="Tutup pesan kesalahan unggah"
              className="p-1 rounded hover:bg-rose-100 text-rose-700 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* -----------------------------------------------------------------------
            D. CENTER-BOTTOM FLOATING CAPSULE DOCK (RESPONSIVE GRID ON PHONES)
           ----------------------------------------------------------------------- */}
        <div className="absolute bottom-3 left-3 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:bottom-5 z-20 pb-safe">
          <nav className="bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl sm:rounded-full px-1.5 sm:px-2 py-1.5 shadow-xl grid grid-cols-2 sm:flex items-center gap-1 sm:gap-2">
            {/* 1. Basemap */}
            <button
              onClick={() => {
                soundEffects.playClick();
                setActiveDrawer(activeDrawer === 'basemap' ? null : 'basemap');
              }}
              className={`px-1 sm:px-3.5 py-1.5 min-h-[44px] sm:min-h-0 rounded-xl sm:rounded-full text-[10px] sm:text-xs font-semibold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition-all cursor-pointer ${
                activeDrawer === 'basemap'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Layers className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span>Basemap</span>
            </button>

            {/* 2. Layer */}
            <button
              onClick={() => {
                soundEffects.playClick();
                setActiveDrawer(activeDrawer === 'layer' ? null : 'layer');
              }}
              className={`px-1 sm:px-3.5 py-1.5 min-h-[44px] sm:min-h-0 rounded-xl sm:rounded-full text-[10px] sm:text-xs font-semibold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition-all cursor-pointer ${
                activeDrawer === 'layer'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <FolderTree className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
              <span>Layer</span>
            </button>
          </nav>
        </div>

        {/* -----------------------------------------------------------------------
            E. BOTTOM-RIGHT LIVE COORDINATES (MATCHING REFERENCE IMAGE 1)
           ----------------------------------------------------------------------- */}
        <div className="absolute bottom-4 right-4 z-20 hidden md:block pointer-events-none">
          <div className="bg-white/90 backdrop-blur-md border border-slate-200/90 rounded-lg px-2.5 py-1.5 shadow-sm text-right font-mono text-[10px] text-slate-600 leading-tight">
            <div>
              XY: <span className="font-bold text-slate-800">{cursorCoords.lat}, {cursorCoords.lng}</span>
            </div>
            <div className="text-[9px] text-slate-500">
              DMS: {toDMS(cursorCoords.lat, true)} {toDMS(cursorCoords.lng, false)}
            </div>
            <div className="text-[8px] text-slate-400 mt-0.5">
              Skala 1:50.000 &bull; Leaflet &bull; &copy; OpenStreetMap
            </div>
          </div>
        </div>

        {/* -----------------------------------------------------------------------
            F. PANEL INFORMASI ZONASI (SIDEBAR / POP-UP DI SISI KANAN LAYAR)
            Berdasarkan PERDA Kabupaten Purworejo No. 10 Tahun 2021
           ----------------------------------------------------------------------- */}
        {selectedItr && (
          <aside className="fixed sm:absolute inset-x-0 bottom-0 sm:inset-x-auto sm:top-16 sm:bottom-3 sm:right-4 md:right-6 w-full sm:w-[410px] md:w-[450px] z-40 max-h-[82dvh] sm:max-h-[calc(100dvh-76px)] flex flex-col bg-white/98 backdrop-blur-xl border-t sm:border border-slate-300 rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden font-sans animate-in fade-in slide-in-from-bottom sm:slide-in-from-right duration-250 select-text pb-safe">
            {/* Mobile Sheet Handle */}
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-white/95 shrink-0" aria-hidden="true">
              <div className="w-10 h-1 rounded-full bg-slate-300" />
            </div>

            {/* 1. STICKY HEADER DENGAN TOMBOL TUTUP (X) */}
            <div className="px-4 py-3 sm:p-4.5 border-b border-slate-200 bg-white/95 backdrop-blur-md flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-blue-100 text-blue-800 border border-blue-200">
                    {selectedItr.sourceLayer?.toLowerCase().includes('rdtr')
                      ? 'RDTR KAB. PURWOREJO'
                      : 'PERDA NO. 10 TAHUN 2021'}
                  </span>
                  <span className="text-[10px] text-slate-500 font-bold uppercase">
                    {selectedItr.sourceLayer || 'RTRW KABUPATEN PURWOREJO'}
                  </span>
                </div>
                <h2 className="text-base sm:text-lg font-black text-slate-900 leading-tight">
                  Panel Informasi Zonasi
                </h2>
              </div>
              <button
                onClick={() => {
                  soundEffects.playClick();
                  setSelectedItr(null);
                }}
                title="Tutup (X)"
                aria-label="Tutup Panel Informasi"
                className="w-10 h-10 sm:w-8 sm:h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 flex items-center justify-center transition-all cursor-pointer shrink-0 shadow-2xs"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 2. SCROLLABLE BODY (FORMAT TEKS TEBAL & BULLET POINTS) */}
            {(() => {
              const isRdtrSubLayer = Boolean(selectedItr.sourceLayer?.toLowerCase().includes('rdtr'));
              return (
                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs text-slate-800 leading-relaxed no-scrollbar">

                  {/* KOLOM ZONASI (KODE ZONA, NAMA KAWASAN & TITIK KOORDINAT UNTUK RDTR) */}
                  <div className="p-3.5 rounded-2xl border bg-slate-50/80 border-slate-200 flex items-start gap-3 shadow-2xs">
                    <div
                      className="w-13 h-13 rounded-xl flex items-center justify-center font-black text-white text-base shadow-sm shrink-0 border border-black/20"
                      style={{ backgroundColor: selectedItr.aturan?.color || '#2563eb' }}
                    >
                      {selectedItr.aturan?.kodeZona || selectedItr.zoneCode}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1 mb-0.5">
                        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                          Kode Zona: <strong>&quot;{selectedItr.aturan?.kodeZona || selectedItr.zoneCode}&quot;</strong>
                        </span>
                        <span className="text-[10px] font-bold text-slate-500">
                          {selectedItr.aturan?.category || selectedItr.category}
                        </span>
                      </div>
                      <h3 className="font-black text-sm sm:text-base text-slate-950 leading-snug">
                        {selectedItr.aturan?.namaKawasan || selectedItr.zoneName}
                      </h3>
                      <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-black ${
                            selectedItr.status === 'SESUAI'
                              ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                              : selectedItr.status === 'BERSYARAT'
                              ? 'bg-amber-100 text-amber-900 border border-amber-300'
                              : 'bg-rose-100 text-rose-900 border border-rose-300'
                          }`}
                        >
                          {selectedItr.status === 'SESUAI' ? '✓ ' : selectedItr.status === 'BERSYARAT' ? '⚠️ ' : '⛔ '}
                          {selectedItr.statusLabel}
                        </span>
                      </div>

                      <div className="mt-2.5 pt-2 border-t border-slate-200/80 text-[11px] font-mono text-slate-700 space-y-1">
                        <div>
                          <strong className="font-sans text-slate-800">Titik Koordinat:</strong>{' '}
                          {Math.abs(selectedItr.lat)}&deg; {selectedItr.lat < 0 ? 'S' : 'N'}, {selectedItr.lng}&deg; E
                        </div>
                        {(selectedItr.desaName || selectedItr.kecamatanName) && (
                          <div className="font-sans text-[11px] text-slate-600">
                            <strong>Wilayah:</strong>{' '}
                            {selectedItr.desaName ? `Desa ${selectedItr.desaName}, Kec. ` : ''}
                            {selectedItr.kecamatanName}
                          </div>
                        )}
                        <div className="pt-1 font-sans">
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${selectedItr.lat},${selectedItr.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => soundEffects.playClick()}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-bold text-[11px] transition-colors"
                          >
                            <MapPin className="w-3.5 h-3.5 shrink-0" />
                            <span>Buka di Google Maps</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* KETENTUAN PEMANFAATAN */}
                  {isRdtrSubLayer ? (
                    <div className="border border-slate-200 rounded-2xl p-4 bg-white shadow-2xs space-y-3">
                      <div className="flex items-center justify-between pb-1.5 border-b border-slate-100">
                        <h4 className="font-black text-xs uppercase tracking-wide text-slate-900">
                          Ketentuan Pemanfaatan
                        </h4>
                        <span className="text-[10px] font-mono font-bold text-slate-500">
                          ITBX RDTR
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={handleOpenItbxModal}
                        className="w-full py-3 px-4 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white font-bold text-xs flex items-center justify-between gap-2 shadow-sm transition-colors cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2">
                          <BookOpen className="w-4 h-4 shrink-0" />
                          <span>Cek Ketentuan ITBX</span>
                        </span>
                        <ChevronRight className="w-4 h-4 shrink-0" />
                      </button>
                    </div>
                  ) : (() => {
                    const rtrwCsvKetentuan = getKetentuanPemanfaatanForRtrwZone(
                      rtrwKetentuanRows,
                      selectedItr.aturan?.kodeZona || selectedItr.zoneCode,
                      selectedItr.polygonProps?.NAMOBJ
                    );
                    const categoryStyles: Record<
                      number,
                      { box: string; title: string; dot: string; text: string; badge: string }
                    > = {
                      1: {
                        box: 'bg-emerald-50/70 border-emerald-200 text-emerald-950',
                        title: 'text-emerald-900',
                        dot: 'bg-emerald-600',
                        text: 'text-emerald-950',
                        badge: 'bg-emerald-100 text-emerald-800 border-emerald-200'
                      },
                      3: {
                        box: 'bg-sky-50/70 border-sky-200 text-sky-950',
                        title: 'text-sky-900',
                        dot: 'bg-sky-600',
                        text: 'text-sky-950',
                        badge: 'bg-sky-100 text-sky-800 border-sky-200'
                      },
                      2: {
                        box: 'bg-amber-50/70 border-amber-200 text-amber-950',
                        title: 'text-amber-900',
                        dot: 'bg-amber-600',
                        text: 'text-amber-950',
                        badge: 'bg-amber-100 text-amber-800 border-amber-200'
                      },
                      4: {
                        box: 'bg-orange-50/70 border-orange-200 text-orange-950',
                        title: 'text-orange-900',
                        dot: 'bg-orange-600',
                        text: 'text-orange-950',
                        badge: 'bg-orange-100 text-orange-800 border-orange-200'
                      },
                      5: {
                        box: 'bg-rose-50/70 border-rose-200 text-rose-950',
                        title: 'text-rose-900',
                        dot: 'bg-rose-600',
                        text: 'text-rose-950',
                        badge: 'bg-rose-100 text-rose-800 border-rose-200'
                      }
                    };

                    return (
                      <div className="border border-slate-200 rounded-2xl p-4 bg-white shadow-2xs space-y-3">
                        <div className="flex items-start justify-between gap-2 pb-1.5 border-b border-slate-100">
                          <div>
                            <h4 className="font-black text-xs uppercase tracking-wide text-slate-900">
                              Ketentuan Pemanfaatan
                            </h4>
                            {rtrwCsvKetentuan && (
                              <p className="text-[10px] text-slate-500 mt-0.5 font-medium">
                                {rtrwCsvKetentuan.kawasanLabel} ({rtrwCsvKetentuan.totalItems} ketentuan)
                              </p>
                            )}
                          </div>
                          {(rtrwCsvKetentuan?.rujukanSummary || selectedItr.aturan?.rujukanPemanfaatan) && (
                            <span className="text-[10px] font-mono font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md border border-slate-200 shrink-0">
                              {rtrwCsvKetentuan?.rujukanSummary || `Rujukan: ${selectedItr.aturan?.rujukanPemanfaatan}`}
                            </span>
                          )}
                        </div>

                        {rtrwCsvKetentuan ? (
                          <div className="space-y-2.5">
                            {rtrwCsvKetentuan.groups.map((group) => {
                              const style = categoryStyles[group.kodeKategori] || categoryStyles[2];
                              return (
                                <div
                                  key={group.kodeKategori}
                                  className={`p-3 rounded-xl border ${style.box}`}
                                >
                                  <div className="flex items-center justify-between gap-2 mb-2">
                                    <strong className={`${style.title} text-xs flex items-center gap-1.5`}>
                                      <span className={`w-2 h-2 rounded-full ${style.dot} shrink-0`} />
                                      <span>{group.kategori}:</span>
                                    </strong>
                                    <span className={`text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded border ${style.badge}`}>
                                      {group.items.length} butir
                                    </span>
                                  </div>
                                  <ul className={`space-y-2 text-[11px] ${style.text}`}>
                                    {group.items.map((item) => (
                                      <li
                                        key={item.no}
                                        className="leading-snug pl-2.5 border-l-2 border-current/25"
                                      >
                                        <div className="font-semibold">{item.kegiatan}</div>
                                        {item.syaratCatatan && (
                                          <div className="text-[10px] opacity-85 mt-0.5 font-normal">
                                            Syarat/Catatan: {item.syaratCatatan}
                                          </div>
                                        )}
                                        <div className="text-[9.5px] font-mono opacity-70 mt-0.5">
                                          Rujukan: {item.rujukan}
                                        </div>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <>
                            {/* Fallback untuk zona lindung yang belum tercantum di CSV */}
                            {selectedItr.aturan?.ketentuanPemanfaatan?.diperbolehkan && selectedItr.aturan.ketentuanPemanfaatan.diperbolehkan.length > 0 && (
                              <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-emerald-950">
                                <strong className="text-emerald-900 text-xs flex items-center gap-1.5 mb-1.5">
                                  <span className="w-2 h-2 rounded-full bg-emerald-600"></span>
                                  Diperbolehkan:
                                </strong>
                                <ul className="list-disc list-inside space-y-1 text-[11px] text-emerald-950 pl-1 font-medium">
                                  {selectedItr.aturan.ketentuanPemanfaatan.diperbolehkan.map((item, idx) => (
                                    <li key={idx} className="leading-snug">
                                      <strong>{item}</strong>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {selectedItr.aturan?.ketentuanPemanfaatan?.diperbolehkanBersyarat && selectedItr.aturan.ketentuanPemanfaatan.diperbolehkanBersyarat.length > 0 && (
                              <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 text-amber-950">
                                <strong className="text-amber-900 text-xs flex items-center gap-1.5 mb-1.5">
                                  <span className="w-2 h-2 rounded-full bg-amber-600"></span>
                                  Diperbolehkan Bersyarat:
                                </strong>
                                <ul className="list-disc list-inside space-y-1 text-[11px] text-amber-950 pl-1 font-medium">
                                  {selectedItr.aturan.ketentuanPemanfaatan.diperbolehkanBersyarat.map((item, idx) => (
                                    <li key={idx} className="leading-snug">
                                      <strong>{item}</strong>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {selectedItr.aturan?.ketentuanPemanfaatan?.dilarang && selectedItr.aturan.ketentuanPemanfaatan.dilarang.length > 0 && (
                              <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 text-rose-950">
                                <strong className="text-rose-900 text-xs flex items-center gap-1.5 mb-1.5">
                                  <span className="w-2 h-2 rounded-full bg-rose-600"></span>
                                  Dilarang:
                                </strong>
                                <ul className="list-disc list-inside space-y-1 text-[11px] text-rose-950 pl-1 font-medium">
                                  {selectedItr.aturan.ketentuanPemanfaatan.dilarang.map((item, idx) => (
                                    <li key={idx} className="leading-snug">
                                      <strong>{item}</strong>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}

                            {selectedItr.aturan?.ketentuanPemanfaatan?.jarakAman && (
                              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-[11.5px] leading-relaxed">
                                <strong>Jarak Aman:</strong> {selectedItr.aturan.ketentuanPemanfaatan.jarakAman}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })()}

              {/* PARAMETER INTENSITAS BANGUNAN */}
              {!selectedItr.isOutsideBoneBolango && (
                <div className="border border-slate-200 rounded-2xl p-4 bg-white shadow-2xs space-y-2">
                  <span className="font-bold text-[11px] uppercase tracking-wide text-slate-500 block">
                    Parameter Intensitas Bangunan
                  </span>
                  <div className="grid grid-cols-3 gap-2 text-center font-mono py-1">
                    <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-[9px] text-slate-500 font-sans">KDB Maks</div>
                      <div className="font-black text-blue-700 text-xs mt-0.5">
                        {selectedItr.kdbDisplay ?? `${selectedItr.kdbMax}%`}
                      </div>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-[9px] text-slate-500 font-sans">KLB Maks</div>
                      <div className="font-black text-blue-700 text-xs mt-0.5">
                        {selectedItr.klbDisplay ?? selectedItr.klbMax}
                      </div>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="text-[9px] text-slate-500 font-sans">KDH Min</div>
                      <div className="font-black text-blue-700 text-xs mt-0.5">
                        {selectedItr.kdhDisplay ?? `${selectedItr.kdhMin}%`}
                      </div>
                    </div>
                  </div>
                  {selectedItr.intensitasNote && (
                    <p className="text-[10px] text-slate-500 leading-snug pt-0.5">
                      {selectedItr.intensitasNote}
                    </p>
                  )}
                </div>
              )}

              {/* TOMBOL AKSI CEPAT */}
              <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <button
                  onClick={() => {
                    soundEffects.playClick();
                    onOpenKkprCalc(
                      selectedItr.aturan?.kodeZona || selectedItr.zoneCode,
                      selectedItr.sourceLayer,
                      selectedItr.polygonProps?.NAMOBJ || selectedItr.zoneName
                    );
                  }}
                  className="w-full sm:flex-1 py-2.5 min-h-[44px] sm:min-h-0 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
                >
                  <span>Simulasi Intensitas Bangunan</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  onClick={() => {
                    soundEffects.playClick();
                    setIsPrintModalOpen(true);
                  }}
                  className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] sm:min-h-0 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer border border-slate-200"
                >
                  <Printer className="w-4 h-4 text-blue-600" />
                  <span>Cetak ITR</span>
                </button>
              </div>

                </div>
              );
            })()}
          </aside>
        )}

        {/* -----------------------------------------------------------------------
            G. RIGHT DRAWER PANEL (BOTTOM SHEET ON PHONES, RIGHT PANEL ON DESKTOP)
           ----------------------------------------------------------------------- */}
        {activeDrawer && (
          <aside className="fixed sm:absolute inset-x-0 bottom-0 sm:inset-x-auto sm:top-0 sm:right-0 sm:bottom-0 w-full sm:w-[380px] md:w-[420px] max-h-[72dvh] sm:max-h-none bg-white border-t sm:border-t-0 sm:border-l border-slate-200 rounded-t-3xl sm:rounded-none shadow-2xl z-30 flex flex-col font-sans animate-in slide-in-from-bottom sm:slide-in-from-right duration-200 overflow-hidden pb-safe">
            {/* Mobile Drag Handle */}
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-white shrink-0" aria-hidden="true">
              <div className="w-10 h-1 rounded-full bg-slate-300" />
            </div>

            {/* Drawer Header */}
            <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-slate-200 flex items-center justify-between bg-white shrink-0">
              <h2 className="font-extrabold text-base text-slate-900 capitalize">
                {activeDrawer === 'layer' ? 'Layer' : 'Pilihan Basemap'}
              </h2>
              <button
                onClick={() => {
                  soundEffects.playClick();
                  setActiveDrawer(null);
                }}
                className="w-10 h-10 sm:w-8 sm:h-8 rounded-full bg-slate-100 sm:bg-transparent hover:bg-slate-100 text-slate-500 hover:text-slate-800 flex items-center justify-center cursor-pointer transition-colors"
                title="Tutup Panel"
                aria-label="Tutup Panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Drawer Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* =================================================================
                  TAB 1: LAYER (MATCHING REFERENCE IMAGE 2)
                 ================================================================= */}
              {activeDrawer === 'layer' && (
                <div className="space-y-4 text-xs font-sans">
                  {/* Card 1: Administrasi (Batas Administrasi Desa & Label Nama Desa) */}
                  <div className="bg-slate-50 rounded-2xl border border-slate-200 p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-900 text-sm">
                        <input
                          type="checkbox"
                          checked={showAdministrasi}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setShowAdministrasi(checked);
                            if (checked && !showBatasDesa && !showLabelDesa) {
                              setShowBatasDesa(true);
                              setShowLabelDesa(true);
                            }
                            soundEffects.playClick();
                          }}
                          className="w-4 h-4 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
                        />
                        <span>Administrasi</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="range"
                          min="0.1"
                          max="1"
                          step="0.05"
                          value={adminOpacity}
                          onChange={(e) => setAdminOpacity(Number(e.target.value))}
                          className="w-16 h-1.5 bg-slate-300 rounded-lg appearance-none cursor-pointer accent-blue-600"
                          title="Transparansi Layer"
                        />
                      </div>
                    </div>

                    {/* Sub-layers checklist */}
                    <div className="pl-6 space-y-2.5 pt-1 border-t border-slate-200/80">
                      <div className="flex items-center justify-between text-slate-700">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showAdministrasi && showBatasDesa}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setShowBatasDesa(checked);
                              if (checked && !showAdministrasi) setShowAdministrasi(true);
                              soundEffects.playClick();
                            }}
                            className="w-3.5 h-3.5 rounded text-blue-600 cursor-pointer"
                          />
                          <span>Batas administrasi desa</span>
                        </label>
                        <span className="w-5 border-t-2 border-dashed border-yellow-400 shrink-0" aria-hidden="true" />
                      </div>
                      <div className="flex items-center justify-between text-slate-700">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showAdministrasi && showLabelDesa}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setShowLabelDesa(checked);
                              if (checked && !showAdministrasi) setShowAdministrasi(true);
                              soundEffects.playClick();
                            }}
                            className="w-3.5 h-3.5 rounded text-blue-600 cursor-pointer"
                          />
                          <span>Label nama desa</span>
                        </label>
                        <span
                          className="text-[10px] font-bold text-slate-900 px-1 rounded bg-slate-200/70 shrink-0"
                          style={{ textShadow: '0 0 2px #fff, 0 0 4px #fff' }}
                          aria-hidden="true"
                        >
                          Desa
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Card 2: POLA RUANG (3 Sub-Layer) */}
                  <div className="bg-slate-50 rounded-2xl border border-slate-200 p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-900 text-sm">
                        <input
                          type="checkbox"
                          checked={showPolaRuang}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setShowPolaRuang(checked);
                            if (checked && !showPolaRtrw && !showPolaRdtrPwjKta && !showPolaRdtrYia) {
                              setShowPolaRtrw(true);
                              if (isRdtrPwjKtaLoaded) setShowPolaRdtrPwjKta(true);
                              if (isRdtrYiaLoaded) setShowPolaRdtrYia(true);
                            }
                            soundEffects.playClick();
                          }}
                          className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                        />
                        <span>Pola Ruang</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="range"
                          min="0.1"
                          max="1"
                          step="0.05"
                          value={polaRuangOpacity}
                          onChange={(e) => setPolaRuangOpacity(Number(e.target.value))}
                          className="w-16 h-1.5 bg-slate-300 rounded-lg appearance-none cursor-pointer accent-emerald-600"
                          title="Transparansi Layer Pola Ruang"
                        />
                      </div>
                    </div>

                    {/* 3 Sub-Layer Pola Ruang */}
                    <div className="pl-3 space-y-2 pt-2 border-t border-slate-200/80 text-[11px] text-slate-700">
                      {/* Sub-layer 1: RTRW Kab. Purworejo */}
                      <div className="rounded-xl bg-white border border-slate-200/90 p-2 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-0">
                            <input
                              type="checkbox"
                              checked={showPolaRuang && showPolaRtrw}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setShowPolaRtrw(checked);
                                if (checked && !showPolaRuang) setShowPolaRuang(true);
                                soundEffects.playClick();
                              }}
                              className="w-3.5 h-3.5 mt-0.5 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0"
                            />
                            <span className="font-semibold text-slate-800 leading-snug">
                              1. Rencana Tata Ruang Wilayah Kab. Purworejo
                            </span>
                          </label>
                          <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            isPolaRuangLoaded
                              ? showPolaRuang && showPolaRtrw
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-slate-100 text-slate-500'
                              : 'bg-amber-100 text-amber-700'
                          }`}>
                            {isPolaRuangLoaded ? `${polaRuangTotalFeatures} zona` : 'Memuat'}
                          </span>
                        </div>
                        <div className="pl-5 flex items-center justify-between gap-2">
                          <span className="text-[9.5px] text-slate-500 font-mono truncate">{polaRuangFileName}</span>
                        </div>
                      </div>

                      {/* Sub-layer 2: RDTR Perkotaan Purworejo-Kutoarjo */}
                      <div className="rounded-xl bg-white border border-slate-200/90 p-2 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-0">
                            <input
                              type="checkbox"
                              checked={showPolaRuang && showPolaRdtrPwjKta}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setShowPolaRdtrPwjKta(checked);
                                if (checked && !showPolaRuang) setShowPolaRuang(true);
                                soundEffects.playClick();
                              }}
                              className="w-3.5 h-3.5 mt-0.5 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0"
                            />
                            <span className="font-semibold text-slate-800 leading-snug">
                              2. RDTR Perkotaan Purworejo-Kutoarjo
                            </span>
                          </label>
                          <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            isRdtrPwjKtaLoaded
                              ? showPolaRuang && showPolaRdtrPwjKta
                                ? 'bg-teal-100 text-teal-800'
                                : 'bg-slate-100 text-slate-500'
                              : 'bg-amber-100 text-amber-700'
                          }`}>
                            {isRdtrPwjKtaLoaded ? `${rdtrPwjKtaTotalFeatures} zona` : 'Memuat'}
                          </span>
                        </div>
                        <div className="pl-5 flex items-center justify-between gap-2">
                          <span className="text-[9.5px] text-slate-500 font-mono truncate">{rdtrPwjKtaFileName}</span>
                        </div>
                      </div>

                      {/* Sub-layer 3: RDTR Perbatasan Sekitar YIA */}
                      <div className="rounded-xl bg-white border border-slate-200/90 p-2 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-0">
                            <input
                              type="checkbox"
                              checked={showPolaRuang && showPolaRdtrYia}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setShowPolaRdtrYia(checked);
                                if (checked && !showPolaRuang) setShowPolaRuang(true);
                                soundEffects.playClick();
                              }}
                              className="w-3.5 h-3.5 mt-0.5 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0"
                            />
                            <span className="font-semibold text-slate-800 leading-snug">
                              3. RDTR Perbatasan Sekitar YIA
                            </span>
                          </label>
                          <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            isRdtrYiaLoaded
                              ? showPolaRuang && showPolaRdtrYia
                                ? 'bg-cyan-100 text-cyan-800'
                                : 'bg-slate-100 text-slate-500'
                              : 'bg-amber-100 text-amber-700'
                          }`}>
                            {isRdtrYiaLoaded ? `${rdtrYiaTotalFeatures} zona` : 'Memuat'}
                          </span>
                        </div>
                        <div className="pl-5 flex items-center justify-between gap-2">
                          <span className="text-[9.5px] text-slate-500 font-mono truncate">
                            {rdtrYiaFileName || 'RDTR_Border.json'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Card 3: STRUKTUR RUANG (2 Sub-Layer) */}
                  <div className="bg-slate-50 rounded-2xl border border-slate-200 p-3.5 space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-900 text-sm">
                        <input
                          type="checkbox"
                          checked={showStrukturRuang}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setShowStrukturRuang(checked);
                            if (checked && !showStrukturTransportasi && !showStrukturPerkotaan) {
                              setShowStrukturTransportasi(true);
                              setShowStrukturPerkotaan(true);
                            }
                            soundEffects.playClick();
                          }}
                          className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                        />
                        <span>Struktur Ruang</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="range"
                          min="0.1"
                          max="1"
                          step="0.05"
                          value={strukturRuangOpacity}
                          onChange={(e) => setStrukturRuangOpacity(Number(e.target.value))}
                          className="w-16 h-1.5 bg-slate-300 rounded-lg appearance-none cursor-pointer accent-indigo-600"
                          title="Transparansi Layer Struktur Ruang"
                        />
                      </div>
                    </div>

                    {/* 2 Sub-Layers Struktur Ruang */}
                    <div className="pl-3 space-y-2 pt-2 border-t border-slate-200/80 text-[11px] text-slate-700">
                      {/* Sub-layer 1: Struktur Jaringan Transportasi */}
                      <div className="rounded-xl bg-white border border-slate-200/90 p-2 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-0">
                            <input
                              type="checkbox"
                              checked={showStrukturRuang && showStrukturTransportasi}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setShowStrukturTransportasi(checked);
                                if (checked && !showStrukturRuang) setShowStrukturRuang(true);
                                soundEffects.playClick();
                              }}
                              className="w-3.5 h-3.5 mt-0.5 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0"
                            />
                            <span className="font-semibold text-slate-800 leading-snug">
                              1. Struktur Jaringan Transportasi
                            </span>
                          </label>
                          <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            isStrukturRuangLoaded
                              ? showStrukturRuang && showStrukturTransportasi
                                ? 'bg-indigo-100 text-indigo-700'
                                : 'bg-slate-100 text-slate-500'
                              : 'bg-amber-100 text-amber-700'
                          }`}>
                            {isStrukturRuangLoaded ? `${strukturRuangTotalFeatures} segmen` : 'Memuat'}
                          </span>
                        </div>
                        <div className="pl-5 flex items-center justify-between gap-2">
                          <span className="text-[9.5px] text-slate-500 font-mono truncate">{strukturRuangFileName}</span>
                          <div className="flex items-center gap-1 shrink-0" aria-hidden="true">
                            <span className="w-3 h-1 bg-[#dc2626] rounded-xs"></span>
                            <span className="w-3 h-0.5 bg-[#eab308]"></span>
                            <span className="w-3 h-0.5 border-t-2 border-dashed border-[#0f172a]"></span>
                          </div>
                        </div>
                      </div>

                      {/* Sub-layer 2: Struktur Internal Perkotaan */}
                      <div className="rounded-xl bg-white border border-slate-200/90 p-2 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-0">
                            <input
                              type="checkbox"
                              checked={showStrukturRuang && showStrukturPerkotaan}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setShowStrukturPerkotaan(checked);
                                if (checked && !showStrukturRuang) setShowStrukturRuang(true);
                                soundEffects.playClick();
                              }}
                              className="w-3.5 h-3.5 mt-0.5 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0"
                            />
                            <span className="font-semibold text-slate-800 leading-snug">
                              2. Struktur Internal Perkotaan
                            </span>
                          </label>
                          <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            isStrukturPerkotaanLoaded
                              ? showStrukturRuang && showStrukturPerkotaan
                                ? 'bg-indigo-100 text-indigo-700'
                                : 'bg-slate-100 text-slate-500'
                              : 'bg-amber-100 text-amber-700'
                          }`}>
                            {isStrukturPerkotaanLoaded ? `${strukturPerkotaanTotalFeatures} titik` : 'Memuat'}
                          </span>
                        </div>
                        <div className="pl-5 flex items-center justify-between gap-2">
                          <span className="text-[9.5px] text-slate-500 font-mono truncate">
                            {strukturPerkotaanFileName}
                          </span>
                          <div className="flex items-center gap-1 shrink-0 text-[8.5px] font-bold" aria-hidden="true">
                            <span className="text-[#EF4444]">▲ PKL</span>
                            <span className="text-[#3B82F6]">▲ PPK</span>
                            <span className="text-[#10B981]">▲ PPL</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Akses Upload Spasial khusus tampilan ponsel */}
                  <button
                    type="button"
                    onClick={() => {
                      soundEffects.playClick();
                      setUploadError(null);
                      setIsUploadModalOpen(true);
                    }}
                    className="sm:hidden w-full bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-2xl p-3 flex items-center gap-3 cursor-pointer transition-colors text-left"
                  >
                    <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                      <UploadCloud className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {uploadedFileName ? `Aktif: ${uploadedFileName}` : 'Upload Polygon'}
                      </div>
                      <div className="text-[10px] text-slate-600 font-mono">
                        GeoJSON &bull; JSON WGS84
                      </div>
                    </div>
                  </button>
                </div>
              )}

              {/* =================================================================
                  TAB 4: BASEMAP (MATCHING REFERENCE IMAGE 1 & 2)
                 ================================================================= */}
              {activeDrawer === 'basemap' && (
                <div className="grid grid-cols-2 gap-3 text-xs font-sans">
                  {/* Basemap 1: OSM */}
                  <div
                    onClick={() => handleChangeBasemap('osm')}
                    className={`p-3 rounded-2xl border transition-all cursor-pointer text-left ${
                      selectedBasemap === 'osm'
                        ? 'border-blue-600 bg-blue-50/50 ring-2 ring-blue-600/20'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="h-16 rounded-xl bg-slate-200 mb-2 flex items-center justify-center font-bold text-slate-500 text-xs overflow-hidden border border-slate-300">
                      Standard OSM
                    </div>
                    <span className="font-bold text-slate-900 block text-xs">OpenStreetMap</span>
                    <span className="text-[10px] text-slate-500">Peta Vektor Standar</span>
                  </div>

                  {/* Basemap 2: Satelit */}
                  <div
                    onClick={() => handleChangeBasemap('satelit')}
                    className={`p-3 rounded-2xl border transition-all cursor-pointer text-left ${
                      selectedBasemap === 'satelit'
                        ? 'border-blue-600 bg-blue-50/50 ring-2 ring-blue-600/20'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="h-16 rounded-xl bg-slate-800 text-white mb-2 flex items-center justify-center font-bold text-xs overflow-hidden border border-slate-700">
                      Citra Satelit
                    </div>
                    <span className="font-bold text-slate-900 block text-xs">Esri Imagery</span>
                    <span className="text-[10px] text-slate-500">Foto Udara Resolusi Tinggi</span>
                  </div>

                  {/* Basemap 3: CSRT 2021 (PMTiles + Transisi Otomatis Esri Imagery) */}
                  <div
                    onClick={() => handleChangeBasemap('csrt2021')}
                    className={`p-3 rounded-2xl border transition-all cursor-pointer text-left ${
                      selectedBasemap === 'csrt2021'
                        ? 'border-blue-600 bg-blue-50/50 ring-2 ring-blue-600/20'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="h-16 rounded-xl bg-emerald-950 text-emerald-100 mb-2 flex items-center justify-center font-bold text-xs overflow-hidden border border-emerald-800">
                      CSRT 2021
                    </div>
                    <span className="font-bold text-slate-900 block text-xs">CSRT 2021</span>
                    <span className="text-[10px] text-slate-500">PMTiles Ultra Tajam (Z19–22)</span>
                  </div>

                  {/* Basemap 4: Topo */}
                  <div
                    onClick={() => handleChangeBasemap('topo')}
                    className={`p-3 rounded-2xl border transition-all cursor-pointer text-left ${
                      selectedBasemap === 'topo'
                        ? 'border-blue-600 bg-blue-50/50 ring-2 ring-blue-600/20'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="h-16 rounded-xl bg-amber-50 text-amber-800 mb-2 flex items-center justify-center font-bold text-xs overflow-hidden border border-amber-200">
                      Kontur Topo
                    </div>
                    <span className="font-bold text-slate-900 block text-xs">OpenTopoMap</span>
                    <span className="text-[10px] text-slate-500">Garis Ketinggian / Morfologi</span>
                  </div>
                </div>
              )}
            </div>

            {/* Drawer Footer */}
            <div className="p-3.5 bg-slate-50 border-t border-slate-200 text-[10px] text-slate-500 flex items-center justify-between">
              <span>Sintaru Purworejo</span>
              <span className="font-mono text-blue-600 font-bold">WGS 84 / UTM 49S</span>
            </div>
          </aside>
        )}
      </div>

      {/* =========================================================================
          3. UPLOAD SPASIAL MODAL (SHP / KML / GEOJSON)
         ========================================================================= */}
      {isUploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm overflow-y-auto animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl sm:rounded-3xl p-5 sm:p-6 max-w-md w-full shadow-2xl relative my-auto border border-slate-200 text-slate-900">
            <button
              onClick={() => setIsUploadModalOpen(false)}
              aria-label="Tutup modal unggah spasial"
              className="absolute top-3.5 right-3.5 sm:top-4 sm:right-4 w-10 h-10 sm:w-8 sm:h-8 rounded-full hover:bg-slate-100 flex items-center justify-center text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3 mb-4 pr-8">
              <div className="w-10 h-10 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                <UploadCloud className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-base text-slate-900">Upload Polygon</h3>
                <p className="text-xs text-slate-500">Tampilkan layer GeoJSON atau JSON WGS84 Anda di peta</p>
              </div>
            </div>

            <label className="border-2 border-dashed border-slate-300 hover:border-blue-500 rounded-2xl p-6 flex flex-col items-center justify-center gap-2 cursor-pointer transition-colors bg-slate-50/50">
              <FileCheck className="w-8 h-8 text-blue-600" />
              <span className="text-xs font-bold text-slate-800">Pilih file GeoJSON atau JSON</span>
              <span className="text-[10px] text-slate-400">Maksimum ukuran 15 MB</span>
              <input
                type="file"
                accept=".json,.geojson"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>

            <div className="mt-4 text-[11px] text-slate-500 leading-relaxed bg-slate-50 p-3 rounded-xl border border-slate-200">
              Data yang Anda unggah diproses langsung di browser secara aman tanpa disimpan di server luar.
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          4. PRINT OFFICIAL ITR SHEET MODAL
         ========================================================================= */}
      {isPrintModalOpen && selectedItr && !selectedItr.isOutsideBoneBolango && (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-md overflow-y-auto">
          <div className="bg-white text-slate-900 max-w-xl w-full rounded-2xl sm:rounded-3xl p-4 sm:p-8 shadow-2xl relative my-auto animate-in fade-in zoom-in-95 duration-150 font-sans border border-slate-200">
            <button
              onClick={() => setIsPrintModalOpen(false)}
              aria-label="Tutup lembar cetak ITR"
              className="absolute top-3.5 right-3.5 sm:top-5 sm:right-5 w-10 h-10 sm:w-8 sm:h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="pb-3 border-b-2 border-slate-900 mb-4 flex items-center justify-center gap-2.5 sm:gap-3 pr-8 sm:pr-0">
              <img
                src="/assets/aistudio/Logo_Kabupaten_Purworejo_75094340.png"
                alt="Lambang Kabupaten Purworejo"
                className="w-9 h-9 sm:w-11 sm:h-11 object-contain shrink-0"
              />
              <div className="text-center">
                <h3 className="font-black text-xs sm:text-sm uppercase tracking-tight text-slate-900">
                  PEMERINTAH KABUPATEN PURWOREJO
                </h3>
                <h4 className="font-bold text-[11px] sm:text-xs uppercase text-slate-700">
                  DINAS PEKERJAAN UMUM DAN PENATAAN RUANG
                </h4>
                <p className="text-[10px] text-slate-500 font-sans mt-0.5">
                  LEMBAR INFORMASI TATA RUANG (ITR) MANDIRI
                </p>
              </div>
            </div>

            <div className="space-y-3 text-xs font-sans">
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 grid grid-cols-2 gap-2">
                <div className="col-span-2">
                  <span className="text-[10px] text-slate-500 block">WILAYAH (DESA / KECAMATAN)</span>
                  <span className="font-bold text-slate-900">
                    {selectedItr.desaName ? `Desa ${selectedItr.desaName}, Kec. ` : ''}
                    {selectedItr.kecamatanName}
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-[10px] text-slate-500 block">KOORDINAT TITIK</span>
                  <span className="font-mono font-bold text-slate-900">
                    {Math.abs(selectedItr.lat)}&deg; {selectedItr.lat < 0 ? 'S' : 'N'}, {selectedItr.lng}&deg; E
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-[10px] text-slate-500 block">PERUNTUKAN RUANG</span>
                  <span className="font-bold text-slate-900">
                    [{selectedItr.zoneCode}] {selectedItr.zoneName}
                  </span>
                </div>
              </div>

              <div>
                <span className="text-[11px] font-bold text-slate-800 block mb-1">
                  Status Kesesuaian Ruang:
                </span>
                <div className="p-2 rounded-xl border bg-slate-50 font-bold text-slate-900">
                  {selectedItr.statusLabel}
                </div>
              </div>

              <div>
                <span className="text-[11px] font-bold text-slate-800 block mb-1">
                  Ketentuan Intensitas Bangunan:
                </span>
                <table className="w-full border-collapse border border-slate-200 text-slate-800 text-[11px]">
                  <tbody>
                    <tr className="border-b border-slate-200">
                      <td className="p-2 bg-slate-50">Koefisien Dasar Bangunan (KDB Maks)</td>
                      <td className="p-2 font-bold text-right">{selectedItr.kdbDisplay ?? `${selectedItr.kdbMax}%`}</td>
                    </tr>
                    <tr className="border-b border-slate-200">
                      <td className="p-2 bg-slate-50">Koefisien Lantai Bangunan (KLB Maks)</td>
                      <td className="p-2 font-bold text-right">{selectedItr.klbDisplay ?? selectedItr.klbMax}</td>
                    </tr>
                    <tr>
                      <td className="p-2 bg-slate-50">Koefisien Dasar Hijau (KDH Min)</td>
                      <td className="p-2 font-bold text-right">{selectedItr.kdhDisplay ?? `${selectedItr.kdhMin}%`}</td>
                    </tr>
                  </tbody>
                </table>
                {selectedItr.intensitasNote && (
                  <p className="text-[10px] text-slate-500 mt-1.5 leading-snug">
                    {selectedItr.intensitasNote}
                  </p>
                )}
              </div>
            </div>

            <div className="mt-5 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                onClick={() => setIsPrintModalOpen(false)}
                className="w-full sm:w-auto px-3.5 py-2 min-h-[42px] sm:min-h-0 rounded-xl text-slate-600 hover:bg-slate-100 text-xs font-semibold cursor-pointer flex items-center justify-center"
              >
                Tutup
              </button>
              <button
                onClick={() => window.print()}
                className="w-full sm:w-auto px-4 py-2 min-h-[42px] sm:min-h-0 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Cetak Lembar ITR</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          5. ITBX RDTR IFRAME MODAL (PER SUB-LAYER RDTR)
         ========================================================================= */}
      {isItbxModalOpen && selectedItr && (() => {
        const itbxConfig = getRdtrItbxConfig(selectedItr.sourceLayer);
        if (!itbxConfig) return null;
        return (
          <div className="fixed inset-0 z-50 w-full h-[100dvh] bg-white text-slate-900 flex flex-col overflow-hidden font-sans">
            <div className="px-3 sm:px-6 py-2.5 sm:py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 sm:gap-4 shrink-0">
              <div className="min-w-0">
                <h3 className="font-bold text-xs sm:text-base text-slate-900 truncate">
                  {itbxConfig.title}
                </h3>
                <p className="text-[10.5px] sm:text-[11px] text-slate-500 truncate">
                  Zona [{selectedItr.aturan?.kodeZona || selectedItr.zoneCode}] {selectedItr.aturan?.namaKawasan || selectedItr.zoneName} · {itbxConfig.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  soundEffects.playClick();
                  setIsItbxModalOpen(false);
                }}
                aria-label="Tutup ketentuan ITBX"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-lg bg-slate-200/80 hover:bg-slate-300 text-slate-800 text-xs font-semibold cursor-pointer shrink-0 transition-colors"
              >
                <X className="w-4 h-4" />
                <span>Tutup</span>
              </button>
            </div>

            <div className="flex-1 w-full bg-white flex flex-col overflow-hidden">
              <iframe
                src={itbxConfig.src}
                title={itbxConfig.title}
                allowFullScreen
                className="w-full h-full border-0 bg-white"
              />
            </div>
          </div>
        );
      })()}
    </div>
  );
};
