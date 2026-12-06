import React from 'react';
import { soundEffects } from '../utils/audio';
import { Compass, Calculator, ArrowRight } from 'lucide-react';

interface MkCtaProps {
  onOpenKkprCalc: () => void;
  onOpenCekItr: () => void;
}

export const MkCta: React.FC<MkCtaProps> = ({ onOpenKkprCalc, onOpenCekItr }) => {
  return (
    <section className="py-16 sm:py-24 px-4 sm:px-8 bg-[#FAF7FB]">
      <div className="max-w-7xl mx-auto">
        <div className="bg-[#2E0B38] text-white rounded-3xl p-8 sm:p-14 lg:p-16 relative overflow-hidden theme-dark border border-[#581C67]/40">
          <div className="max-w-2xl relative z-10">
            <p className="text-xs font-medium text-[#4ADE80] mb-4">
              Layanan Informasi Tata Ruang
            </p>

            <h2 className="font-onest font-bold text-3xl sm:text-5xl text-white leading-tight tracking-tight mb-5 [text-wrap:balance]">
              Cek kesesuaian zonasi lahan di{' '}
              <span className="font-spectral italic font-normal text-[#4ADE80]">Kabupaten Purworejo</span>
            </h2>

            <p className="font-onest text-base text-[#D8C7DE] leading-relaxed mb-8">
              Periksa peruntukan pola ruang RTRW dan RDTR langsung pada peta interaktif menggunakan klik lokasi atau input koordinat geografis.
            </p>

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={() => {
                  soundEffects.playClick();
                  onOpenCekItr();
                }}
                className="inline-flex items-center gap-3 bg-[#15803D] hover:bg-[#166534] text-white font-onest font-bold text-base sm:text-lg px-8 py-4 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Compass className="w-5 h-5" />
                <span>Cek ITR Sekarang</span>
                <ArrowRight className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  soundEffects.playClick();
                  onOpenKkprCalc();
                }}
                className="inline-flex items-center gap-2 bg-white/10 hover:bg-white/15 border border-white/20 text-white font-semibold text-sm sm:text-base px-6 py-4 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Calculator className="w-4 h-4 text-[#4ADE80]" />
                <span>Simulasi Intensitas Bangunan</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
