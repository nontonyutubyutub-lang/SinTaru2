import React from 'react';
import { soundEffects } from '../utils/audio';
import { Compass, ArrowRight, Calculator } from 'lucide-react';
import heroManggisImg from '../assets/images/hero_purworejo_manggis_1796484547176.jpg';

interface MkHeroExactProps {
  onOpenKkprCalc: () => void;
  onOpenCekItr: () => void;
}

export const MkHeroExact: React.FC<MkHeroExactProps> = ({
  onOpenKkprCalc,
  onOpenCekItr,
}) => {
  return (
    <section
      id="mkh"
      className="relative bg-[#FAF7FB] text-[#2E0B38] flex flex-col justify-between px-6 sm:px-12 pt-6 pb-12 overflow-hidden border-b border-[#581C67]/12"
    >
      {/* Top Bar Contract: Brand wordmark — Clean text links — Single action */}
      <header className="relative z-20 max-w-7xl w-full mx-auto flex items-center justify-between gap-8 py-3 border-b border-[#581C67]/10">
        <a
          href="#mkh"
          onClick={() => soundEffects.playClick()}
          className="font-onest font-black text-xl sm:text-2xl tracking-tight text-[#2E0B38] whitespace-nowrap shrink-0"
        >
          <span className="text-[#15803D] mr-1">/</span>SinTaru
          <span className="font-normal text-[#5E4766]">.purworejo</span>
        </a>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5E4766]">
          <a
            href="#pola-ruang"
            onClick={() => soundEffects.playClick()}
            className="hover:text-[#2E0B38] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Pola Ruang
          </a>
          <a
            href="#layanan"
            onClick={() => soundEffects.playClick()}
            className="hover:text-[#2E0B38] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Layanan
          </a>
          <a
            href="#regulasi"
            onClick={() => soundEffects.playClick()}
            className="hover:text-[#2E0B38] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Dasar Regulasi
          </a>
          <a
            href="#contact"
            onClick={() => soundEffects.playClick()}
            className="hover:text-[#2E0B38] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Kontak
          </a>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => {
              soundEffects.playClick();
              onOpenKkprCalc();
            }}
            className="px-4 py-2 rounded-lg border border-[#581C67]/25 hover:border-[#581C67] bg-white hover:bg-[#F3ECF6] text-[#2E0B38] font-semibold text-xs sm:text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Simulasi Intensitas Bangunan
          </button>
        </div>
      </header>

      {/* Main Split Hero */}
      <div className="relative z-10 max-w-7xl w-full mx-auto pt-10 sm:pt-14 pb-8 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
        {/* Left: Authoritative Headline + Dominant Cek ITR CTA */}
        <div className="lg:col-span-7 flex flex-col justify-center">
          <p className="text-xs sm:text-sm font-medium text-[#581C67] mb-4 tracking-wide">
            Pemerintah Kabupaten Purworejo · Sistem Informasi Tata Ruang Terpadu
          </p>

          <h1 className="font-onest font-black tracking-[-0.03em] text-[#2E0B38] text-[clamp(2.25rem,4.4vw,3.85rem)] leading-[1.08] max-w-2xl [text-wrap:balance]">
            <span className="text-[#15803D]">Informasi Tata Ruang</span>{' '}
            <span className="font-spectral italic font-normal text-[#581C67]">
              Kabupaten Purworejo
            </span>
          </h1>

          <p className="mt-5 text-base sm:text-lg text-[#5E4766] leading-relaxed max-w-xl font-normal">
            Periksa peruntukan lahan, zona RTRW, dan Rencana Detail Tata Ruang (RDTR) secara langsung di peta interaktif untuk mendukung kepastian pemanfaatan ruang.
          </p>

          {/* Main Website Feature: Large Prominent Cek ITR Button */}
          <div className="mt-8 sm:mt-10 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => {
                soundEffects.playClick();
                onOpenCekItr();
              }}
              className="inline-flex items-center justify-center gap-3.5 bg-[#15803D] hover:bg-[#166534] text-white font-onest font-bold text-base sm:text-xl px-8 sm:px-10 py-4 sm:py-5 rounded-2xl shadow-lg shadow-[#15803D]/25 transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <Compass className="w-6 h-6 shrink-0" />
              <span>Cek ITR — Buka Peta Tata Ruang</span>
              <ArrowRight className="w-5 h-5 shrink-0" />
            </button>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-[#5E4766]">
            <span>Klik lokasi pada peta atau cari koordinat</span>
            <span aria-hidden="true">·</span>
            <span>RTRW Kabupaten</span>
            <span aria-hidden="true">·</span>
            <span>RDTR Purworejo–Kutoarjo &amp; Sekitar YIA</span>
          </div>
        </div>

        {/* Right: Purworejo Mangosteen Landscape & Civic Visual */}
        <div className="lg:col-span-5 flex flex-col">
          <div className="relative flex-1 min-h-[320px] lg:min-h-[440px] rounded-2xl overflow-hidden border border-[#581C67]/15 bg-[#2E0B38] shadow-sm">
            <img
              src={heroManggisImg}
              alt="Lanskap kebun manggis dan persawahan Kabupaten Purworejo dengan latar Perbukitan Menoreh"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover lg:h-full"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#24082C]/90 via-[#24082C]/25 to-transparent pointer-events-none" />

            <div className="absolute bottom-0 left-0 right-0 p-6 flex items-end justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <img
                  src="/assets/aistudio/Logo_Kabupaten_Purworejo_75094340.png"
                  alt="Lambang Kabupaten Purworejo"
                  className="w-11 h-11 object-contain shrink-0"
                />
                <div className="text-white">
                  <p className="font-onest font-bold text-sm leading-tight">
                    Kabupaten Purworejo
                  </p>
                  <p className="text-xs text-[#D8C7DE] mt-0.5">
                    Penataan Ruang &amp; Potensi Wilayah Berkelanjutan
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Full-Width 3-Column Spatial Scope Strip below Hero */}
      <div className="relative z-10 max-w-7xl w-full mx-auto pt-8 mt-4 border-t border-[#581C67]/12 grid grid-cols-1 sm:grid-cols-3 gap-6">
        <div className="flex items-start gap-3">
          <span className="font-mono text-sm font-bold text-[#15803D] tabular-nums">16</span>
          <div>
            <p className="font-onest font-bold text-sm text-[#2E0B38]">
              Kecamatan Terpetakan
            </p>
            <p className="text-xs text-[#5E4766] mt-0.5">
              Cakupan batas administrasi desa dan kelurahan seluruh Kabupaten Purworejo.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <span className="font-mono text-sm font-bold text-[#581C67] tabular-nums">03</span>
          <div>
            <p className="font-onest font-bold text-sm text-[#2E0B38]">
              Lapisan Peta Pola Ruang
            </p>
            <p className="text-xs text-[#5E4766] mt-0.5">
              RTRW Kabupaten, RDTR Perkotaan Purworejo–Kutoarjo, dan RDTR Sekitar YIA.
            </p>
          </div>
        </div>

        <div className="flex items-start justify-between sm:justify-start gap-3">
          <Calculator className="w-4 h-4 text-[#15803D] mt-0.5 shrink-0" />
          <div>
            <p className="font-onest font-bold text-sm text-[#2E0B38]">
              Uji Kaveling &amp; Cetak ITR
            </p>
            <p className="text-xs text-[#5E4766] mt-0.5">
              Perhitungan intensitas KDB, KLB, KDH, dan GSB sesuai zona lokasi.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
