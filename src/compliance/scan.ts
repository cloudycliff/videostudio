import path from 'node:path';
import YAML from 'yaml';
import { ROOT } from '../lib/paths.js';
import { readText, writeJson } from '../lib/fsx.js';

export type Severity = 'block' | 'warn' | 'info';

export interface ComplianceRule {
  id: string;
  severity: Severity;
  terms: string[];
  exclude?: string[];
  note?: string;
}

export interface Finding {
  ruleId: string;
  severity: Severity;
  source: 'script' | 'storyboard';
  ref: string;
  term: string;
  excerpt: string;
  note?: string;
}

export interface ComplianceReport {
  schemaVersion: 1;
  ruleset: string;
  verdict: 'pass' | 'warn' | 'block';
  findings: Finding[];
}

const RULES_PATH = path.join(ROOT, 'compliance', 'rules', 'cn-generic.yaml');

export async function loadRules(): Promise<{ ruleset: string; rules: ComplianceRule[] }> {
  const doc = YAML.parse(await readText(RULES_PATH)) as {
    ruleset: string;
    rules: ComplianceRule[];
  };
  return { ruleset: doc.ruleset, rules: doc.rules ?? [] };
}

function excluded(rule: ComplianceRule, text: string, idx: number, len: number): boolean {
  if (!rule.exclude?.length) return false;
  const window = text.slice(Math.max(0, idx - 2), Math.min(text.length, idx + len + 3));
  return rule.exclude.some((pat) => window.includes(pat));
}

export function scanText(
  text: string,
  source: Finding['source'],
  ref: string,
  rules: ComplianceRule[],
): Finding[] {
  const findings: Finding[] = [];
  for (const rule of rules) {
    for (const term of rule.terms) {
      let idx = text.indexOf(term);
      while (idx >= 0) {
        if (!excluded(rule, text, idx, term.length)) {
          findings.push({
            ruleId: rule.id,
            severity: rule.severity,
            source,
            ref,
            term,
            excerpt: text.slice(Math.max(0, idx - 12), Math.min(text.length, idx + term.length + 12)),
            note: rule.note,
          });
        }
        idx = text.indexOf(term, idx + term.length);
      }
    }
  }
  return findings;
}

export function verdictOf(findings: Finding[]): ComplianceReport['verdict'] {
  if (findings.some((f) => f.severity === 'block')) return 'block';
  if (findings.some((f) => f.severity === 'warn')) return 'warn';
  return 'pass';
}

export async function scanPlan(
  projectDir: string,
  script: { lines: { id: string; text: string }[] },
  storyboard: { scenes: { id: string; props: unknown }[] },
): Promise<ComplianceReport> {
  const { ruleset, rules } = await loadRules();
  const findings: Finding[] = [];
  for (const line of script.lines) {
    findings.push(...scanText(line.text, 'script', line.id, rules));
  }
  for (const scene of storyboard.scenes) {
    findings.push(...scanText(JSON.stringify(scene.props), 'storyboard', scene.id, rules));
  }
  const report: ComplianceReport = {
    schemaVersion: 1,
    ruleset,
    verdict: verdictOf(findings),
    findings,
  };
  await writeJson(path.join(projectDir, 'reports', 'compliance.json'), report);
  return report;
}
