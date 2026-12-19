import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBlueDotHtml,
  computeAccuracyCircleSpec,
  formatLocationAccuracy,
  getGeolocationErrorMessage,
  getLocationButtonAriaLabel,
  getNextLocationActionOnButtonClick,
  isWithinPurworejoArea,
} from './userLocation';

test('isWithinPurworejoArea detects Purworejo coordinates accurately', () => {
  // Alun-alun Purworejo
  assert.equal(isWithinPurworejoArea(-7.7124, 110.0085), true);
  // Kutoarjo
  assert.equal(isWithinPurworejoArea(-7.7219, 109.9142), true);
  // Jakarta (outside Purworejo)
  assert.equal(isWithinPurworejoArea(-6.2, 106.8166), false);
  // Invalid numbers
  assert.equal(isWithinPurworejoArea(Number.NaN, 110.0), false);
});

test('computeAccuracyCircleSpec clamps extreme values and preserves Google Blue styling', () => {
  const normal = computeAccuracyCircleSpec(24);
  assert.equal(normal.radiusMeters, 24);
  assert.equal(normal.fillColor, '#4285F4');

  const tiny = computeAccuracyCircleSpec(1);
  assert.equal(tiny.radiusMeters, 4);

  const huge = computeAccuracyCircleSpec(80000);
  assert.equal(huge.radiusMeters, 25000);

  const invalid = computeAccuracyCircleSpec(-5);
  assert.equal(invalid.radiusMeters, 15);
});

test('formatLocationAccuracy formats meters and kilometers in Indonesian', () => {
  assert.equal(formatLocationAccuracy(18.4), 'Akurasi ±18 m');
  assert.equal(formatLocationAccuracy(1450), 'Akurasi ±1,5 km');
  assert.equal(formatLocationAccuracy(0), 'Akurasi tidak diketahui');
});

test('getGeolocationErrorMessage returns localized guidance for standard error codes', () => {
  assert.match(getGeolocationErrorMessage(1), /ditolak/i);
  assert.match(getGeolocationErrorMessage(2), /tidak tersedia/i);
  assert.match(getGeolocationErrorMessage(3), /habis/i);
  assert.match(getGeolocationErrorMessage(0), /tidak mendukung/i);
});

test('getNextLocationActionOnButtonClick toggles between start and stop', () => {
  assert.equal(getNextLocationActionOnButtonClick('idle'), 'start');
  assert.equal(getNextLocationActionOnButtonClick('error'), 'start');
  assert.equal(getNextLocationActionOnButtonClick('active'), 'stop');
});

test('getLocationButtonAriaLabel reflects state clearly', () => {
  assert.match(getLocationButtonAriaLabel('idle'), /Aktifkan/i);
  assert.match(getLocationButtonAriaLabel('locating'), /Mencari/i);
  assert.match(getLocationButtonAriaLabel('active'), /menyembunyikan/i);
  assert.match(getLocationButtonAriaLabel('error'), /Coba/i);
});

test('buildBlueDotHtml renders only the solid blue dot core without pulse or beam', () => {
  const html = buildBlueDotHtml();
  assert.equal(html.includes('gmaps-blue-dot-core'), true);
  assert.equal(html.includes('gmaps-blue-dot-pulse'), false);
  assert.equal(html.includes('gmaps-blue-dot-beam-wrap'), false);
  assert.equal(html.includes('<svg'), false);
});
