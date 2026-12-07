import path from 'node:path';
import { promises as fs } from 'node:fs';
import { run } from '../lib/exec.js';
import { HF_BIN } from '../lib/paths.js';
import { writeJson, ensureDir } from '../lib/fsx.js';

export interface QaFinding {
  section: string;
  severity: string;
  code: string;
  message: string;
  selector?: string;
  time?: number;
}

export interface QaReport {
  schemaVersion: 1;
  ok: boolean;
  errors: number;
  warnings: number;
  ignored: number;
  bySection: Record<string, { ok: boolean; errors: number; warnings: number }>;
  findings: QaFinding[];
  checkedAt: string;
}

/** Warnings that do not apply because audio is muxed after HyperFrames renders. */
const IGNORED_CODES = new Set(['film_silent']);

interface SectionLike {
  ok?: boolean;
  errorCount?: number;
  warningCount?: number;
  findings?: Array<Record<string, unknown>>;
  issues?: Array<Record<string, unknown>>;
}

export function summarizeCheck(json: Record<string, unknown>): QaReport {
  const sections = ['lint', 'runtime', 'layout', 'motion', 'contrast', 'craft', 'audio'];
  const bySection: QaReport['bySection'] = {};
  const findings: QaFinding[] = [];
  let ignored = 0;

  for (const section of sections) {
    const raw = json[section] as SectionLike | undefined;
    if (!raw) continue;
    const items = raw.findings ?? raw.issues ?? [];
    let errors = 0;
    let warnings = 0;
    for (const item of items) {
      const severity = String(item.severity ?? 'info');
      const code = String(item.code ?? '');
      if (severity === 'error') errors += 1;
      else if (severity === 'warning') warnings += 1;
      if (IGNORED_CODES.has(code)) {
        ignored += 1;
        continue;
      }
      if (severity === 'info') continue;
      findings.push({
        section,
        severity,
        code,
        message: String(item.message ?? ''),
        selector: item.selector ? String(item.selector) : undefined,
        time: item.time === undefined ? undefined : Number(item.time),
      });
    }
    bySection[section] = {
      ok: raw.ok !== false && (raw.errorCount ?? errors) === 0,
      errors: raw.errorCount ?? errors,
      warnings: raw.warningCount ?? warnings,
    };
  }

  const errors = Object.values(bySection).reduce((s, v) => s + v.errors, 0);
  const warnings = Object.values(bySection).reduce((s, v) => s + v.warnings, 0);
  return {
    schemaVersion: 1,
    ok: errors === 0,
    errors,
    warnings,
    ignored,
    bySection,
    findings,
    checkedAt: new Date().toISOString(),
  };
}

async function readSavedCheck(compDir: string): Promise<Record<string, unknown> | null> {
  const dir = path.join(compDir, '.hyperframes', 'artifacts', 'checks');
  try {
    const files = (await fs.readdir(dir))
      .filter((f) => f.endsWith('.json'))
      .map((f) => path.join(dir, f));
    if (!files.length) return null;
    const stats = await Promise.all(files.map(async (f) => ({ f, t: (await fs.stat(f)).mtimeMs })));
    stats.sort((a, b) => b.t - a.t);
    return JSON.parse(await fs.readFile(stats[0].f, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function runCheck(compDir: string, projectDir: string): Promise<QaReport> {
  const attempt = async (): Promise<{ json: Record<string, unknown> | null; code: number; stderr: string }> => {
    const res = await run(
      process.execPath,
      [HF_BIN, 'check', compDir, '--json', '--no-cache'],
      { cwd: compDir },
    );
    try {
      return { json: JSON.parse(res.stdout) as Record<string, unknown>, code: res.code, stderr: res.stderr };
    } catch {
      // The warm check daemon occasionally exits early on back-to-back builds and
      // still writes its report; fall back to that file before giving up.
      const saved = await readSavedCheck(compDir);
      return { json: saved, code: res.code, stderr: res.stderr };
    }
  };

  let result = await attempt();
  if (!result.json) {
    await new Promise((r) => setTimeout(r, 1500));
    result = await attempt();
  }
  if (!result.json) {
    throw new Error(`hyperframes check 输出不是 JSON（exit ${result.code}）\n${result.stderr.slice(-2000)}`);
  }
  const report = summarizeCheck(result.json);
  await ensureDir(path.join(projectDir, 'reports'));
  await writeJson(path.join(projectDir, 'reports', 'qa-technical.json'), report);
  return report;
}
