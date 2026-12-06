import React, { useState, useEffect } from 'react';
import { soundEffects } from '../utils/audio';
import { Compass } from 'lucide-react';

interface MkHeaderProps {
  onOpenKkprCalc: () => void;
  onOpenGisMap: () => void;
  onOpenCekItr?: () => void;
}

export const MkHeader: React.FC<MkHeaderProps> = ({ onOpenKkprCalc, onOpenCekItr }) => {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 40);
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 px-4 sm:px-8 py-4 ${
        scrolled
          ? 'bg-[#FAF7FB]/95 backdrop-blur-md border-b border-[#581C67]/12 shadow-xs'
          : 'bg-transparent'
      }`}
    >
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-8">
        <a
          href="#mkh"
          onClick={() => soundEffects.playClick()}
          className="font-onest font-black text-lg sm:text-xl tracking-tight text-[#2E0B38] whitespace-nowrap shrink-0"
        >
          SinTaru Kab. Purworejo
        </a>

        <div className="flex items-center gap-3 shrink-0">
          {onOpenCekItr && (
            <button
              type="button"
              onClick={() => {
                soundEffects.playClick();
                onOpenCekItr();
              }}
              className="inline-flex items-center gap-2 bg-[#15803D] hover:bg-[#166534] text-white font-onest font-bold text-sm px-5 py-2.5 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Compass className="w-4 h-4" />
              <span>Cek ITR</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              soundEffects.playClick();
              onOpenKkprCalc();
            }}
            className="px-4 py-2.5 rounded-xl border border-[#581C67]/25 hover:border-[#581C67] bg-white text-[#2E0B38] text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Simulasi Intensitas Bangunan
          </button>
        </div>
      </div>
    </header>
  );
};
