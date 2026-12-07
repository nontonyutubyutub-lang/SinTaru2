import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { SAMPLE_PARCELS, GIS_LAYERS } from '../data/zoningData';
import { ParcelInfo, GisLayer } from '../types/spatial';
import { soundEffects } from '../utils/audio';
import { classifyPolaRuangFeature, getAturanZonasi } from '../utils/spatialRules';
import {
  Layers,
  MapPin,
  Eye,
  EyeOff,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Compass,
  ArrowRight
} from 'lucide-react';

interface InteractiveGisSimulatorProps {
  selectedParcel: ParcelInfo | null;
  onSelectParcel: (parcel: ParcelInfo) => void;
  onOpenKkprForParcel: (parcel: ParcelInfo) => void;
}

export const InteractiveGisSimulator: React.FC<InteractiveGisSimulatorProps> = ({
  selectedParcel,
  onSelectParcel,
  onOpenKkprForParcel,
}) => {
  const [layers, setLayers] = useState<GisLayer[]>(GIS_LAYERS);
  const [activeParcel, setActiveParcel] = useState<ParcelInfo>(selectedParcel || SAMPLE_PARCELS[0]);
  const [showDarkBasemap, setShowDarkBasemap] = useState(true);
  const [customCoord, setCustomCoord] = useState<{ lat: number; lng: number } | null>(null);
  const [isPolaLoaded, setIsPolaLoaded] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const basemapLayerRef = useRef<L.TileLayer | null>(null);
  const polaLayerRef = useRef<L.GeoJSON | null>(null);
  const maskLayerRef = useRef<L.GeoJSON | null>(null);
  const parcelMarkersRef = useRef<L.LayerGroup | null>(null);
  const clickMarkerRef = useRef<L.CircleMarker | null>(null);

  const isLayerActive = (id: string) => Boolean(layers.find((l) => l.id === id)?.active);
  const showPola = isLayerActive('layer-pola-ruang');
  const showKp2b = isLayerActive('layer-kp2b');
  const showKetentuanKhusus = isLayerActive('layer-ketentuan-khusus');
  const showMask = isLayerActive('layer-mask-purworejo');

  const getSimulatorStyle = (feature: any): L.PathOptions => {
    const c = classifyPolaRuangFeature(feature);
    const isKp2b = c.code === 'P-1';
    const isSpecial =
      c.code === 'SPS' ||
      c.code === 'EM' ||
      c.code === 'BA' ||
      c.code === 'MN' ||
      c.subCode === 'HPT';

    if (!showPola && !showKp2b && !showKetentuanKhusus) {
      return { stroke: false, fillOpacity: 0, opacity: 0 };
    }

    if (!showPola && showKp2b && !isKp2b && !(showKetentuanKhusus && isSpecial)) {
      return { stroke: false, fillOpacity: 0, opacity: 0 };
    }

    if (!showPola && !showKp2b && showKetentuanKhusus && !isSpecial) {
      return { stroke: false, fillOpacity: 0, opacity: 0 };
    }

    if (showKetentuanKhusus && isSpecial) {
      return {
        stroke: true,
        color: '#38bdf8',
        weight: 1.8,
        dashArray: '4, 2',
        fillColor: c.color,
        fillOpacity: 0.78,
        opacity: 0.95,
      };
    }

    if (showKp2b && isKp2b) {
      return {
        stroke: true,
        color: '#c8f546',
        weight: 1.2,
        fillColor: c.color,
        fillOpacity: 0.75,
        opacity: 0.85,
      };
    }

    return {
      stroke: true,
      color: c.borderColor && c.borderColor !== 'transparent' ? c.borderColor : 'rgba(255,255,255,0.18)',
      weight: 0.6,
      fillColor: c.color,
      fillOpacity: 0.72,
      opacity: 0.6,
    };
  };

  const isMapAlive = (map: L.Map | null | undefined): map is L.Map => {
    if (!map || mapRef.current !== map) return false;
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
      console.warn('fitBounds dilewati:', err);
    }
  };

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    let isActive = true;
    const abortController = new AbortController();

    const purworejoBounds: L.LatLngBoundsExpression = [[-7.91, 109.78], [-7.50, 110.16]];
    const map = L.map(mapContainerRef.current, {
      center: [-7.7075, 110.0153],
      zoom: 11,
      zoomControl: false,
      attributionControl: false,
    });
    mapRef.current = map;

    const darkTiles = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 19,
    }).addTo(map);
    basemapLayerRef.current = darkTiles;

    const markersGroup = L.layerGroup().addTo(map);
    parcelMarkersRef.current = markersGroup;

    // Load mask boundary
    fetch('/bone_bolango_mask.geojson', { signal: abortController.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((maskData) => {
        if (!isActive || !maskData || !Array.isArray(maskData.features) || !isMapAlive(map)) return;
        const mask = L.geoJSON(maskData, {
          style: {
            color: '#38ef7d',
            weight: 1.5,
            opacity: 0.7,
            fillColor: '#05070c',
            fillOpacity: 0.25,
          },
          interactive: false,
        }).addTo(map);
        maskLayerRef.current = mask;
      })
      .catch(() => {});

    // Load real /pola_ruang.json
    fetch('/pola_ruang.json', { signal: abortController.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!isActive || !data || !Array.isArray(data.features) || !isMapAlive(map)) return;
        const layer = L.geoJSON(data, {
          style: (feature) => getSimulatorStyle(feature),
          onEachFeature: (feature, l) => {
            const p = feature?.properties || {};

            l.on('click', (e: L.LeafletMouseEvent) => {
              if (!isMapAlive(map)) return;
              L.DomEvent.stopPropagation(e);
              soundEffects.playHover();
              const aturan = getAturanZonasi(feature);
              const lat = Number(e.latlng.lat.toFixed(5));
              const lng = Number(e.latlng.lng.toFixed(5));
              setCustomCoord({ lat, lng });

              if (clickMarkerRef.current) {
                clickMarkerRef.current.setLatLng(e.latlng);
              } else if (isMapAlive(mapRef.current)) {
                clickMarkerRef.current = L.circleMarker(e.latlng, {
                  radius: 7,
                  color: '#38ef7d',
                  weight: 2,
                  fillColor: '#000000',
                  fillOpacity: 0.85,
                }).addTo(mapRef.current);
              }

              const inspectedParcel: ParcelInfo = {
                id: `pola-${p.kode_zona || aturan.kodeZona}-${lat}-${lng}`,
                parcelNo: `${p.kode_zona || aturan.kodeZona} • ${(p.WADMKC || 'Purworejo').toUpperCase()}`,
                nib: p.LUASHA ? `Luas Poligon: ${Number(p.LUASHA).toFixed(2)} Ha` : 'GeoJSON Pola Ruang RTRW',
                address: `${p.NAMOBJ || aturan.namaKawasan}, ${p.WADMKC || 'Kabupaten Purworejo'}`,
                subdistrict: p.WADMKC || 'Purworejo',
                district: p.WADMKC || 'Purworejo',
                coordinates: [lat, lng],
                areaM2: p.LUASHA ? Math.round(Number(p.LUASHA) * 10000) : 1000,
                currentZoneCode: aturan.kodeZona,
                zoneName: aturan.namaKawasan,
                statusKesesuaian:
                  aturan.category === 'Kawasan Lindung'
                    ? 'Bersyarat'
                    : 'Sesuai',
                kdbMax: aturan.intensitasBangunan?.kdbMax ?? 40,
                klbMax: aturan.intensitasBangunan?.klbMax ?? 1.0,
                kdhMin: aturan.intensitasBangunan?.kdhMin ?? 60,
                gsbMin: aturan.intensitasBangunan?.gsbMin ?? 10,
                ownerType:
                  aturan.category === 'Kawasan Lindung' || aturan.kodeZona === 'HK'
                    ? 'Pemerintah'
                    : aturan.kodeZona === 'KPI'
                    ? 'Badan Usaha'
                    : 'Perorangan',
              };
              setActiveParcel(inspectedParcel);
              onSelectParcel(inspectedParcel);
            });
          },
        }).addTo(map);

        polaLayerRef.current = layer;
        if (layer.getLayers().length > 0 && layer.getBounds().isValid()) {
          safeFitBounds(map, layer.getBounds(), { padding: [18, 18], animate: false });
        } else {
          safeFitBounds(map, purworejoBounds, { padding: [18, 18], animate: false });
        }
        setIsPolaLoaded(true);
      })
      .catch((err) => {
        if (err?.name === 'AbortError' || !isActive || !isMapAlive(map)) return;
        safeFitBounds(map, purworejoBounds, { padding: [18, 18], animate: false });
      });

    const timer = setTimeout(() => {
      if (isActive && isMapAlive(map)) {
        map.invalidateSize();
      }
    }, 150);

    return () => {
      isActive = false;
      abortController.abort();
      clearTimeout(timer);
      try {
        map.stop();
        map.remove();
      } catch (err) {
        console.warn('Pembersihan simulator peta dilewati:', err);
      }
      if (mapRef.current === map) {
        mapRef.current = null;
      }
      polaLayerRef.current = null;
      maskLayerRef.current = null;
      basemapLayerRef.current = null;
      parcelMarkersRef.current = null;
      clickMarkerRef.current = null;
    };
  }, []);

  // Update Basemap visibility
  useEffect(() => {
    const map = mapRef.current;
    const tile = basemapLayerRef.current;
    if (!map || !tile) return;
    if (showDarkBasemap) {
      if (!map.hasLayer(tile)) tile.addTo(map);
    } else {
      if (map.hasLayer(tile)) map.removeLayer(tile);
    }
  }, [showDarkBasemap]);

  // Update Pola Ruang & Mask styles when layer toggles change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (maskLayerRef.current) {
      if (showMask) {
        if (!map.hasLayer(maskLayerRef.current)) maskLayerRef.current.addTo(map);
      } else if (map.hasLayer(maskLayerRef.current)) {
        map.removeLayer(maskLayerRef.current);
      }
    }

    if (polaLayerRef.current) {
      const styleFn = (feature: any) => getSimulatorStyle(feature);
      polaLayerRef.current.options.style = styleFn;
      polaLayerRef.current.setStyle(styleFn);
    }
  }, [layers, isPolaLoaded]);

  // Render Sample Parcel Markers on Leaflet map
  useEffect(() => {
    const group = parcelMarkersRef.current;
    if (!group) return;
    group.clearLayers();

    SAMPLE_PARCELS.forEach((p, idx) => {
      const isSelected = activeParcel.id === p.id;
      const icon = L.divIcon({
        className: 'sim-parcel-marker',
        html: `<div style="width:24px;height:24px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-family:monospace;font-size:10px;font-weight:800;cursor:pointer;border:2px solid #05070c;background:${
          isSelected ? '#38ef7d' : '#ffffff'
        };color:#05070c;box-shadow:${
          isSelected ? '0 0 16px #38ef7d' : '0 2px 6px rgba(0,0,0,0.6)'
        };transform:${isSelected ? 'scale(1.18)' : 'scale(1)'};">${idx + 1}</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

      const marker = L.marker(p.coordinates, { icon });
      marker.bindTooltip(
        `<div style="font-family:monospace;font-size:10px;">
          <strong>${p.currentZoneCode}</strong> — ${p.address}
        </div>`,
        { direction: 'top', offset: [0, -10] }
      );
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        handleParcelClick(p);
      });
      group.addLayer(marker);
    });
  }, [activeParcel]);

  const toggleLayer = (layerId: string) => {
    soundEffects.playClick();
    setLayers((prev) =>
      prev.map((l) => (l.id === layerId ? { ...l, active: !l.active } : l))
    );
  };

  const handleParcelClick = (p: ParcelInfo) => {
    soundEffects.playClick();
    setActiveParcel(p);
    setCustomCoord(null);
    onSelectParcel(p);
    if (isMapAlive(mapRef.current)) {
      mapRef.current.flyTo(p.coordinates, 13, { duration: 0.7 });
    }
  };

  const handleResetView = () => {
    setCustomCoord(null);
    if (!isMapAlive(mapRef.current)) return;
    if (polaLayerRef.current && polaLayerRef.current.getLayers().length > 0) {
      safeFitBounds(mapRef.current, polaLayerRef.current.getBounds(), { padding: [18, 18] });
    } else {
      mapRef.current.setView([-7.7075, 110.0153], 11);
    }
  };

  return (
    <section id="gis-map" className="py-6 sm:py-10 px-2 sm:px-4 max-w-7xl mx-auto relative z-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between mb-8 border-b border-white/10 pb-6">
        <div>
          <div className="flex items-center gap-2 mb-3">
            <span className="w-2 h-2 rounded-full bg-[#38ef7d]" />
            <span className="font-mono text-xs uppercase tracking-widest text-[#38ef7d] font-semibold">
              PETA POLA RUANG RTRW PURWOREJO
            </span>
          </div>
          <h2 className="font-syne text-2xl sm:text-4xl font-black uppercase tracking-tight text-white">
            PETA TEMATIK & RADAR KAVELING
          </h2>
        </div>
        <p className="mt-4 md:mt-0 text-white/60 text-sm max-w-md font-light leading-relaxed">
          Eksplorasi poligon Pola Ruang resmi (Perda No. 10/2021), identifikasi bidang kaveling, dan verifikasi ambang batas intensitas bangunan.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Interactive Map Canvas Viewport */}
        <div className="lg:col-span-8 bg-[#090b12] border border-white/15 rounded-3xl overflow-hidden relative shadow-2xl flex flex-col">
          {/* Map Controls Header */}
          <div className="p-4 bg-[#0d101a] border-b border-white/10 flex flex-wrap items-center justify-between gap-3 font-mono text-xs z-20">
            <div className="flex items-center gap-2">
              <Compass className="w-4 h-4 text-[#38ef7d] animate-spin" style={{ animationDuration: '20s' }} />
              <span className="text-white/80 font-bold">POLA RUANG RTRW PURWOREJO</span>
              <span className="text-white/40">|</span>
              <span className="text-[#38ef7d]">
                {customCoord
                  ? `TITIK: ${customCoord.lat}, ${customCoord.lng}`
                  : `ZONA: ${activeParcel.currentZoneCode}`}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => mapRef.current?.zoomIn()}
                className="w-7 h-7 rounded bg-white/5 hover:bg-white/15 border border-white/10 flex items-center justify-center text-white cursor-pointer"
                title="Zoom In"
                aria-label="Perbesar Peta Simulator"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => mapRef.current?.zoomOut()}
                className="w-7 h-7 rounded bg-white/5 hover:bg-white/15 border border-white/10 flex items-center justify-center text-white cursor-pointer"
                title="Zoom Out"
                aria-label="Perkecil Peta Simulator"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleResetView}
                className="w-7 h-7 rounded bg-white/5 hover:bg-white/15 border border-white/10 flex items-center justify-center text-white cursor-pointer"
                title="Reset View"
                aria-label="Reset Tampilan Simulator"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowDarkBasemap((v) => !v)}
                className={`px-2.5 py-1 rounded text-[10px] border transition-colors cursor-pointer ${
                  showDarkBasemap
                    ? 'bg-[#38ef7d]/20 border-[#38ef7d] text-[#38ef7d]'
                    : 'bg-white/5 border-white/10 text-white/50'
                }`}
              >
                Basemap {showDarkBasemap ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          {/* Real Leaflet GeoJSON Map Area */}
          <div className="relative h-[480px] sm:h-[540px] w-full overflow-hidden bg-[#05070c]">
            <div ref={mapContainerRef} className="w-full h-full absolute inset-0 z-10" />

            {/* Floating Live Legend */}
            <div className="absolute bottom-4 left-4 bg-black/85 backdrop-blur-md border border-white/10 rounded-xl p-3 font-mono text-[10px] space-y-1.5 z-20 pointer-events-none">
              <span className="text-white/50 uppercase block mb-1">Legenda Pola Ruang (Perda 10/2021):</span>
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#f59b1e]" />
                <span className="text-white/85">Permukiman Perkotaan / Desa (PK / PD)</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#c8f546]" />
                <span className="text-white/85">Tanaman Pangan KP2B (P-1)</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#690000]" />
                <span className="text-white/85">Kawasan Industri (KPI)</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#46b4be]" />
                <span className="text-white/85">Suaka Pesisir &amp; Mangrove (SPS / EM)</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Layer Management & Selected Parcel Specification */}
        <div className="lg:col-span-4 space-y-6">
          {/* Active Parcel Inspector Box */}
          <div className="bg-[#0b0e18] border border-white/15 rounded-3xl p-6 shadow-xl relative overflow-hidden">
            <div className="flex items-center justify-between pb-4 border-b border-white/10 mb-4">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#38ef7d]" />
                <span className="font-mono text-xs uppercase tracking-wider text-white font-bold">
                  Data Teknis Kaveling
                </span>
              </div>
              <span
                className={`font-mono text-[10px] px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                  activeParcel.statusKesesuaian === 'Sesuai'
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                    : activeParcel.statusKesesuaian === 'Bersyarat'
                    ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                    : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                }`}
              >
                {activeParcel.statusKesesuaian}
              </span>
            </div>

            <div className="space-y-3 mb-6 font-mono text-xs">
              <div>
                <span className="text-white/40 block text-[10px] uppercase">Referensi Bidang / Poligon</span>
                <span className="text-white font-semibold">{activeParcel.nib}</span>
              </div>
              <div>
                <span className="text-white/40 block text-[10px] uppercase">Alamat &amp; Lokasi</span>
                <span className="text-white">{activeParcel.address}</span>
              </div>
              <div>
                <span className="text-white/40 block text-[10px] uppercase">Zonasi RTRW Terpetakan</span>
                <span className="text-[#38ef7d] font-bold">{activeParcel.currentZoneCode} — {activeParcel.zoneName}</span>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2">
                <div className="bg-white/5 p-2 rounded-lg">
                  <span className="text-white/40 block text-[9px] uppercase">Luas Lahan</span>
                  <span className="text-white font-bold">{activeParcel.areaM2.toLocaleString('id-ID')} m²</span>
                </div>
                <div className="bg-white/5 p-2 rounded-lg">
                  <span className="text-white/40 block text-[9px] uppercase">Kategori</span>
                  <span className="text-white font-bold">{activeParcel.ownerType}</span>
                </div>
              </div>
            </div>

            {/* Intensity Metrics Bars */}
            <div className="space-y-2.5 pt-3 border-t border-white/10 font-mono text-[11px] mb-6">
              <div className="flex justify-between text-white/70">
                <span>KDB Maksimal:</span>
                <strong className="text-white">{activeParcel.kdbMax}%</strong>
              </div>
              <div className="flex justify-between text-white/70">
                <span>KLB Maksimal:</span>
                <strong className="text-white">{activeParcel.klbMax}</strong>
              </div>
              <div className="flex justify-between text-white/70">
                <span>KDH Minimal:</span>
                <strong className="text-white">{activeParcel.kdhMin}%</strong>
              </div>
              <div className="flex justify-between text-white/70">
                <span>GSB Minimal:</span>
                <strong className="text-white">{activeParcel.gsbMin} Meter</strong>
              </div>
            </div>

            {/* Quick Action Button to prefill calculator */}
            <button
              type="button"
              onClick={() => {
                soundEffects.playClick();
                onOpenKkprForParcel(activeParcel);
              }}
              className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-[#38ef7d] hover:bg-[#2ecc71] text-black font-bold text-xs uppercase tracking-wider transition-all shadow-[0_0_20px_rgba(56,239,125,0.3)] cursor-pointer"
              data-cursor="TEST"
            >
              <span>Uji Kelayakan Izin Kaveling Ini</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {/* GIS Layer Switcher Box */}
          <div className="bg-[#0b0e18] border border-white/15 rounded-3xl p-6 shadow-xl">
            <div className="flex items-center gap-2 pb-3 border-b border-white/10 mb-4">
              <Layers className="w-4 h-4 text-[#38ef7d]" />
              <h3 className="font-mono text-xs uppercase tracking-wider text-white font-bold">
                Lapisan Spasial Aktif
              </h3>
            </div>

            <div className="space-y-3">
              {layers.map((l) => (
                <button
                  type="button"
                  key={l.id}
                  onClick={() => toggleLayer(l.id)}
                  aria-pressed={l.active}
                  className={`w-full text-left p-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between ${
                    l.active
                      ? 'bg-white/10 border-[#38ef7d]/50 text-white'
                      : 'bg-white/5 border-white/10 text-white/40 hover:text-white/70'
                  }`}
                >
                  <div className="pr-3">
                    <p className="font-mono text-xs font-semibold leading-tight">{l.name}</p>
                    <p className="text-[10px] text-white/50 line-clamp-1 mt-0.5">{l.description}</p>
                  </div>
                  <span className="shrink-0 p-1">
                    {l.active ? (
                      <Eye className="w-4 h-4 text-[#38ef7d]" />
                    ) : (
                      <EyeOff className="w-4 h-4 text-white/30" />
                    )}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
