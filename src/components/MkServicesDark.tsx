import React from 'react';
import { soundEffects } from '../utils/audio';
import { Layers, MapPin, Calculator, ArrowUpRight } from 'lucide-react';

interface MkServicesDarkProps {
  onOpenKkprCalc: () => void;
  onOpenCekItr: () => void;
}

export const MkServicesDark: React.FC<MkServicesDarkProps> = ({
  onOpenKkprCalc,
  onOpenCekItr,
}) => {
  const services = [
    {
      title: 'Peta Pola Ruang Kabupaten & RDTR',
      caseLabel: 'Cek ITR Interaktif',
      caseName: 'RTRW & RDTR Purworejo',
      desc: 'Penelusuran langsung zona lindung, lahan pertanian berkelanjutan KP2B, serta peruntukan rinci RDTR Perkotaan Purworejo–Kutoarjo dan RDTR Perbatasan Sekitar YIA.',
      icon: Layers,
      action: onOpenCekItr,
    },
    {
      title: 'Struktur Ruang & Jaringan Transportasi',
      caseLabel: 'Konektivitas Wilayah',
      caseName: 'PKL Purworejo–Kutoarjo & YIA',
      desc: 'Pemetaan jaringan jalan arteri, kolektor, lokal, rel kereta api, serta koridor infrastruktur strategis penunjang mobilitas Kabupaten Purworejo.',
      icon: MapPin,
      action: onOpenCekItr,
    },
    {
      title: 'Simulasi Intensitas Bangunan',
      caseLabel: 'Ketentuan Teknis',
      caseName: 'KDB, KLB, KDH & GSB',
      desc: 'Perhitungan mandiri ketentuan teknis intensitas bangunan dan kesesuaian kegiatan usaha sesuai zona rencana ruang di Kabupaten Purworejo.',
      icon: Calculator,
      action: onOpenKkprCalc,
    },
  ];

  return (
    <section
      id="layanan"
      className="bg-[#24082C] text-white py-20 sm:py-28 px-4 sm:px-8 relative overflow-hidden theme-dark"
    >
      <div className="max-w-7xl mx-auto">
        <div className="mb-12 sm:mb-16">
          <p className="text-xs font-medium text-[#4ADE80] mb-3">
            Layanan Informasi Spasial
          </p>
          <h2 className="font-onest font-bold text-3xl sm:text-5xl text-white leading-tight max-w-3xl [text-wrap:balance]">
            Pilar layanan tata ruang{' '}
            <span className="font-spectral italic font-normal text-[#4ADE80]">Kabupaten Purworejo</span>
          </h2>
        </div>

        <div className="border-t border-white/15 divide-y divide-white/15">
          {services.map((svc, idx) => {
            const Icon = svc.icon;
            return (
              <div
                key={svc.title}
                onClick={() => {
                  soundEffects.playClick();
                  svc.action();
                }}
                className="py-8 sm:py-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6 group cursor-pointer transition-colors hover:bg-white/[0.03] px-3 rounded-xl"
              >
                <div className="max-w-xl">
                  <span className="font-mono text-xs text-[#4ADE80] block mb-2 font-semibold tabular-nums">
                    {String(idx + 1).padStart(2, '0')}.
                  </span>
                  <h3 className="font-onest font-bold text-2xl sm:text-3xl text-white group-hover:text-[#4ADE80] transition-colors mb-2">
                    {svc.title}
                  </h3>
                  <p className="text-sm text-[#D8C7DE] leading-relaxed">
                    {svc.desc}
                  </p>
                </div>

                <div className="flex items-center gap-6 sm:gap-8 shrink-0">
                  <div className="text-left sm:text-right hidden sm:block">
                    <span className="text-xs text-[#D8C7DE]/70 block">
                      {svc.caseLabel}
                    </span>
                    <span className="font-onest font-semibold text-sm text-white">
                      {svc.caseName}
                    </span>
                  </div>

                  <div className="w-12 h-12 rounded-xl bg-white/5 border border-white/15 group-hover:border-[#4ADE80] flex items-center justify-center transition-colors">
                    <Icon className="w-5 h-5 text-[#4ADE80]" />
                  </div>

                  <div className="w-10 h-10 rounded-xl border border-white/15 group-hover:border-[#4ADE80] flex items-center justify-center text-white/60 group-hover:text-[#4ADE80] transition-colors">
                    <ArrowUpRight className="w-5 h-5" />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
