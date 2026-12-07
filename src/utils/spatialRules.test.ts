import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractAdminFeatureProps,
  findMatchingKecamatanPreset,
  getAturanZonasi,
  getKecamatanColor,
  classifyPolaRuangFeature,
  calculateKkprFeasibility,
  calculateIntensitasBangunan,
  toDMS
} from './spatialRules';
import {
  getIntensityOptionsForPlan,
  inferSpatialPlanFromSourceLayer,
  findMatchingIntensityOption
} from './rdtrIntensitas';
import { KECAMATAN_BONE_BOLANGO } from '../data/boneBolangoKecamatan';
import { SPATIAL_ZONES } from '../data/zoningData';

test('extractAdminFeatureProps parses Purworejo GeoJSON Shape_Area and WADMKC accurately', () => {
  const preset = findMatchingKecamatanPreset('Pituruh');
  const parsed = extractAdminFeatureProps(
    {
      OBJECTID_1: 1,
      OBJECTID: 32,
      NAMOBJ: 'Blekatuk',
      WADMKC: 'Pituruh',
      WADMKK: 'Kabupaten Purworejo',
      Shape_Area: 89006725.5705
    },
    preset
  );

  assert.equal(parsed.admName, 'Pituruh');
  assert.equal(parsed.areaKm2, 89.01);
  assert.equal(parsed.areaLabel, '89.01 km²');
  assert.equal(parsed.pcode, '32');
});

test('findMatchingKecamatanPreset matches all 16 Purworejo kecamatans cleanly', () => {
  assert.equal(KECAMATAN_BONE_BOLANGO.length, 16);
  const names = [
    'Purworejo',
    'Kutoarjo',
    'Banyuurip',
    'Bayan',
    'Grabag',
    'Ngombol',
    'Purwodadi',
    'Bagelen',
    'Kaligesing',
    'Butuh',
    'Pituruh',
    'Kemiri',
    'Bruno',
    'Gebang',
    'Loano',
    'Bener'
  ];

  const matchedIds = new Set(names.map((n) => findMatchingKecamatanPreset(n).id));
  assert.equal(matchedIds.size, 16);
  assert.equal(findMatchingKecamatanPreset('Kec. Purwodadi').id, 'purwodadi');
  assert.equal(findMatchingKecamatanPreset('Purworejo').id, 'purworejo');
});

test('getKecamatanColor assigns distinct colors for Purworejo kecamatans', () => {
  assert.equal(getKecamatanColor('Purworejo'), '#FFB6C1');
  assert.equal(getKecamatanColor('Kecamatan Kutoarjo'), '#FA8072');
  assert.equal(getKecamatanColor('Bener'), '#E6E6FA');
});

test('getAturanZonasi and classifyPolaRuangFeature follow Perda Purworejo No. 10/2021 & QGIS RTRW symbology', () => {
  const kp2b = getAturanZonasi('P-1');
  assert.equal(kp2b.kodeZona, 'P-1');
  assert.equal(kp2b.intensitasBangunan?.kdbMax, 40);
  assert.equal(kp2b.color, '#c8f546');

  const classified = classifyPolaRuangFeature({
    properties: { NAMOBJ: 'Kawasan Ekosistem Mangrove' }
  });
  assert.equal(classified.code, 'EM');
  assert.equal(classified.category, 'lindung');
  assert.equal(classified.color, '#2d966e');
  assert.equal(classified.borderColor, 'transparent');

  const realZones: Array<[string, string, number, string, string, string, string]> = [
    ['BA', 'Badan Air', 1, 'BA', 'BA', '#97dbf2', 'transparent'],
    ['EM', 'Kawasan Ekosistem Mangrove', 1, 'EM', 'EM', '#2d966e', 'transparent'],
    ['SPS', 'Suaka Pesisir', 1, 'SPS', 'SPS', '#46b4be', 'transparent'],
    ['P-2', 'Kawasan Hortikultura', 2, 'P-2', 'P-2', '#e6ff4b', 'transparent'],
    ['KR', 'Kawasan Perkebunan Rakyat', 2, 'KR', 'KR', '#9bdc9b', 'transparent'],
    ['HPT', 'Kawasan Hutan Produksi Terbatas', 2, 'KHP', 'KHP', '#4b9b37', 'transparent'],
    ['HPT/W', 'Kawasan Hutan Produksi Terbatas/Kawasan Pariwisata', 2, 'KHP', 'KHP', '#4b9b37', 'transparent'],
    ['HP', 'Kawasan Hutan Produksi Tetap', 2, 'KHP', 'KHP', '#69b437', 'transparent'],
    ['MBT', 'Kawasan Peruntukan Pertambangan Batuan', 2, 'MN', 'MN', '#5f7391', 'transparent'],
    ['IK-2', 'Kawasan Perikanan Budi Daya', 2, 'IK-2', 'IK-2', '#82b9d2', 'transparent'],
    ['PD', 'Kawasan Permukiman Perdesaan', 2, 'PD', 'PD', '#eb9b3c', 'transparent'],
    ['PK', 'Kawasan Permukiman Perkotaan', 2, 'PK', 'PK', '#f59b1e', 'transparent'],
    ['HK', 'Kawasan Pertahanan dan Keamanan', 2, 'HK', 'HK', '#9b00ff', 'transparent'],
    ['KPI', 'Kawasan Peruntukan Industri', 2, 'KPI', 'KPI', '#690000', 'transparent'],
    ['P-1', 'Kawasan Tanaman Pangan', 2, 'P-1', 'P-1', '#c8f546', 'transparent'],
    ['W', 'Kawasan Pariwisata', 2, 'W', 'W', '#ffa5ff', 'transparent']
  ];

  for (const [kode, namobj, jnsspr, expectedClassCode, expectedRuleCode, expectedHex, expectedBorder] of realZones) {
    const feature = { properties: { kode_zona: kode, NAMOBJ: namobj, JNSSPR: jnsspr } };
    const c = classifyPolaRuangFeature(feature);
    assert.equal(c.code, expectedClassCode, `classify ${kode}`);
    assert.equal(c.color, expectedHex, `color ${kode}`);
    assert.equal(c.borderColor, expectedBorder, `border ${kode}`);
    assert.equal(c.dashArray, undefined, `solid fill ${kode}`);
    assert.equal(getAturanZonasi(feature).kodeZona, expectedRuleCode, `aturan ${kode}`);
  }

  const otherFallback = classifyPolaRuangFeature({
    properties: { kode_zona: 'OTHER', NAMOBJ: 'Zona Khusus Lainnya', JNSSPR: 2 }
  });
  assert.equal(otherFallback.color, '#d0f2b8');
  assert.equal(otherFallback.borderColor, '#6e6e6e');
});

test('calculateKkprFeasibility returns SESUAI, BERSYARAT, and TIDAK_SESUAI correctly', () => {
  const pkZone = SPATIAL_ZONES.find((z) => z.code === 'PK')!;
  const valid = calculateKkprFeasibility({
    zone: pkZone,
    selectedActivity: 'Rumah Tinggal / Permukiman Perkotaan',
    landAreaM2: 1000,
    footprintM2: 500,
    totalFloorAreaM2: 1500,
    greenSpaceM2: 350,
    frontSetbackM: 10
  });
  assert.equal(valid.status, 'SESUAI');
  assert.equal(valid.isFeasible, true);

  const conditional = calculateKkprFeasibility({
    zone: pkZone,
    selectedActivity: 'Rumah Tinggal / Permukiman Perkotaan',
    landAreaM2: 1000,
    footprintM2: 500,
    totalFloorAreaM2: 1500,
    greenSpaceM2: 200, // < 30% KDH min
    frontSetbackM: 10
  });
  assert.equal(conditional.status, 'BERSYARAT');
  assert.equal(conditional.kdhStatus, false);

  const invalid = calculateKkprFeasibility({
    zone: pkZone,
    selectedActivity: 'Rumah Tinggal / Permukiman Perkotaan',
    landAreaM2: 1000,
    footprintM2: 850, // > 70% KDB max
    totalFloorAreaM2: 1500,
    greenSpaceM2: 300,
    frontSetbackM: 10
  });
  assert.equal(invalid.status, 'TIDAK_SESUAI');
  assert.equal(invalid.isFeasible, false);
});

test('toDMS formats Purworejo southern coordinates correctly', () => {
  const latStr = toDMS(-7.7075, true);
  const lngStr = toDMS(110.0153, false);
  assert.match(latStr, /^7°\d+'\d+"S$/);
  assert.match(lngStr, /^110°\d+'\d+"E$/);
});

test('calculateIntensitasBangunan computes KLB as (footprint * floors) / landArea and handles TD zones', () => {
  const pwjOptions = getIntensityOptionsForPlan('rdtr_pwj_kta');
  const perumahanTinggi = pwjOptions.find((o) => o.name === 'Perumahan Kepadatan Tinggi')!;
  assert.equal(perumahanTinggi.kdbMax, 80);
  assert.equal(perumahanTinggi.klbMax, 1.6);
  assert.equal(perumahanTinggi.kdhMin, 20);

  // KLB = (500 * 3) / 1000 = 1.5 <= 1.6 (SESUAI)
  const ok = calculateIntensitasBangunan({
    planName: 'RDTR Perkotaan Purworejo-Kutoarjo',
    zoneLabel: perumahanTinggi.label,
    kdbMax: perumahanTinggi.kdbMax,
    klbMax: perumahanTinggi.klbMax,
    kdhMin: perumahanTinggi.kdhMin,
    kdbDisplay: perumahanTinggi.kdbDisplay,
    klbDisplay: perumahanTinggi.klbDisplay,
    kdhDisplay: perumahanTinggi.kdhDisplay,
    isTd: perumahanTinggi.isTd,
    landAreaM2: 1000,
    footprintM2: 500,
    buildingFloors: 3,
    greenSpaceM2: 250
  });
  assert.equal(ok.klbAchieved, 1.5);
  assert.equal(ok.totalFloorAreaM2, 1500);
  assert.equal(ok.kdbAchieved, 50);
  assert.equal(ok.kdhAchieved, 25);
  assert.equal(ok.status, 'SESUAI');

  // KLB = (500 * 4) / 1000 = 2.0 > 1.6 (TIDAK_SESUAI)
  const overKlb = calculateIntensitasBangunan({
    planName: 'RDTR Perkotaan Purworejo-Kutoarjo',
    zoneLabel: perumahanTinggi.label,
    kdbMax: perumahanTinggi.kdbMax,
    klbMax: perumahanTinggi.klbMax,
    kdhMin: perumahanTinggi.kdhMin,
    kdbDisplay: perumahanTinggi.kdbDisplay,
    klbDisplay: perumahanTinggi.klbDisplay,
    kdhDisplay: perumahanTinggi.kdhDisplay,
    isTd: perumahanTinggi.isTd,
    landAreaM2: 1000,
    footprintM2: 500,
    buildingFloors: 4,
    greenSpaceM2: 250
  });
  assert.equal(overKlb.klbAchieved, 2);
  assert.equal(overKlb.klbStatus, false);
  assert.equal(overKlb.status, 'TIDAK_SESUAI');

  // TD zone (Tanaman Pangan LP2B)
  const lp2b = pwjOptions.find((o) => o.name === 'Tanaman Pangan LP2B')!;
  assert.equal(lp2b.isTd, true);
  const tdRes = calculateIntensitasBangunan({
    planName: 'RDTR Perkotaan Purworejo-Kutoarjo',
    zoneLabel: lp2b.label,
    kdbMax: lp2b.kdbMax,
    klbMax: lp2b.klbMax,
    kdhMin: lp2b.kdhMin,
    kdbDisplay: lp2b.kdbDisplay,
    klbDisplay: lp2b.klbDisplay,
    kdhDisplay: lp2b.kdhDisplay,
    isTd: lp2b.isTd,
    landAreaM2: 1000,
    footprintM2: 100,
    buildingFloors: 1,
    greenSpaceM2: 900
  });
  assert.equal(tdRes.isTd, true);
  assert.equal(tdRes.status, 'TIDAK_SESUAI');
});

test('spatial plan inference and option matching works across RTRW, RDTR PWJ-KTA, and RDTR YIA', () => {
  assert.equal(inferSpatialPlanFromSourceLayer('Rencana Tata Ruang Wilayah Kab. Purworejo'), 'rtrw');
  assert.equal(inferSpatialPlanFromSourceLayer('RDTR Perkotaan Purworejo-Kutoarjo'), 'rdtr_pwj_kta');
  assert.equal(inferSpatialPlanFromSourceLayer('RDTR Perbatasan Sekitar YIA'), 'rdtr_yia');

  const rtrwOpts = getIntensityOptionsForPlan('rtrw');
  assert.ok(rtrwOpts.some((o) => o.id === 'PK' && o.kdbMax === 70 && o.klbMax === 4.5 && o.kdhMin === 30));

  const yiaOpts = getIntensityOptionsForPlan('rdtr_yia');
  const matchedYia = findMatchingIntensityOption('rdtr_yia', yiaOpts, 'W', 'Pariwisata');
  assert.equal(matchedYia.name, 'Pariwisata Darat');
  assert.equal(matchedYia.kdbMax, 70);
  assert.equal(matchedYia.klbMax, 2.1);
  assert.equal(matchedYia.kdhMin, 20);
});

