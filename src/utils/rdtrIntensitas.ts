export interface RdtrIntensitasRow {
  subZona: string;
  kdb: string;
  klb: string;
  kdh: string;
}

export interface ResolvedIntensitas {
  kdbMax: number;
  klbMax: number;
  kdhMin: number;
  kdbDisplay: string;
  klbDisplay: string;
  kdhDisplay: string;
  note?: string;
}

export const INTENSITAS_PWJ_KTA_FALLBACK: RdtrIntensitasRow[] = [
  { subZona: 'Perumahan Kepadatan Tinggi', kdb: '80%', klb: '1.6', kdh: '20%' },
  { subZona: 'Perumahan Kepadatan Sedang', kdb: '70%', klb: '1.4', kdh: '20%' },
  { subZona: 'Perumahan Kepadatan Rendah', kdb: '70%', klb: '1.4', kdh: '30%' },
  { subZona: 'Campuran Intensitas Tinggi', kdb: '70%', klb: '2.1', kdh: '10%' },
  { subZona: 'Campuran Intensitas Menengah/Sedang', kdb: '70%', klb: '2.1', kdh: '10%' },
  { subZona: 'Perdagangan dan jasa skala kota', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'Perdagangan dan jasa skala WP', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'Perdagangan dan jasa skala SWP', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'SPU Skala Kota', kdb: '70%', klb: '4.2', kdh: '10%' },
  { subZona: 'SPU Skala Kecamatan', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'SPU Skala Kelurahan', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'Perkantoran', kdb: '70%', klb: '4.2', kdh: '10%' },
  { subZona: 'Pergudangan', kdb: '60%', klb: '2.4', kdh: '10%' },
  { subZona: 'Kawasan Peruntukan Industri', kdb: '60%', klb: '3.6', kdh: '10%' },
  { subZona: 'Tanaman Pangan di luar LP2B', kdb: '40%', klb: '0.4', kdh: '30%' },
  { subZona: 'Tanaman Pangan LP2B', kdb: 'TD', klb: 'TD', kdh: 'TD' },
  { subZona: 'Hortikultura', kdb: '45%', klb: '0.45', kdh: '30%' },
  { subZona: 'Transportasi', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'Pertahanan dan Keamanan', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'Rimba Kota', kdb: '10%', klb: '0.2', kdh: '90%' },
  { subZona: 'Taman Kota', kdb: '20%', klb: '0.4', kdh: '80%' },
  { subZona: 'Taman Kecamatan', kdb: '20%', klb: '0.4', kdh: '80%' },
  { subZona: 'Taman Kelurahan', kdb: '20%', klb: '0.2', kdh: '80%' },
  { subZona: 'Pemakaman', kdb: '20%', klb: '0.2', kdh: '80%' },
];

export const INTENSITAS_BORDER_YIA_FALLBACK: RdtrIntensitasRow[] = [
  { subZona: 'Perumahan Kepadatan Sedang', kdb: '70%', klb: '1.4', kdh: '20%' },
  { subZona: 'Perumahan Kepadatan Rendah', kdb: '70%', klb: '1.4', kdh: '20%' },
  { subZona: 'Perdagangan dan jasa skala WP', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'Perdagangan dan jasa skala SWP', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'Kawasan Peruntukan Industri', kdb: '70%', klb: '2.1', kdh: '20%' },
  { subZona: 'SPU Skala Kecamatan', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'SPU Skala Kelurahan', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'Suaka Pesisir', kdb: '45%', klb: '0.45', kdh: '30%' },
  { subZona: 'Hortikultura', kdb: '50%', klb: '1', kdh: '30%' },
  { subZona: 'Tanaman Pangan', kdb: 'TD', klb: 'TD', kdh: 'TD' },
  { subZona: 'Perkantoran', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'Pergudangan', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'Pariwisata Pantai', kdb: '30%', klb: '1', kdh: '50%' },
  { subZona: 'Pariwisata Darat', kdb: '70%', klb: '2.1', kdh: '20%' },
  { subZona: 'Transportasi', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'Pertahanan dan Keamanan', kdb: '70%', klb: '2.8', kdh: '10%' },
  { subZona: 'Taman Kelurahan', kdb: '20%', klb: '0.2', kdh: '80%' },
  { subZona: 'Taman RW', kdb: '20%', klb: '0.2', kdh: '80%' },
  { subZona: 'Taman RT', kdb: '20%', klb: '0.2', kdh: '80%' },
  { subZona: 'Pemakaman', kdb: '20%', klb: '0.2', kdh: '80%' },
];

export const parseRdtrIntensitasCsv = (csvText: string): RdtrIntensitasRow[] => {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const headerIdx = lines.findIndex((l) => l.toLowerCase().startsWith('sub zona;'));
  if (headerIdx === -1) return [];

  const rows: RdtrIntensitasRow[] = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const cols = lines[i].split(';').map((c) => c.trim());
    if (cols.length < 4 || !cols[0]) continue;
    rows.push({
      subZona: cols[0],
      kdb: cols[1] || '-',
      klb: cols[2] || '-',
      kdh: cols[3] || '-',
    });
  }
  return rows;
};

const normalizeSubZona = (s: string): string =>
  s
    .toLowerCase()
    .replace(/^zona\s+/i, '')
    .replace(/^kawasan\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();

const parseNumericValue = (raw: string, fallback: number): number => {
  const cleaned = raw.replace('%', '').replace(',', '.').trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : fallback;
};

export const resolveRdtrIntensitas = (
  sourceLayerLabel: string | undefined,
  namobj: string | undefined,
  zoneName: string | undefined,
  fallbackKdb: number,
  fallbackKlb: number,
  fallbackKdh: number,
  pwjRows: RdtrIntensitasRow[] = INTENSITAS_PWJ_KTA_FALLBACK,
  borderRows: RdtrIntensitasRow[] = INTENSITAS_BORDER_YIA_FALLBACK
): ResolvedIntensitas => {
  const lowerSource = (sourceLayerLabel || '').toLowerCase();
  const isRdtr = lowerSource.includes('rdtr');

  if (!isRdtr) {
    return {
      kdbMax: fallbackKdb,
      klbMax: fallbackKlb,
      kdhMin: fallbackKdh,
      kdbDisplay: `${fallbackKdb}%`,
      klbDisplay: `${fallbackKlb}`,
      kdhDisplay: `${fallbackKdh}%`,
    };
  }

  const isBorder =
    lowerSource.includes('yia') ||
    lowerSource.includes('perbatasan') ||
    lowerSource.includes('border');

  const rows = isBorder
    ? borderRows.length > 0
      ? borderRows
      : INTENSITAS_BORDER_YIA_FALLBACK
    : pwjRows.length > 0
    ? pwjRows
    : INTENSITAS_PWJ_KTA_FALLBACK;

  const rawName = (namobj || zoneName || '').trim();
  const lowerName = rawName.toLowerCase();
  const normName = normalizeSubZona(rawName);

  // Special case 1: RDTR PWJ-KTA Tanaman Pangan (memiliki 2 baris: LP2B & di luar LP2B)
  if (!isBorder && lowerName.includes('tanaman pangan')) {
    const lp2b = rows.find((r) => r.subZona.toLowerCase().includes('lp2b') && !r.subZona.toLowerCase().includes('luar'));
    const nonLp2b = rows.find((r) => r.subZona.toLowerCase().includes('luar lp2b'));
    if (lp2b && nonLp2b) {
      return {
        kdbMax: parseNumericValue(nonLp2b.kdb, 40),
        klbMax: parseNumericValue(nonLp2b.klb, 0.4),
        kdhMin: parseNumericValue(nonLp2b.kdh, 30),
        kdbDisplay: `${lp2b.kdb} / ${nonLp2b.kdb}`,
        klbDisplay: `${lp2b.klb} / ${nonLp2b.klb}`,
        kdhDisplay: `${lp2b.kdh} / ${nonLp2b.kdh}`,
        note: `LP2B: KDB ${lp2b.kdb}, KLB ${lp2b.klb}, KDH ${lp2b.kdh} · Di luar LP2B: KDB ${nonLp2b.kdb}, KLB ${nonLp2b.klb}, KDH ${nonLp2b.kdh} (TD = Tidak Diizinkan)`,
      };
    }
  }

  // Special case 2: RDTR Border Pariwisata (memiliki 2 baris: Pantai & Darat)
  if (isBorder && lowerName.includes('pariwisata')) {
    const pantai = rows.find((r) => r.subZona.toLowerCase().includes('pantai'));
    const darat = rows.find((r) => r.subZona.toLowerCase().includes('darat'));
    if (pantai && darat) {
      return {
        kdbMax: parseNumericValue(darat.kdb, 70),
        klbMax: parseNumericValue(darat.klb, 2.1),
        kdhMin: parseNumericValue(darat.kdh, 20),
        kdbDisplay: `${pantai.kdb} / ${darat.kdb}`,
        klbDisplay: `${pantai.klb} / ${darat.klb}`,
        kdhDisplay: `${pantai.kdh} / ${darat.kdh}`,
        note: `Pariwisata Pantai: KDB ${pantai.kdb}, KLB ${pantai.klb}, KDH ${pantai.kdh} · Pariwisata Darat: KDB ${darat.kdb}, KLB ${darat.klb}, KDH ${darat.kdh}`,
      };
    }
  }

  // Exact or normalized match
  const matched =
    rows.find((r) => r.subZona.toLowerCase() === lowerName) ||
    rows.find((r) => normalizeSubZona(r.subZona) === normName);

  if (!matched) {
    return {
      kdbMax: fallbackKdb,
      klbMax: fallbackKlb,
      kdhMin: fallbackKdh,
      kdbDisplay: `${fallbackKdb}%`,
      klbDisplay: `${fallbackKlb}`,
      kdhDisplay: `${fallbackKdh}%`,
    };
  }

  const isTd =
    matched.kdb.toUpperCase() === 'TD' ||
    matched.klb.toUpperCase() === 'TD' ||
    matched.kdh.toUpperCase() === 'TD';

  return {
    kdbMax: parseNumericValue(matched.kdb, isTd ? 0 : fallbackKdb),
    klbMax: parseNumericValue(matched.klb, isTd ? 0 : fallbackKlb),
    kdhMin: parseNumericValue(matched.kdh, isTd ? 100 : fallbackKdh),
    kdbDisplay: matched.kdb,
    klbDisplay: matched.klb,
    kdhDisplay: matched.kdh,
    note: isTd ? 'TD = Tidak Diizinkan / Tidak Ditentukan' : undefined,
  };
};
