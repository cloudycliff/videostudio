import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import { ROOT } from '../lib/paths.js';
import { readText, exists } from '../lib/fsx.js';

const BrandSchema = z.object({
  schemaVersion: z.number().default(1),
  name: z.string().min(1).max(30),
  logo: z.string().optional(),
  intro: z
    .object({
      enabled: z.boolean().default(true),
      durationS: z.number().min(0.5).max(10).default(2.5),
      tagline: z.string().max(30).optional(),
      video: z.string().optional(),
    })
    .default({ enabled: true, durationS: 2.5 }),
  outro: z
    .object({
      enabled: z.boolean().default(true),
      durationS: z.number().min(0.5).max(10).default(2.5),
      tagline: z.string().max(30).optional(),
      video: z.string().optional(),
    })
    .default({ enabled: true, durationS: 3 }),
  watermark: z
    .object({
      enabled: z.boolean().default(true),
      position: z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right']).default('top-right'),
      widthPct: z.number().min(3).max(40).default(12),
      opacity: z.number().min(0.1).max(1).default(0.85),
      marginPct: z.number().min(0).max(20).default(4),
    })
    .default({ enabled: true, position: 'top-right', widthPct: 12, opacity: 0.85, marginPct: 4 }),
});

export type Brand = z.infer<typeof BrandSchema> & { dir: string };

export const BRAND_DIR = path.join(ROOT, 'brand');
const BRAND_CONFIG = path.join(BRAND_DIR, 'brand.yaml');

export async function loadBrand(): Promise<Brand | null> {
  if (!(await exists(BRAND_CONFIG))) return null;
  const raw = YAML.parse(await readText(BRAND_CONFIG));
  const parsed = BrandSchema.parse(raw);
  return { ...parsed, dir: BRAND_DIR };
}

export async function brandLogoPath(brand: Brand): Promise<string | null> {
  if (!brand.logo) return null;
  // Paths in brand.yaml are relative to the repo root, so they can point
  // outside brand/ (e.g. "brand/logo.svg" or "assets/mark.png").
  const abs = path.isAbsolute(brand.logo) ? brand.logo : path.join(ROOT, brand.logo);
  return (await exists(abs)) ? abs : null;
}
