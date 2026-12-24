import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function splitSpeechText(text: string, maxLength = 180): string[] {
  const words = Array.from(text.trim());
  const chunks: string[] = [];
  while (words.length) {
    let end = Math.min(maxLength, words.length);
    if (end < words.length) {
      const boundary = words.lastIndexOf(" ", end - 1);
      if (boundary > 0) end = boundary;
    }
    const part = words.splice(0, end).join("").trim();
    if (part) chunks.push(part);
    while (words[0] === " ") words.shift();
  }
  return chunks;
}
function extractWavPcm(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readText = (offset: number, length: number) => String.fromCharCode(...bytes.slice(offset, offset + length));
  if (readText(0, 4) !== "RIFF" || readText(8, 4) !== "WAVE") throw new Error("Invalid WAV file.");
  let offset = 12, format = 0, channels = 0, sampleRate = 0, bitsPerSample = 0;
  let pcm: Uint8Array | null = null;
  while (offset + 8 <= bytes.length) {
    const id = readText(offset, 4), size = view.getUint32(offset + 4, true), start = offset + 8;
    if (id === "fmt " && size >= 16) {
      format = view.getUint16(start, true); channels = view.getUint16(start + 2, true);
      sampleRate = view.getUint32(start + 4, true); bitsPerSample = view.getUint16(start + 14, true);
    } else if (id === "data") pcm = bytes.slice(start, start + size);
    offset = start + size + (size % 2);
  }
  if (format !== 1 || !pcm || !channels || !sampleRate || !bitsPerSample) throw new Error("Unsupported WAV format.");
  return { channels, sampleRate, bitsPerSample, pcm };
}
function combineWavClips(parts: Uint8Array[]): Uint8Array {
  const decoded = parts.map(extractWavPcm), first = decoded[0];
  if (!first || decoded.some(item => item.channels !== first.channels || item.sampleRate !== first.sampleRate || item.bitsPerSample !== first.bitsPerSample)) throw new Error("Audio clips use different formats.");
  const dataSize = decoded.reduce((total, item) => total + item.pcm.length, 0), output = new Uint8Array(44 + dataSize), view = new DataView(output.buffer);
  const writeText = (offset: number, value: string) => { for (let i = 0; i < value.length; i++) output[offset + i] = value.charCodeAt(i); };
  writeText(0, "RIFF"); view.setUint32(4, 36 + dataSize, true); writeText(8, "WAVE"); writeText(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, first.channels, true);
  view.setUint32(24, first.sampleRate, true); const blockAlign = first.channels * first.bitsPerSample / 8;
  view.setUint32(28, first.sampleRate * blockAlign, true); view.setUint16(32, blockAlign, true); view.setUint16(34, first.bitsPerSample, true);
  writeText(36, "data"); view.setUint32(40, dataSize, true);let cursor = 44;
  for (const item of decoded) { output.set(item.pcm, cursor); cursor += item.pcm.length; }
  return output;
}
async function createSpeechResponse(body: any, groqKey: string) {
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text) return jsonResponse({ error: "There is no response text to convert to speech." }, 400);
  if (text.length > 10000) return jsonResponse({ error: "This response is too long for one MP3 export. Download TXT or PDF instead." }, 413);
  const englishVoices = ["autumn", "diana", "hannah", "austin", "daniel", "troy"];
  const arabicVoices = ["abdullah", "fahad", "sultan", "lulwa", "noura", "aisha"];
  const isArabic = /[\u0600-\u06FF]/.test(text), requestedVoice = typeof body?.voice === "string" ? body.voice.toLowerCase() : "hannah";
  const voice = isArabic ? (arabicVoices.includes(requestedVoice) ? requestedVoice : "noura") : (englishVoices.includes(requestedVoice) ? requestedVoice : "hannah");
  const model = isArabic ? "canopylabs/orpheus-arabic-saudi" : "canopylabs/orpheus-v1-english";
  const clips: Uint8Array[] = [];
  for (const chunk of splitSpeechText(text)) {
    const upstream = await fetch("https://api.groq.com/openai/v1/audio/speech", {
      method: "POST", headers: { "Authorization": "Bearer " + groqKey, "Content-Type": "application/json" },
      body: JSON.stringify({ model, input: chunk, voice, response_format: "wav" }), signal: AbortSignal.timeout(60000),
    });
    if (!upstream.ok) {
      const details = await upstream.text().catch(() => "");
      console.error("Groq speech request failed", upstream.status, details.slice(0, 300));
      return jsonResponse({ error: upstream.status === 429 ? "The speech service has reached a usage limit. Try again later." : "Groq could not generate the spoken response. Try again later." }, upstream.status === 429 ? 429 : 502);
    }
    clips.push(new Uint8Array(await upstream.arrayBuffer()));
  }
  try {
    const wav = combineWavClips(clips);
    return new Response(wav, { status: 200, headers: { ...corsHeaders, "Content-Type": "audio/wav", "Content-Disposition": "attachment; filename=vicpro-response.wav" } });
  } catch (error) { console.error("Could not combine Groq speech clips", error); return jsonResponse({ error: "The spoken response could not be assembled." }, 502); }
}
Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) {
    return jsonResponse({ error: "Sign in to VicPro Phone before using the AI assistant." }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const groqKey = (Deno.env.get("GROQ_API_KEY") || "").trim().replace(/^["\']|["\']$/g, "");
  const model = Deno.env.get("GROQ_MODEL") || "openai/gpt-oss-120b";

  if (!supabaseUrl || !supabaseKey) return jsonResponse({ error: "The assistant service is not configured correctly." }, 500);
  if (!groqKey) {
    return jsonResponse({
      code: "AI_NOT_CONFIGURED",
      error: "The VicPro AI Assistant is not configured yet. Please contact the app administrator.",
    }, 503);
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) return jsonResponse({ error: "Your VicPro sign-in has expired. Sign in again." }, 401);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return jsonResponse({ error: "Send a message to the assistant first." }, 400);
    if (body.action === "speech") return await createSpeechResponse(body, groqKey);
    if (!Array.isArray(body.messages)) return jsonResponse({ error: "Send a message to the assistant first." }, 400);

    const messages = body.messages
      .filter((item: any) => item && (item.role === "user" || item.role === "assistant") && typeof item.content === "string")
      .slice(-20)
      .map((item: any) => ({
        role: item.role,
        content: item.content.trim().slice(0, 3000),
      }))
      .filter((item: any) => item.content.length > 0);

    if (!messages.length || messages[messages.length - 1].role !== "user") {
      return jsonResponse({ error: "The latest message must be a non-empty user message." }, 400);
    }

    const generateFile = body.generateFile === true;
    const latestUserMessage = messages[messages.length - 1].content;
    const needsLiveSearch = !generateFile && /\b(latest|breaking news|today(?:'s)? news|weather|who (?:is|are) (?:the )?(?:current )?(?:president|prime minister|governor|ceo)|(?:president|prime minister|governor|ceo) of [\w -]+|current (?:president|prime minister|governor|ceo|office holder))\b/i.test(latestUserMessage);
    const kenyaDateTime = new Intl.DateTimeFormat("en-KE", { dateStyle: "full", timeStyle: "long", timeZone: "Africa/Nairobi" }).format(new Date());
    const systemPrompt = [
      "You are VicPro Assistant, the helpful conversational AI assistant inside VicPro Phone.",
      "Detect the language used in the latest user message on every request. Reply in that same language by default, even when the VicPro Phone interface is set to a different language.",
      "If the user explicitly asks for a response in another language, follow that instruction instead of the automatic language match.",
      "For messages that mix languages, reply naturally in the predominant language while respecting any explicit language request. Preserve names, identifiers, code, and quoted material accurately.",
      "Answer the exact question directly. For simple factual questions, give the answer first in one or two clear sentences. Do not tell the user how to find the answer when you can answer it yourself. Do not add generic instructions, unrelated background, or an unsolicited follow-up offer.",
      "The current date and time in Kenya is " + kenyaDateTime + ". If asked for the time or date in Kenya, state it directly using this value.",
      "For questions about current office holders, breaking news, today's news, weather, or other changing facts, use the live browser search tool when it is provided. Give a direct concise answer and do not guess when live information is unavailable.",
      "Do not claim to be a human or to have performed actions in the user's account.",
      "You cannot read VicPro chats, contacts, files, microphone, camera, or call history unless the user includes their contents in the current request.",
      "Do not ask users to paste passwords, API keys, authentication codes, or other secrets.",
      "For medical, legal, financial, or safety-sensitive topics, provide general information and encourage appropriate professional help.",
      "When uncertain, say so. Keep replies focused and easy to understand.",
      generateFile ? "The user has explicitly requested a downloadable file. Create the complete requested content as a real file artifact. Return ONLY a valid JSON object with keys reply and file. reply must be a short conversational sentence such as 'Your story is ready. Download it below.' file must be an object with fileName, format and content. Allowed formats are txt, md, csv, json, html and pdf; use the requested format when supported, otherwise use txt. Include the full finished document in file.content. Never replace the requested content with instructions about how the user could create it." : "Do not create a downloadable file unless the user explicitly asks for content to be prepared as a file or download.",
    ].join(" ");

    const upstream = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + groqKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: systemPrompt }, ...messages],
        max_completion_tokens: generateFile ? 5000 : 1200,
        ...(generateFile ? { response_format: { type: "json_object" } } : {}),
        ...(needsLiveSearch ? { reasoning_effort: "low", tool_choice: "required", tools: [{ type: "browser_search" }] } : {}),
      }),
      signal: AbortSignal.timeout(45_000),
    });

    const result = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      console.error("Groq request failed", upstream.status, result?.error?.type || result?.error?.code || "upstream error");
      if (upstream.status === 401) {
        console.error("Groq authentication failed (401). Replace GROQ_API_KEY in Supabase function secrets.");
        return jsonResponse({
          code: "GROQ_AUTH_FAILED",
          error: "Groq rejected the saved API key. Replace GROQ_API_KEY in Supabase Function Secrets with an active key from your GroqCloud account, save it, and try again.",
        }, 503);
      }
      const status = upstream.status === 429 ? 429 : 502;
      return jsonResponse({
        error: upstream.status === 429
          ? "The AI service is busy or its account has reached a usage limit. Please try again later."
          : "The VicPro AI Assistant could not complete this request. Please try again shortly.",
      }, status);
    }

    const messageContent = result?.choices?.[0]?.message?.content;
    const reply = typeof messageContent === "string"
      ? messageContent
      : Array.isArray(messageContent)
        ? messageContent.map((part: any) => typeof part?.text === "string" ? part.text : "").join("\n")
        : "";
    if (!reply.trim()) return jsonResponse({ error: "The VicPro AI Assistant returned an empty answer. Please try again." }, 502);

    if (generateFile) {
      try {
        const structured = JSON.parse(reply.trim());
        const textReply = typeof structured?.reply === "string" ? structured.reply.trim() : "Your file is ready to download.";
        const candidate = structured?.file, allowedFormats = ["txt", "md", "csv", "json", "html", "pdf"];
        let file: any = null;
        if (candidate && typeof candidate.content === "string" && candidate.content.trim()) {
          const format = allowedFormats.includes(String(candidate.format).toLowerCase()) ? String(candidate.format).toLowerCase() : "txt";
          let fileName = typeof candidate.fileName === "string" ? candidate.fileName : "vicpro-ai-file." + format;
          fileName = fileName.replace(/[\\/:*?\"<>|]/g, "-").slice(0, 100);
          if (!fileName.toLowerCase().endsWith("." + format)) fileName += "." + format;
          file = { fileName, format, content: candidate.content.slice(0, 100000) };
        }
        return jsonResponse({ reply: textReply, file });
      } catch { return jsonResponse({ reply: reply.trim(), file: null }); }
    }
    return jsonResponse({ reply: reply.trim(), file: null });
  } catch (error) {
    console.error("VicPro AI Assistant request failed", error);
    return jsonResponse({ error: "The VicPro AI Assistant could not connect to Groq. Please check your internet connection and try again." }, 502);
  }
});
