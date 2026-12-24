// Turning a raw email reply into just the words the person wrote.

const MARKER = /write your reply above this line/i;
// Lines where a mail program starts quoting the earlier email.
const QUOTE_START = [
  /^\s*-{2,}\s*(original|forwarded) message\s*-{2,}/i, // Outlook
  /^\s*_{10,}\s*$/,                                     // Outlook on the web
  /^\s*(from|sent):\s.+/i,                              // Outlook header block, checked with the next lines
  /^\s*>/,
];

export function htmlToText(html: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };
  return html
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s*\n\s*/g, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => {
      if (e[0] !== "#") return named[e.toLowerCase()] ?? m;
      const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    });
}

export function cleanReply(raw: string): string {
  let lines = raw.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").split("\n");
  const marker = lines.findIndex((l) => MARKER.test(l));
  if (marker >= 0) lines = lines.slice(0, marker);
  for (let i = 0; i < lines.length; i++) {
    // "On <date>, <name> wrote:" is from Gmail and Apple Mail, often wrapped over two or three lines.
    const wrapped = [1, 2, 3].some((n) => /^\s*on\b.{5,300}\bwrote:\s*$/i.test(lines.slice(i, i + n).join(" ")));
    const hit = QUOTE_START.some((r) => r.test(lines[i]));
    // "From:" or "Sent:" only counts as a quote when more header lines follow it.
    const header = /^\s*(from|sent):/i.test(lines[i]);
    if (wrapped || (hit && (!header || /^\s*(sent|date|to|subject):/im.test(lines.slice(i + 1, i + 4).join("\n"))))) { lines = lines.slice(0, i); break; }
  }
  const sig = lines.findIndex((l) => /^-- ?$/.test(l)); // standard signature separator
  if (sig > 0) lines = lines.slice(0, sig);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// Out-of-office and other automatic mail must never be posted as an answer.
export function isAutomatic(headers: Record<string, string>, subject: string): boolean {
  const h = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), String(v).toLowerCase()]));
  return (!!h["auto-submitted"] && !h["auto-submitted"].startsWith("no"))
    || !!h["x-autoreply"] || !!h["x-autorespond"]
    || /^(bulk|auto_reply|junk|list)/.test(h["precedence"] || "")
    || (h["return-path"] || "").trim() === "<>"
    || /^\s*(automatic reply|auto(matic)?[- ]?reply|out of (the )?office|undeliverable|delivery status notification)/i.test(subject || "");
}

export const addressOf = (from: string) => (from.match(/<([^<>\s]+@[^<>\s]+)>\s*$/)?.[1] ?? from).trim().toLowerCase();

// Webhook signature (Svix scheme, used by Resend): HMAC-SHA256 of "id.timestamp.body".
export async function verified(secret: string, headers: Headers, body: string, now = Date.now()): Promise<boolean> {
  const id = headers.get("svix-id"), ts = headers.get("svix-timestamp"), sigs = headers.get("svix-signature");
  if (!id || !ts || !sigs || !(Math.abs(now / 1000 - Number(ts)) < 300)) return false;
  const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", bytes(secret.replace(/^whsec_/, "")), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const data = new TextEncoder().encode(`${id}.${ts}.${body}`);
  for (const s of sigs.split(" ")) {
    const [v, sig] = s.split(",");
    try { if (v === "v1" && sig && await crypto.subtle.verify("HMAC", key, bytes(sig), data)) return true; } catch { /* not base64 */ }
  }
  return false;
}
