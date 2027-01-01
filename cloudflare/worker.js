const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400"
};

function jsonResponse(body, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      ...CORS_HEADERS,
      "Cache-Control": "no-store"
    }
  });
}

const EXTRACTION_PROMPT = `You extract player display names from a Reclub pickleball event roster (screenshots or event page text).
Rules:
1. Extract ONLY the human participant display names / nicknames from the Confirmed / Going list.
2. Ignore Waitlist players unless explicitly requested, and ignore all UI labels: "Confirmed", "Waitlist", "Participants", "Going", "Host", "Admin", "Organizer", "Paid", "Unpaid", "Request", "Chat", "Share", skill/DUPR numbers like "2.44" or "3.00", @usernames/handles beneath display names, dates, times, phone status bar icons, and court names.
3. Deduplicate names if multiple overlapping screenshots are provided.
4. Return ONLY valid JSON in this exact shape: {"names": ["Player 1", "Player 2"]}`;

function parseNamesFromJsonText(raw) {
  if (raw && typeof raw === "object") {
    const arr = Array.isArray(raw) ? raw : Array.isArray(raw.names) ? raw.names : [];
    return cleanNameList(arr);
  }
  const cleaned = String(raw ?? "").trim();
  const match = cleaned.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.names) ? parsed.names : [];
    return cleanNameList(arr);
  } catch {
    return [];
  }
}

function cleanNameList(arr) {
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    if (typeof item !== "string") continue;
    const name = item.trim().replace(/^\d+[\.\)\-\s]+/, "").trim();
    if (name.length < 2 || name.length > 40) continue;
    const key = name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(name);
    }
  }
  return out;
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(req.url);
    if (url.pathname === "/" || url.pathname === "/api/health") {
      return jsonResponse({ ok: true, service: "pickle-stack-api", runtime: "cloudflare-workers" });
    }

    if (url.pathname !== "/api/parse-reclub") {
      return jsonResponse({ error: "Not found" }, 404);
    }

    if (req.method !== "POST") {
      return jsonResponse({ error: "Method not allowed" }, 405);
    }

    let body;
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON request body" }, 400);
    }

    const waitlistRule = body.includeWaitlist
      ? "\nNote: The user requested to INCLUDE waitlist players too."
      : "\nNote: Do NOT include players under a Waitlist section.";

    try {
      if (!env.AI) {
        return jsonResponse({ error: "FALLBACK_LOCAL_OCR" }, 503);
      }

      if (Array.isArray(body.images) && body.images.length > 0) {
        if (body.images.length > 6) {
          return jsonResponse({ error: "Please upload at most 6 screenshots at once." }, 400);
        }

        const combinedNames = [];
        for (const img of body.images) {
          const mimeType = img.mimeType || "image/jpeg";
          const dataUrl = img.base64?.startsWith("data:")
            ? img.base64
            : `data:${mimeType};base64,${img.base64}`;
          const aiRes = await env.AI.run("@cf/meta/llama-3.2-11b-vision-instruct", {
            messages: [
              { role: "system", content: EXTRACTION_PROMPT + waitlistRule },
              { role: "user", content: "Extract all confirmed participant display names from this Reclub screenshot as JSON." }
            ],
            image: dataUrl,
            max_tokens: 700,
            temperature: 0.1
          });
          combinedNames.push(...parseNamesFromJsonText(aiRes?.response ?? aiRes));
        }

        return jsonResponse({ names: cleanNameList(combinedNames), source: "ai_vision" });
      }

      if (typeof body.reclubUrl === "string" && body.reclubUrl.trim()) {
        let parsedUrl;
        try {
          parsedUrl = new URL(body.reclubUrl.trim());
        } catch {
          return jsonResponse({ error: "Please enter a valid https://reclub.co/... link." }, 400);
        }
        if (!/(^|\.)reclub\.co$/i.test(parsedUrl.hostname)) {
          return jsonResponse({ error: "Only reclub.co links are supported." }, 400);
        }

        const pageRes = await fetch(parsedUrl.toString(), {
          headers: {
            "User-Agent": "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
            Accept: "text/html,application/xhtml+xml"
          }
        });
        if (!pageRes.ok) {
          return jsonResponse(
            { error: `Could not open that Reclub link (HTTP ${pageRes.status}). Try uploading a screenshot instead!` },
            422
          );
        }

        const html = await pageRes.text();
        const nextDataMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
        const strippedText = html
          .replace(/<script[\s\S]*?<\/script>/gi, " ")
          .replace(/<style[\s\S]*?<\/style>/gi, " ")
          .replace(/<[^>]+>/g, "\n")
          .replace(/[ \t]+/g, " ")
          .replace(/\n{2,}/g, "\n")
          .trim();

        const combinedPayload = nextDataMatch
          ? `NEXT_DATA_JSON:\n${nextDataMatch[1].slice(0, 14000)}\n\nVISIBLE_TEXT:\n${strippedText.slice(0, 6000)}`
          : strippedText.slice(0, 18000);

        if (combinedPayload.length < 40) {
          return jsonResponse(
            { error: "Reclub loaded this meet dynamically behind app login. Use Screenshot or Paste List instead!" },
            422
          );
        }

        const aiRes = await env.AI.run("@cf/meta/llama-3.1-8b-instruct", {
          messages: [
            { role: "system", content: EXTRACTION_PROMPT + waitlistRule },
            { role: "user", content: `Event page content:\n${combinedPayload}` }
          ],
          max_tokens: 700,
          temperature: 0.1
        });
        const names = parseNamesFromJsonText(aiRes?.response ?? aiRes);

        if (names.length === 0) {
          return jsonResponse(
            {
              error:
                "Reclub hides participant names on this link unless logged into the app. Take a quick screenshot of the Confirmed tab in Reclub and upload it in the Screenshot tab!"
            },
            422
          );
        }

        return jsonResponse({ names, source: "reclub_url" });
      }

      return jsonResponse({ error: "Provide screenshot image(s) or a Reclub URL." }, 400);
    } catch (err) {
      console.error(JSON.stringify({ level: "error", service: "pickle-stack-api", message: String(err) }));
      return jsonResponse({ error: "FALLBACK_LOCAL_OCR", detail: String(err) }, 503);
    }
  }
};
