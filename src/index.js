const DEFAULT_API_BASE = "https://background-remover.org/api/v2/remove-background";
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const UPSTREAM_TIMEOUT_MS = 30000;

const USER_ERRORS = {
  one_file_required: "Please upload a valid JPG, PNG or WebP image.",
  invalid_image: "We could not read that image. Try a different JPG, PNG or WebP file.",
  unsupported_format: "That file format is not supported. Use JPG, PNG or WebP.",
  file_too_large: "That image is too large. Please choose a file under 10 MB.",
  invalid_api_key: "The processing service is temporarily unavailable. Please try again later.",
  quota_exceeded: "The service is busy right now. Please wait a moment and try again.",
  rate_limited: "Too many requests. Please wait a moment and try again.",
  service_unavailable: "The processing service is temporarily unavailable. Please try again later.",
};

function json(payload, status) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function mapUpstreamError(code) {
  return USER_ERRORS[code] || "We could not remove the background. Please try again.";
}

async function handleRemoveBackground(request, env, requestUrl) {
  const apiKey = env.IMAGE_BACKGROUND_REMOVER_API_KEY;
  const apiBase = env.IMAGE_BACKGROUND_REMOVER_BASE_URL || DEFAULT_API_BASE;

  if (!apiKey) {
    return json({ error: "Service is not configured. Please try again later." }, 503);
  }

  // Same-origin guard: keep the API proxy for this site's visitors only.
  const origin = request.headers.get("Origin");
  if (origin) {
    let originHost;
    try {
      originHost = new URL(origin).host;
    } catch {
      return json({ error: "Invalid request origin." }, 403);
    }
    if (originHost !== requestUrl.host) {
      return json({ error: "Invalid request origin." }, 403);
    }
  }

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    return json({ error: "Please upload an image as a form request." }, 400);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "We could not read the uploaded file." }, 400);
  }

  const file = form.get("file");
  if (!file || typeof file === "string" || file.size === 0) {
    return json({ error: "Please choose an image to upload." }, 400);
  }
  if (file.size > MAX_FILE_SIZE) {
    return json({ error: "That image is too large. Please choose a file under 10 MB." }, 413);
  }
  if (file.type && !ALLOWED_TYPES.has(file.type)) {
    return json({ error: "Only JPG, PNG and WebP images are supported." }, 415);
  }

  const upstreamForm = new FormData();
  upstreamForm.append("file", file, file.name || "image.png");

  let upstream;
  try {
    upstream = await fetch(apiBase, {
      method: "POST",
      headers: { "X-API-Key": apiKey },
      body: upstreamForm,
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    const timedOut = err && (err.name === "TimeoutError" || err.name === "AbortError");
    return json(
      {
        error: timedOut
          ? "Processing took too long. Please try a smaller image."
          : "The processing service is temporarily unavailable. Please try again later.",
      },
      timedOut ? 504 : 502
    );
  }

  if (upstream.ok) {
    const upstreamType = upstream.headers.get("Content-Type") || "";
    if (!upstreamType.toLowerCase().includes("image/png")) {
      return json({ error: "The processing service returned an unexpected result." }, 502);
    }
    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  let code = "";
  let retryAfter = 0;
  try {
    const payload = await upstream.json();
    code = typeof payload.error === "string" ? payload.error : "";
    retryAfter = Number(payload.retryAfter) || 0;
  } catch {
    // Non-JSON upstream error: fall through to the generic message.
  }

  const status = code === "one_file_required" || code === "invalid_image" || code === "unsupported_format"
    ? 400
    : code === "quota_exceeded" || code === "rate_limited"
      ? 429
      : upstream.status >= 500 ? 502 : 400;

  return json({ error: mapUpstreamError(code), retryAfter }, status);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/remove-background") {
      if (request.method !== "POST") {
        return json({ error: "Method not allowed." }, 405);
      }
      return handleRemoveBackground(request, env, url);
    }

    if (url.pathname.startsWith("/api/")) {
      return json({ error: "Not found." }, 404);
    }

    return env.ASSETS.fetch(request);
  },
};
