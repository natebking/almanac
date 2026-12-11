import { isMarketingHost } from "@/lib/marketing-hosts";

// Per-browser demo identity cookie. Each visitor to the public demo gets their
// own private sandbox keyed by this value (minted in src/proxy.ts, resolved in
// src/lib/session.ts). It lives in its own module so the edge proxy can import
// the name without pulling in the Node-only session/database code.
export const DEMO_USER_COOKIE = "almanac_demo_uid";

// The cookie value is `<sandbox id>.<signature>`, signed with AUTH_SECRET, so
// only ids minted by this deployment resolve to a sandbox. Web Crypto keeps
// this usable from the proxy as well as the Node session code.
const DEMO_USER_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MIN_SECRET_LENGTH = 32;

export function canSignDemoUserCookie(secret: string | null | undefined): boolean {
  return (secret?.length ?? 0) >= MIN_SECRET_LENGTH;
}

export async function signDemoUserId(id: string, secret: string): Promise<string> {
  if (!canSignDemoUserCookie(secret)) {
    throw new Error("AUTH_SECRET must be at least 32 characters to sign demo cookies.");
  }

  const signature = await crypto.subtle.sign(
    "HMAC",
    await demoCookieKey(secret),
    new TextEncoder().encode(id),
  );
  return `${id}.${toBase64Url(new Uint8Array(signature))}`;
}

// Returns the sandbox id when the cookie carries a valid signature, otherwise
// null. Unsigned (pre-signing) and tampered cookies are treated as absent.
export async function verifyDemoUserCookie(
  value: string | null | undefined,
  secret: string | null | undefined,
): Promise<string | null> {
  if (!value || !secret || !canSignDemoUserCookie(secret)) {
    return null;
  }

  const separator = value.indexOf(".");
  if (separator < 0) {
    return null;
  }

  const id = value.slice(0, separator);
  const signature = fromBase64Url(value.slice(separator + 1));
  if (!DEMO_USER_ID_RE.test(id) || !signature) {
    return null;
  }

  // subtle.verify compares the MAC in constant time.
  const valid = await crypto.subtle.verify(
    "HMAC",
    await demoCookieKey(secret),
    signature,
    new TextEncoder().encode(id),
  );
  return valid ? id : null;
}

function demoCookieKey(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    return null;
  }

  try {
    const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

// Automated clients that announce themselves. Anything that slips past this
// still only costs one sandbox, which the nightly cleanup recycles.
const AUTOMATED_USER_AGENT =
  /bot|crawl|spider|slurp|archiver|preview|monitor|scan|lighthouse|headless|curl|wget|python|httpx|axios|node-fetch|undici|go-http|java\/|okhttp|facebookexternalhit|whatsapp|telegram|discord|slack|embedly|vercel/i;

// Only a browser loading a page gets its own sandbox: it sends an HTML Accept
// header, a navigation fetch mode when it sends one at all (older Safari does
// not), and a user agent that is not an announced bot. The marketing landing
// page never touches the database, so it never needs one.
export function shouldMintDemoSandbox(request: {
  host: string | null;
  accept: string | null;
  secFetchMode: string | null;
  userAgent: string | null;
}): boolean {
  if (isMarketingHost(request.host)) {
    return false;
  }

  if (!request.accept?.includes("text/html")) {
    return false;
  }

  if (request.secFetchMode && request.secFetchMode !== "navigate") {
    return false;
  }

  const userAgent = request.userAgent ?? "";
  return userAgent.startsWith("Mozilla/") && !AUTOMATED_USER_AGENT.test(userAgent);
}
