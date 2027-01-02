/*
 * Receives the contact form of https://andruschow.de (docs/contact.js) and
 * sends it on by email. GitHub Pages only serves files, so this runs as a
 * Cloudflare Worker. Nothing is stored. Settings are in wrangler.jsonc.
 */
const MAX_BODY_BYTES = 32 * 1024;
const LIMITS = { name: 100, email: 254, message: 5000 };
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    if (!origin || !env.ALLOWED_ORIGINS.split(",").includes(origin))
      return new Response("Forbidden", { status: 403 });

    const cors = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const [status, error] = await handle(request, env, new URL(origin).hostname);
    return Response.json(error ? { error } : { ok: true }, { status, headers: cors });
  },
};

// Returns [HTTP status, error code]. The texts for the codes are in docs/contact.js.
async function handle(request, env, hostname) {
  if (request.method !== "POST") return [405, "method"];

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  if (!(await env.RATE_LIMITER.limit({ key: ip })).success) return [429, "rate_limit"];

  if (Number(request.headers.get("Content-Length")) > MAX_BODY_BYTES) return [413, "invalid"];
  let body;
  try {
    const raw = await request.arrayBuffer();
    if (raw.byteLength > MAX_BODY_BYTES) return [413, "invalid"];
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return [400, "invalid"];
  }

  const text = (key) => (typeof body?.[key] === "string" ? body[key].trim() : "");
  // No control characters: both end up in the headers of the email.
  const name = text("name").replace(/\p{Cc}+/gu, " ");
  const email = text("email");
  const message = text("message");
  if (
    !name || name.length > LIMITS.name ||
    !message || message.length > LIMITS.message ||
    email.length > LIMITS.email || !/^[^\s@<>,;:"()]+@[^\s@<>,;:"()]+\.[^\s@<>,;:"()]+$/.test(email)
  )
    return [400, "invalid"];

  try {
    if (!(await isHuman(text("token"), ip, hostname, env))) return [403, "verification"];
  } catch (error) {
    console.error("Turnstile check failed:", error.message);
    return [502, "unavailable"];
  }

  try {
    await env.EMAIL.send({
      to: env.MAIL_TO,
      from: { email: env.MAIL_FROM, name: "andruschow.de contact form" },
      replyTo: email, // so that "Reply" answers the visitor
      subject: `Contact form: ${name}`,
      text: `Name: ${name}\nEmail: ${email}\n\n${message}\n`,
    });
  } catch (error) {
    console.error("Sending failed:", error.code, error.message);
    return [502, "unavailable"];
  }
  return [200];
}

async function isHuman(token, ip, hostname, env) {
  if (!token || token.length > 2048) return false;
  const response = await fetch(SITEVERIFY, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json();
  if (!result.success) {
    const codes = result["error-codes"] || [];
    // Our mistake or Cloudflare's, not the visitor's.
    if (codes.some((code) => /secret|internal-error/.test(code))) throw new Error(codes.join(", "));
    return false;
  }
  // Only Turnstile's public test secret (.dev.vars) gives this, a real one never does.
  if (result.metadata?.result_with_testing_key) return true;
  return result.hostname === hostname && result.action === "contact";
}
