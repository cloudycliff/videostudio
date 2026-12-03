import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeCheck } from '../src/pipeline/qa.js';

test('counts errors and ignores the externally-muxed audio warning', () => {
  const report = summarizeCheck({
    ok: false,
    lint: {
      ok: false,
      errorCount: 1,
      warningCount: 1,
      findings: [
        { code: 'font_family_without_font_face', severity: 'error', message: 'font' },
        { code: 'studio_missing_editable_id', severity: 'warning', message: 'id' },
      ],
    },
    craft: {
      ok: true,
      errorCount: 0,
      warningCount: 1,
      findings: [{ code: 'film_silent', severity: 'warning', message: 'silent' }],
    },
  });
  assert.equal(report.ok, false);
  assert.equal(report.errors, 1);
  assert.equal(report.warnings, 2);
  assert.equal(report.ignored, 1);
  assert.equal(report.findings.length, 2);
});

test('a clean check passes', () => {
  const report = summarizeCheck({
    ok: true,
    lint: { ok: true, errorCount: 0, warningCount: 0, findings: [] },
  });
  assert.equal(report.ok, true);
  assert.equal(report.errors, 0);
});
