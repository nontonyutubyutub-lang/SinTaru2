import React, { useState } from 'react';
import { SPATIAL_ZONES } from '../data/zoningData';
import { SpatialZone } from '../types/spatial';
import { soundEffects } from '../utils/audio';
import { ArrowRight } from 'lucide-react';
import zonaKonservasiImg from '../assets/images/zona_konservasi_pesisir_1796484546240.jpg';
import zonaKp2bImg from '../assets/images/zona_kp2b_sawah_1796484546468.jpg';
import zonaPermukimanImg from '../assets/images/zona_permukiman_purworejo_1796484546601.jpg';
import zonaPariwisataImg from '../assets/images/zona_pariwisata_menoreh_1796484547550.jpg';
import zonaIndustriImg from '../assets/images/zona_industri_yia_1796484547097.jpg';

const ZONE_IMAGE_MAP: Record<string, string> = {
  'zona-konservasi-lindung': zonaKonservasiImg,
  'zona-kp2b-purworejo': zonaKp2bImg,
  'zona-permukiman-purworejo': zonaPermukimanImg,
  'zona-pariwisata-bob': zonaPariwisataImg,
  'zona-kpi-purworejo': zonaIndustriImg,
};

interface MkHorizontalScrollProps {
  onSelectZone: (zone: SpatialZone) => void;
  onOpenKkprForZone: (zoneCode: string) => void;
}

export const MkHorizontalScroll: React.FC<MkHorizontalScrollProps> = ({
  onSelectZone,
  onOpenKkprForZone,
}) => {
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});

  return (
    <section
      id="pola-ruang"
      className="relative bg-[#FAF7FB] py-14 sm:py-24 px-4 sm:px-8 border-b border-[#581C67]/10"
    >
      <div className="max-w-7xl mx-auto">
        {/* Clean Section Header */}
        <div className="mb-8 sm:mb-12">
          <p className="text-xs font-medium text-[#581C67] mb-2">
            Zona Pemanfaatan Ruang
          </p>
          <h2 className="font-onest font-bold text-2xl sm:text-4xl text-[#2E0B38] [text-wrap:balance]">
            Pola Ruang Kabupaten Purworejo
          </h2>
        </div>

        {/* All Zone Cards Displayed Together in One Page */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6 items-stretch">
          {/* Intro Card in Deep Mangosteen Purple */}
          <div className="bg-[#24082C] text-white rounded-2xl p-6 sm:p-8 flex flex-col justify-between border border-[#581C67]/40">
            <div>
              <p className="text-xs font-medium text-[#4ADE80] mb-2.5 sm:mb-3">
                Klasifikasi Zona Utama
              </p>
              <h3 className="font-onest font-bold text-2xl sm:text-3xl text-white leading-tight">
                Pola Ruang <span className="font-spectral italic font-normal text-[#4ADE80]">Wilayah</span>
              </h3>
              <p className="text-sm text-[#D8C7DE] leading-relaxed mt-3 sm:mt-4">
                Distribusi resmi peruntukan ruang daratan, kawasan lindung geologi &amp; pesisir, lahan pangan berkelanjutan KP2B, serta kawasan permukiman dan industri Kabupaten Purworejo.
              </p>
            </div>

            <div className="pt-5 sm:pt-6 mt-5 sm:mt-6 border-t border-white/15">
              <button
                type="button"
                onClick={() => {
                  soundEffects.playClick();
                  onSelectZone(SPATIAL_ZONES[0]);
                }}
                className="w-full py-3.5 px-5 min-h-[44px] rounded-xl bg-[#15803D] hover:bg-[#166534] text-white font-semibold text-sm flex items-center justify-between transition-colors cursor-pointer"
              >
                <span>Lihat Rincian Zona</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </div>
          </div>

          {/* Spatial Zone Cards */}
          {SPATIAL_ZONES.map((zone, idx) => {
            const imgSrc = ZONE_IMAGE_MAP[zone.id] || zone.imageUrl;
            return (
              <article
                key={zone.id}
                className="bg-white border border-[#581C67]/14 hover:border-[#15803D] rounded-2xl overflow-hidden transition-colors duration-200 flex flex-col justify-between group"
              >
                <button
                  type="button"
                  onClick={() => {
                    soundEffects.playClick();
                    onSelectZone(zone);
                  }}
                  aria-label={`Lihat detail zona ${zone.name}`}
                  className="relative h-44 sm:h-52 overflow-hidden bg-[#2E0B38] w-full text-left cursor-pointer block"
                >
                  {!imgErrors[zone.id] ? (
                    <img
                      src={imgSrc}
                      alt={zone.name}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setImgErrors((prev) => ({ ...prev, [zone.id]: true }))
                      }
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-[#2E0B38]">
                      <span className="font-mono text-2xl font-bold text-[#4ADE80] tracking-wider">
                        {zone.code}
                      </span>
                      <span className="font-onest font-semibold text-sm text-white mt-1">
                        {zone.name}
                      </span>
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#24082C]/85 via-[#24082C]/20 to-transparent pointer-events-none" />

                  <div className="absolute bottom-3 left-3.5 right-3.5 sm:left-4 sm:right-4 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-white font-mono text-[11px] sm:text-xs tabular-nums">
                    <span>KDB {zone.kdbMax}%</span>
                    <span aria-hidden="true">·</span>
                    <span>KLB {zone.klbMax}</span>
                    <span aria-hidden="true">·</span>
                    <span>KDH {zone.kdhMin}%</span>
                    <span aria-hidden="true">·</span>
                    <span>GSB {zone.gsbMin}m</span>
                  </div>
                </button>

                {/* Card Body */}
                <div className="p-5 sm:p-6 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#5E4766] mb-2">
                      <span className="font-mono font-bold text-[#581C67]">
                        {String(idx + 1).padStart(2, '0')}. {zone.code}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{zone.categoryLabel}</span>
                    </div>
                    <h3 className="font-onest font-bold text-base sm:text-lg text-[#2E0B38] group-hover:text-[#15803D] transition-colors mb-2 leading-snug">
                      {zone.name}
                    </h3>
                    <p className="text-xs text-[#5E4766] line-clamp-2 leading-relaxed">
                      {zone.description}
                    </p>
                  </div>

                  <div className="pt-4 mt-4 border-t border-[#581C67]/10 flex flex-wrap sm:flex-nowrap items-center justify-between text-xs font-semibold gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        soundEffects.playClick();
                        onSelectZone(zone);
                      }}
                      className="inline-flex items-center gap-1.5 text-[#2E0B38] hover:text-[#15803D] cursor-pointer text-left transition-colors py-2 min-h-[40px] whitespace-nowrap"
                    >
                      <span>Detail Zonasi</span>
                      <ArrowRight className="w-3.5 h-3.5 text-[#15803D]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        soundEffects.playClick();
                        onOpenKkprForZone(zone.code);
                      }}
                      className="px-3.5 py-2 min-h-[40px] rounded-lg bg-[#2E0B38] hover:bg-[#15803D] text-white font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
                    >
                      Simulasi Intensitas
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
};
