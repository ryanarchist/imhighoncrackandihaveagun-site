const { handleCors } = require("../_utils/cors");
const {
  endSession,
  isEmail,
  maskEmail,
  normalizeEmail,
  readSessionToken,
  sendSignInCode,
  verifySignInCode
} = require("../_utils/walletSessions");

const SENT_MESSAGE = "If that email has a Trap Pass, a 6-digit code is on its way. Check your inbox and spam folder.";
const ERROR_MESSAGES = {
  invalid_code: "That code doesn't match. Check the latest email and try again.",
  code_expired: "That code has expired or was replaced. Send a new one.",
  too_many_attempts: "Too many wrong tries on that code. Send a new one.",
  rate_limited: "Too many codes requested for this email. Wait 15 minutes and try again.",
  daily_cap: "Sign-in codes are paused for today. Try again tomorrow.",
  email_not_configured: "Sign-in emails aren't set up yet.",
  email_send_failed: "The code email couldn't be sent right now. Try again in a minute."
};

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function parseBody(req) {
  if (req.body && typeof req.body === "object") return Promise.resolve(req.body);
  if (typeof req.body === "string") {
    try { return Promise.resolve(JSON.parse(req.body)); } catch (error) { return Promise.reject(new Error("invalid_json_body")); }
  }
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 8 * 1024) { reject(new Error("request_body_too_large")); req.destroy(); }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (error) { reject(new Error("invalid_json_body")); }
    });
    req.on("error", reject);
  });
}

module.exports = async function handler(req, res) {
  res.setHeader("Allow", "POST, OPTIONS");
  if (handleCors(req, res, ["POST", "OPTIONS"])) return;
  if (req.method !== "POST") return sendJson(res, 405, { error: "method_not_allowed" });

  let body;
  try {
    body = await parseBody(req);
  } catch (error) {
    return sendJson(res, 400, { error: "invalid_request_body" });
  }

  const action = String(body.action || "");
  try {
    if (action === "send") {
      const email = normalizeEmail(body.email);
      if (!isEmail(email)) return sendJson(res, 400, { error: "valid_email_required", message: "Enter a valid email." });
      const result = await sendSignInCode(email);
      // Rate limits are reported; whether the address holds a pass is not.
      if (result.reason === "rate_limited" || result.reason === "daily_cap") {
        return sendJson(res, 429, { error: result.reason, message: ERROR_MESSAGES[result.reason] });
      }
      return sendJson(res, 200, { ok: true, codeRequested: true, email: maskEmail(email), message: SENT_MESSAGE });
    }

    if (action === "verify") {
      const result = await verifySignInCode(body.email, body.code);
      if (!result.ok) return sendJson(res, 400, { error: result.error, message: ERROR_MESSAGES[result.error] || "Sign-in failed." });
      return sendJson(res, 200, { ok: true, sessionToken: result.token, email: maskEmail(result.email) });
    }

    if (action === "sign-out") {
      await endSession(readSessionToken(req, body)).catch(() => {});
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 400, { error: "unknown_action" });
  } catch (error) {
    console.error("Trap Pass sign-in failed:", error.message, error.status || "");
    const known = ERROR_MESSAGES[error.message];
    return sendJson(res, known ? 503 : 500, { error: known ? error.message : "sign_in_failed", message: known || "Sign-in is unavailable right now." });
  }
};
