// Homepage vote for the new soundtrack song. Poll settings live in data/song-vote.json.
// Storage: supabase/patches/2026-12-22_song_votes.sql (private table, server key only).
const crypto = require("crypto");
const { handleCors } = require("./_utils/cors");
const poll = require("../data/song-vote.json");

// New ballots allowed from one network. Generous, because phones and households share addresses.
const NETWORK_LIMIT = 10;
const TOKEN = /^[0-9a-f]{32}$/;

function config() {
  const env = (name) => String(process.env[name] || "").trim();
  const url = env("SUPABASE_URL") || env("TRAP_HOUSE_SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY") || env("SUPABASE_SECRET_KEY")
    || env("TRAP_HOUSE_SUPABASE_SERVICE_ROLE_KEY") || env("TRAP_HOUSE_SUPABASE_SECRET_KEY");
  if (!url || !key) throw new Error("supabase_not_configured");
  return { url: url.replace(/\/+$/, ""), key };
}

async function rpc(name, args) {
  const { url, key } = config();
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(args)
  });
  if (!response.ok) throw new Error(`supabase_${response.status}`);
  return response.json();
}

function hash(kind, value) {
  return crypto.createHmac("sha256", `song-vote:${config().key}`).update(`${poll.id}:${kind}:${value}`).digest("hex");
}

function network(req) {
  const ip = String(req.headers["x-real-ip"] || String(req.headers["x-forwarded-for"] || "").split(",")[0] || "unknown").trim().toLowerCase();
  if (!ip.includes(":") || ip.includes(".")) return ip;
  // One IPv6 household gets a whole /64, so compare only the first four groups.
  const [head, tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return full.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, "")).join(":");
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  let raw = typeof req.body === "string" ? req.body : "";
  if (!raw) for await (const chunk of req) { raw += chunk; if (raw.length > 2048) throw new Error("too_large"); }
  return raw ? JSON.parse(raw) : {};
}

function isOpen() {
  return Boolean(poll.enabled) && !poll.winner && !(poll.closesAt && Date.now() >= Date.parse(poll.closesAt));
}

// Totals are shown only to people who have voted, or to everyone once voting is over.
async function status(voter) {
  const row = await rpc("song_vote_status", { p_poll: poll.id, p_voter: hash("voter", voter) });
  const choice = row?.choice || null;
  const open = isOpen();
  const out = { open, choice };
  if (choice || !open) out.counts = Object.fromEntries(poll.versions.map((v) => [v.id, Number(row?.counts?.[v.id]) || 0]));
  return out;
}

module.exports = async function handler(req, res) {
  res.setHeader("Allow", "POST, OPTIONS");
  if (handleCors(req, res, ["POST", "OPTIONS"])) return;
  if (req.method !== "POST") return sendJson(res, 405, { error: "method_not_allowed" });
  let body;
  try { body = await readBody(req); } catch (error) { return sendJson(res, 400, { error: "invalid_request_body" }); }

  const voter = String(body?.voter || "");
  if (!TOKEN.test(voter)) return sendJson(res, 400, { error: "invalid_voter" });
  try {
    if (body.action === "status") return sendJson(res, 200, await status(voter));
    if (body.action !== "vote") return sendJson(res, 400, { error: "unknown_action" });
    if (!isOpen()) return sendJson(res, 409, { error: "closed", message: "Voting has closed." });
    if (!poll.versions.some((v) => v.id === body.choice)) return sendJson(res, 400, { error: "unknown_choice" });
    const result = await rpc("cast_song_vote", {
      p_poll: poll.id, p_voter: hash("voter", voter), p_network: hash("network", network(req)),
      p_choice: body.choice, p_network_limit: NETWORK_LIMIT
    });
    if (result === "network_limit") {
      return sendJson(res, 429, { error: "network_limit", message: "This network has used all its votes. Try from another connection." });
    }
    return sendJson(res, 200, { result, ...(await status(voter)) });
  } catch (error) {
    console.error("Song vote failed:", error.message);
    return sendJson(res, 503, { error: "unavailable", message: "Voting isn't working right now. Try again in a minute." });
  }
};
