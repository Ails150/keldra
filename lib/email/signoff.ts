// The sign-off every Keldra email carries. One place, so no sender can drift.
export const KELDRA_SIGNOFF = "Keldra. Key Evidence. Live Data. Real Accountability.";

const SIGNOFF_HTML = `<p style="margin:24px 0 0;padding-top:12px;border-top:1px solid #e7e1ef;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:12px;color:#5e25a3;font-weight:600;">${KELDRA_SIGNOFF}</p>`;

// Append the sign-off to an HTML body (idempotent: never doubled).
export function withSignoffHtml(html: string): string {
  if (html.includes(KELDRA_SIGNOFF)) return html;
  return `${html}${SIGNOFF_HTML}`;
}

// Append the sign-off to a plain-text body (idempotent).
export function withSignoffText(text: string): string {
  if (text.includes(KELDRA_SIGNOFF)) return text;
  return `${text.replace(/\s+$/, "")}\n\n--\n${KELDRA_SIGNOFF}\n`;
}
