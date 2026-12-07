export const AIGC_LABEL_TEXT = 'AI 生成';

export function aigcBadgeHtml(enabled: boolean): string {
  if (!enabled) return '';
  return `<div class="aigc-badge">${AIGC_LABEL_TEXT}</div>`;
}

export const AIGC_CSS = `
/* ---------- AIGC label ---------- */
.aigc-badge {
  position: absolute;
  left: 3%;
  top: 3%;
  z-index: 6;
  font-family: var(--font-mono);
  font-size: var(--fs-micro);
  letter-spacing: 0.08em;
  color: var(--color-text-muted);
  opacity: 0.7;
  pointer-events: none;
}
`;
