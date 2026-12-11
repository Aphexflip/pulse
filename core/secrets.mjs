// The secret scanner: a pattern and entropy check for text that looks like a credential. Used before showing
// or writing any label. Pattern based, so it can miss things.
const SECRET_PATTERNS = [
  /sk-ant-[A-Za-z0-9_-]{8,}/, /\bsk-[A-Za-z0-9]{16,}/, /\bAKIA[0-9A-Z]{16}\b/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /\b[A-Z0-9_]*(KEY|TOKEN|SECRET|PASSWORD|PASSWD)[A-Z0-9_]*\s*[=:]\s*\S+/i, /#k=[0-9a-f]{16,}/i,
];
function entropy(s) {
  const n = {}; for (const c of s) n[c] = (n[c] || 0) + 1;
  return Object.values(n).reduce((h, k) => h - (k / s.length) * Math.log2(k / s.length), 0);
}
/** True when the text looks like it holds a credential. */
export function looksSecret(text) {
  const s = String(text ?? '');
  if (SECRET_PATTERNS.some(p => p.test(s))) return true;
  for (const run of s.match(/[A-Za-z0-9+/_=-]{24,}/g) || []) if (entropy(run) > 4.0) return true;
  return false;
}
export const REDACTED = 'hidden'; // must itself pass the label rule

/** A text field made safe to send: a secret-looking or unprintable value becomes a fixed word. */
export function cleanLabel(text, { max = 40, fallback = REDACTED, onRedact } = {}) {
  if (typeof text !== 'string' || !text.trim()) return null;
  if (looksSecret(text)) { onRedact?.(); return fallback; }
  const s = text.replace(/[^\p{L}\p{N} ._()\-+]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  return s || fallback;
}
