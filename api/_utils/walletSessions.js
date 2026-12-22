// Email sign-in codes and wallet sessions for the Trap Pass wallet.
// Codes and session tokens are stored only as hashes. Tables are private to the service-role key
// (see supabase/patches/2026-12-22_wallet_sign_in_codes.sql).
const crypto = require("crypto");

const CODE_TTL_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const SESSION_DAYS = 30;
// Send limits keep the code email inside Resend's free allowance and stop one address being flooded.
const PER_EMAIL_15_MIN = 3;
const PER_EMAIL_DAY = 8;
const GLOBAL_DAY = Number(process.env.TRAP_PASS_SIGN_IN_DAILY_CAP || 80);

function serverEnv(name) {
  return String(process.env[name] || "").trim();
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(value));
}

function supabaseServerConfig() {
  const url = serverEnv("SUPABASE_URL") || serverEnv("TRAP_HOUSE_SUPABASE_URL");
  const key = serverEnv("SUPABASE_SERVICE_ROLE_KEY")
    || serverEnv("SUPABASE_SECRET_KEY")
    || serverEnv("TRAP_HOUSE_SUPABASE_SERVICE_ROLE_KEY")
    || serverEnv("TRAP_HOUSE_SUPABASE_SECRET_KEY");
  return url && key ? { url: url.replace(/\/+$/, ""), key } : null;
}

async function db(pathAndQuery, { method = "GET", body, prefer } = {}) {
  const config = supabaseServerConfig();
  if (!config) throw new Error("supabase_not_configured");
  const headers = { apikey: config.key, Authorization: `Bearer ${config.key}`, Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (prefer) headers.Prefer = prefer;
  const response = await fetch(`${config.url}${pathAndQuery}`, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (error) { data = text; }
  if (!response.ok) {
    const error = new Error("supabase_request_failed");
    error.status = response.status;
    error.body = data;
    throw error;
  }
  return data;
}

async function countRows(table, filter) {
  const config = supabaseServerConfig();
  const response = await fetch(`${config.url}/rest/v1/${table}?select=id&${filter}`, {
    method: "HEAD",
    headers: { apikey: config.key, Authorization: `Bearer ${config.key}`, Prefer: "count=exact", Range: "0-0" }
  });
  if (!response.ok && response.status !== 206) throw new Error("supabase_count_failed");
  const range = response.headers.get("content-range") || "";
  return Number(range.split("/")[1]) || 0;
}

function hmac(value) {
  const config = supabaseServerConfig();
  return crypto.createHmac("sha256", `trap-pass-sign-in:${config.key}`).update(value).digest("hex");
}

function codeHash(email, code) {
  return hmac(`code:${normalizeEmail(email)}:${code}`);
}

function tokenHash(token) {
  return hmac(`session:${token}`);
}

function since(minutes) {
  return new Date(Date.now() - minutes * 60 * 1000).toISOString();
}

async function holderExists(email) {
  const clean = encodeURIComponent(normalizeEmail(email));
  const passes = await db(`/rest/v1/trap_passes?select=trap_pass_id&email_normalized=eq.${clean}&limit=1`);
  if (passes?.length) return true;
  const paid = await db(`/rest/v1/stripe_trap_pass_entitlements?select=serial_number&customer_email=eq.${clean}&limit=1`).catch(() => []);
  return Boolean(paid?.length);
}

function senderAddress() {
  const configured = serverEnv("TRAP_PASS_SIGN_IN_FROM");
  if (configured) return configured;
  const fallback = serverEnv("RESEND_FROM") || serverEnv("TRAP_PASS_NOTIFY_FROM");
  const bracketed = fallback.match(/<([^<>]+)>/);
  const address = normalizeEmail(bracketed?.[1] || fallback);
  return isEmail(address) ? `Trap Pass <${address}>` : fallback;
}

function codeEmail(code) {
  const text = [
    `Your Trap Pass sign-in code is ${code}`,
    "",
    `Enter it on the site within ${CODE_TTL_MINUTES} minutes to open your wallet.`,
    "If you didn't ask for this, ignore this email. Nobody can open your wallet without the code.",
    "",
    "imhighoncrackandihaveagun.com/my-pass/"
  ].join("\n");
  const html = `<div style="font-family:Courier,monospace;background:#06080a;color:#f4e6c8;padding:28px">
<p style="letter-spacing:.2em;color:#3fe8da;font-size:12px;margin:0 0 12px">TRAP PASS SIGN-IN</p>
<p style="font-size:15px;margin:0 0 18px">Your code:</p>
<p style="font-size:34px;letter-spacing:.3em;font-weight:bold;color:#ffd277;margin:0 0 18px">${code}</p>
<p style="font-size:14px;margin:0 0 10px">Enter it on the site within ${CODE_TTL_MINUTES} minutes to open your wallet.</p>
<p style="font-size:13px;color:#9aa;margin:0">If you didn't ask for this, ignore this email. Nobody can open your wallet without the code.</p>
</div>`;
  return { subject: `Your Trap Pass code: ${code}`, text, html };
}

async function deliverCode(email, code) {
  const apiKey = serverEnv("RESEND_API_KEY");
  const from = senderAddress();
  if (!apiKey || !from) throw new Error("email_not_configured");
  const message = codeEmail(code);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [normalizeEmail(email)], subject: message.subject, text: message.text, html: message.html })
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    console.error("Sign-in code email failed:", response.status, detail.slice(0, 300));
    throw new Error("email_send_failed");
  }
}

// Returns { sent, reason }. Callers show the same message either way, so the response
// never reveals whether an address holds a pass.
async function sendSignInCode(email) {
  const clean = normalizeEmail(email);
  if (!isEmail(clean)) return { sent: false, reason: "invalid_email" };
  const emailFilter = `email_normalized=eq.${encodeURIComponent(clean)}`;
  const [recent, daily, global] = await Promise.all([
    countRows("trap_pass_sign_in_codes", `${emailFilter}&created_at=gte.${encodeURIComponent(since(15))}`),
    countRows("trap_pass_sign_in_codes", `${emailFilter}&created_at=gte.${encodeURIComponent(since(24 * 60))}`),
    countRows("trap_pass_sign_in_codes", `created_at=gte.${encodeURIComponent(since(24 * 60))}`)
  ]);
  if (recent >= PER_EMAIL_15_MIN || daily >= PER_EMAIL_DAY) return { sent: false, reason: "rate_limited" };
  if (global >= GLOBAL_DAY) return { sent: false, reason: "daily_cap" };
  if (!(await holderExists(clean))) return { sent: false, reason: "no_holder" };

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  // Older unused codes stop working once a new one is sent.
  await db(`/rest/v1/trap_pass_sign_in_codes?${emailFilter}&used_at=is.null`, {
    method: "PATCH", body: { used_at: new Date().toISOString() }, prefer: "return=minimal"
  });
  await db("/rest/v1/trap_pass_sign_in_codes", {
    method: "POST",
    body: { email_normalized: clean, code_hash: codeHash(clean, code), expires_at: new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000).toISOString() },
    prefer: "return=minimal"
  });
  await deliverCode(clean, code);
  return { sent: true, reason: "sent" };
}

// Returns { ok, token?, error? }.
async function verifySignInCode(email, code) {
  const clean = normalizeEmail(email);
  const digits = String(code || "").replace(/\D/g, "");
  if (!isEmail(clean) || digits.length !== 6) return { ok: false, error: "invalid_code" };
  const rows = await db(`/rest/v1/trap_pass_sign_in_codes?select=id,code_hash,attempts,expires_at&email_normalized=eq.${encodeURIComponent(clean)}&used_at=is.null&order=created_at.desc&limit=1`);
  const row = rows?.[0];
  if (!row || Date.parse(row.expires_at) < Date.now()) return { ok: false, error: "code_expired" };
  if (row.attempts >= MAX_ATTEMPTS) return { ok: false, error: "too_many_attempts" };

  const expected = Buffer.from(row.code_hash, "hex");
  const actual = Buffer.from(codeHash(clean, digits), "hex");
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    const attempts = await db("/rest/v1/rpc/trap_pass_sign_in_attempt", { method: "POST", body: { p_id: row.id } });
    return { ok: false, error: Number(attempts) >= MAX_ATTEMPTS ? "too_many_attempts" : "invalid_code" };
  }

  const claimed = await db(`/rest/v1/trap_pass_sign_in_codes?id=eq.${row.id}&used_at=is.null&attempts=lt.${MAX_ATTEMPTS}`, {
    method: "PATCH", body: { used_at: new Date().toISOString() }, prefer: "return=representation"
  });
  if (!claimed?.length) return { ok: false, error: "code_expired" };

  const token = crypto.randomBytes(32).toString("base64url");
  await db("/rest/v1/trap_pass_wallet_sessions", {
    method: "POST",
    body: { token_hash: tokenHash(token), email_normalized: clean, expires_at: new Date(Date.now() + SESSION_DAYS * 86400000).toISOString() },
    prefer: "return=minimal"
  });
  return { ok: true, token, email: clean };
}

function readSessionToken(req, body = {}) {
  const header = String(req.headers?.authorization || "");
  const fromHeader = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const token = fromHeader || String(body.sessionToken || "").trim();
  return /^[A-Za-z0-9_-]{40,60}$/.test(token) ? token : "";
}

// Returns the signed-in email or "".
async function sessionEmail(token) {
  if (!token) return "";
  const rows = await db(`/rest/v1/trap_pass_wallet_sessions?select=email_normalized,expires_at,last_used_at&token_hash=eq.${tokenHash(token)}&limit=1`);
  const row = rows?.[0];
  if (!row || Date.parse(row.expires_at) < Date.now()) return "";
  if (Date.now() - Date.parse(row.last_used_at) > 3600000) {
    db(`/rest/v1/trap_pass_wallet_sessions?token_hash=eq.${tokenHash(token)}`, {
      method: "PATCH", body: { last_used_at: new Date().toISOString() }, prefer: "return=minimal"
    }).catch(() => {});
  }
  return row.email_normalized;
}

async function endSession(token) {
  if (!token) return;
  await db(`/rest/v1/trap_pass_wallet_sessions?token_hash=eq.${tokenHash(token)}`, { method: "DELETE", prefer: "return=minimal" });
}

function maskEmail(email) {
  const [name, domain] = normalizeEmail(email).split("@");
  if (!domain) return "";
  return `${name.slice(0, 2)}${"•".repeat(Math.max(1, Math.min(6, name.length - 2)))}@${domain}`;
}

module.exports = {
  endSession,
  isEmail,
  maskEmail,
  normalizeEmail,
  readSessionToken,
  sendSignInCode,
  sessionEmail,
  verifySignInCode
};
