import type { Config, Context } from "@netlify/functions";
import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";

let cachedGeminiModel: string | null = null;
let cachedOpenAIModel: string | null = null;

async function discoverVisionModels(): Promise<{ gemini: string | null; openai: string | null }> {
  if (cachedGeminiModel || cachedOpenAIModel) {
    return { gemini: cachedGeminiModel, openai: cachedOpenAIModel };
  }

  try {
    const res = await fetch("https://api.netlify.com/api/v1/ai-gateway/providers/detailed", {
      headers: { Accept: "application/json", "User-Agent": "PickleStack-NetlifyFunction/2.1" }
    });
    if (res.ok) {
      const data = await res.json();
      const providers = data?.providers || {};

      const geminiModels = Object.keys(providers?.gemini?.models || providers?.google?.models || {});
      if (geminiModels.length > 0) {
        cachedGeminiModel =
          geminiModels.find((m) => m.includes("flash") && !m.includes("image") && !m.includes("tts")) ||
          geminiModels[0];
      }

      const openaiModels = Object.keys(providers?.openai?.models || {});
      if (openaiModels.length > 0) {
        cachedOpenAIModel =
          openaiModels.find((m) => m.includes("mini") || m.includes("4o") || m.includes("gpt-5") || m.includes("gpt-6")) ||
          openaiModels[0];
      }
    }
  } catch {
    // Fallback to SDK model list below
  }

  if (!cachedGeminiModel && (Netlify.env.get("GOOGLE_GEMINI_BASE_URL") || Netlify.env.get("GEMINI_API_KEY"))) {
    try {
      const genAI = new GoogleGenAI({});
      const pager = await genAI.models.list();
      for await (const m of pager) {
        const name = (m.name || "").replace(/^models\//, "");
        if (name.includes("gemini") && name.includes("flash") && !name.includes("tts") && !name.includes("image")) {
          cachedGeminiModel = name;
          break;
        }
      }
    } catch {
      // Ignore
    }
  }

  if (!cachedOpenAIModel && (Netlify.env.get("OPENAI_BASE_URL") || Netlify.env.get("OPENAI_API_KEY"))) {
    try {
      const openai = new OpenAI();
      const list = await openai.models.list();
      const found = list.data.find((m) => /gpt-(4o|5|6)/i.test(m.id) && !/audio|realtime|tts|image/i.test(m.id));
      if (found) cachedOpenAIModel = found.id;
    } catch {
      // Ignore
    }
  }

  return { gemini: cachedGeminiModel, openai: cachedOpenAIModel };
}

function parseNamesFromJsonText(rawText: string): string[] {
  const cleaned = rawText.trim();
  const match = cleaned.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[0]);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.names) ? parsed.names : [];
    const seen = new Set<string>();
    const out: string[] = [];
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
  } catch {
    return [];
  }
}

const EXTRACTION_PROMPT = `You extract player display names from a Reclub pickleball event roster (screenshots or event page text).
Rules:
1. Extract ONLY the human participant display names / nicknames from the Confirmed / Going list.
2. Ignore Waitlist players unless explicitly requested, and ignore all UI labels: "Confirmed", "Waitlist", "Participants", "Going", "Host", "Admin", "Organizer", "Paid", "Unpaid", "Request", "Chat", "Share", skill/DUPR numbers like "2.44" or "3.00", @usernames/handles beneath display names, dates, times, phone status bar icons, and court names.
3. Deduplicate names if multiple overlapping screenshots are provided.
4. Return ONLY valid JSON in this exact shape: {"names": ["Player 1", "Player 2"]}`;

async function extractWithAI(params: {
  images?: Array<{ mimeType: string; base64: string }>;
  pageText?: string;
  includeWaitlist?: boolean;
}): Promise<string[]> {
  const { gemini, openai } = await discoverVisionModels();
  const waitlistRule = params.includeWaitlist
    ? "\nNote: The user requested to INCLUDE waitlist players too."
    : "\nNote: Do NOT include players under a Waitlist section.";

  // Path 1: Google Gemini via Netlify AI Gateway
  if (gemini && (Netlify.env.get("GOOGLE_GEMINI_BASE_URL") || Netlify.env.get("GEMINI_API_KEY"))) {
    const genAI = new GoogleGenAI({});
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
      { text: EXTRACTION_PROMPT + waitlistRule }
    ];

    if (params.images && params.images.length > 0) {
      for (const img of params.images) {
        parts.push({
          inlineData: {
            mimeType: img.mimeType || "image/jpeg",
            data: img.base64
          }
        });
      }
    }
    if (params.pageText) {
      parts.push({ text: `Event page content:\n${params.pageText.slice(0, 25000)}` });
    }

    const result = await genAI.models.generateContent({
      model: gemini,
      contents: [{ role: "user", parts }]
    });
    return parseNamesFromJsonText(result.text || "");
  }

  // Path 2: OpenAI via Netlify AI Gateway
  if (openai && (Netlify.env.get("OPENAI_BASE_URL") || Netlify.env.get("OPENAI_API_KEY"))) {
    const client = new OpenAI();
    const content: Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string } }
    > = [{ type: "text", text: EXTRACTION_PROMPT + waitlistRule }];

    if (params.images && params.images.length > 0) {
      for (const img of params.images) {
        content.push({
          type: "image_url",
          image_url: { url: `data:${img.mimeType || "image/jpeg"};base64,${img.base64}` }
        });
      }
    }
    if (params.pageText) {
      content.push({ type: "text", text: `Event page content:\n${params.pageText.slice(0, 25000)}` });
    }

    const completion = await client.chat.completions.create({
      model: openai,
      messages: [{ role: "user", content }]
    });
    const txt = completion.choices?.[0]?.message?.content || "";
    return parseNamesFromJsonText(txt);
  }

  throw new Error("AI_GATEWAY_UNAVAILABLE");
}

export default async (req: Request, _context: Context) => {
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  let body: {
    images?: Array<{ mimeType: string; base64: string }>;
    reclubUrl?: string;
    includeWaitlist?: boolean;
  };

  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON request body" }, { status: 400 });
  }

  try {
    // Mode A: Screenshot(s) Vision Extraction
    if (Array.isArray(body.images) && body.images.length > 0) {
      if (body.images.length > 6) {
        return Response.json({ error: "Please upload at most 6 screenshots at once." }, { status: 400 });
      }
      const names = await extractWithAI({
        images: body.images,
        includeWaitlist: Boolean(body.includeWaitlist)
      });
      return Response.json({ names, source: "ai_vision" });
    }

    // Mode B: Public Reclub Meet URL Extraction
    if (typeof body.reclubUrl === "string" && body.reclubUrl.trim()) {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(body.reclubUrl.trim());
      } catch {
        return Response.json({ error: "Please enter a valid https://reclub.co/... link." }, { status: 400 });
      }

      if (!/(^|\.)reclub\.co$/i.test(parsedUrl.hostname)) {
        return Response.json({ error: "Only reclub.co links are supported." }, { status: 400 });
      }

      const pageRes = await fetch(parsedUrl.toString(), {
        headers: {
          "User-Agent": "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36",
          Accept: "text/html,application/xhtml+xml"
        }
      });

      if (!pageRes.ok) {
        return Response.json(
          { error: `Could not open that Reclub link (HTTP ${pageRes.status}). Try uploading a screenshot instead!` },
          { status: 422 }
        );
      }

      const html = await pageRes.text();
      // Extract __NEXT_DATA__ or readable text
      const nextDataMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
      const strippedText = html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, "\n")
        .replace(/[ \t]+/g, " ")
        .replace(/\n{2,}/g, "\n")
        .trim();

      const combinedPayload = nextDataMatch
        ? `NEXT_DATA_JSON:\n${nextDataMatch[1].slice(0, 18000)}\n\nVISIBLE_TEXT:\n${strippedText.slice(0, 8000)}`
        : strippedText.slice(0, 24000);

      if (combinedPayload.length < 40) {
        return Response.json(
          { error: "Reclub loaded this meet dynamically behind app login. Use Screenshot or Paste List instead!" },
          { status: 422 }
        );
      }

      const names = await extractWithAI({
        pageText: combinedPayload,
        includeWaitlist: Boolean(body.includeWaitlist)
      });

      if (names.length === 0) {
        return Response.json(
          {
            error:
              "Reclub hides participant names on this link unless logged into the app. Take a quick screenshot of the Confirmed tab in Reclub and upload it in the Screenshot tab!"
          },
          { status: 422 }
        );
      }

      return Response.json({ names, source: "reclub_url" });
    }

    return Response.json({ error: "Provide screenshot image(s) or a Reclub URL." }, { status: 400 });
  } catch (err) {
    const msg = String(err);
    if (msg.includes("AI_GATEWAY_UNAVAILABLE")) {
      return Response.json({ error: "FALLBACK_LOCAL_OCR" }, { status: 503 });
    }
    return Response.json({ error: "Could not parse automatically — falling back to local OCR.", detail: msg }, { status: 500 });
  }
};

export const config: Config = {
  path: "/api/parse-reclub",
  method: "POST"
};
