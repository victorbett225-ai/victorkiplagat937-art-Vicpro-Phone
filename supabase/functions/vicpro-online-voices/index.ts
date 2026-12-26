import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import WebSocket from "npm:ws@8.18.3";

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

let edgeVoiceCache: any[] = [];
let edgeVoiceCacheAt = 0;
let googleVoiceCache: any[] = [];
let googleVoiceCacheAt = 0;
let azureVoiceCache: any[] = [];
let azureVoiceCacheAt = 0;

// Microsoft's live voice list remains on the legacy HTTP endpoint. Speech
// synthesis now uses the api.msedgeservices.com WebSocket endpoint.
const EDGE_TTS_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
const EDGE_TTS_VERSION = "143.0.3650.75";
const EDGE_TTS_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0";
const EDGE_VOICE_LIST_URL =
  "https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/voices/list?trustedclienttoken=" +
  EDGE_TTS_TOKEN;
const EDGE_SPEECH_SOCKET_URL =
  "wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1";
const EDGE_OUTPUT_FORMAT = "audio-24khz-96kbitrate-mono-mp3";
const EDGE_COPYRIGHT = "Copyright (C) Microsoft Corporation. All rights reserved.";

const SWAP_FIRST = { word: 0xEF0569FB, sum: 0x76F50F34, product: 0xC3EFEA97 };
const SWAP_SECOND = { word: 0xC31713DB, sum: 0x1881CE3C, product: 0x35BD1EC9 };
const MIX_FIRST = [0xCF98B111, 0x87085B9F, 0x12CEB96D, 0x257E1D83];
const MIX_SECOND = [0xA27416F5, 0xD38396FF, 0x7C932B89, 0xBFA49F69];

function upperHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function swapHalves(value: number) {
  return ((value << 16) | (value >>> 16)) >>> 0;
}

function swapTerm(word: number, key: number, multipliers: { word: number; sum: number; product: number }) {
  const sum = Math.imul(word, key) + Math.imul(swapHalves(word), multipliers.word);
  const product = Math.imul(swapHalves(sum), multipliers.sum) >>> 0;
  return (Math.imul(swapHalves(product), multipliers.product) + product) >>> 0;
}

function swapAndMultiply(value: number, multipliers: number[]) {
  for (const multiplier of multipliers) {
    value = Math.imul(swapHalves(value), multiplier) >>> 0;
  }
  return value;
}

function cs64Checksum(message: Uint8Array, digest: Uint8Array) {
  const digestView = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  const firstKey = (digestView.getUint32(0, true) | 1) >>> 0;
  const secondKey = (digestView.getUint32(4, true) | 1) >>> 0;
  const padded = new Uint8Array(Math.ceil(message.length / 8) * 8);
  padded.set(message);
  const words = new DataView(padded.buffer);
  let swapSum = 0;
  let lastSwap = 0;
  let mix = 0;
  let mixSum = 0;

  for (let offset = 0; offset < padded.length; offset += 8) {
    const firstWord = words.getUint32(offset, true);
    const secondWord = words.getUint32(offset + 4, true);
    const firstSwap = swapTerm(firstWord, firstKey, SWAP_FIRST);
    lastSwap = swapTerm(secondWord, secondKey, SWAP_SECOND);
    swapSum = (swapSum + firstSwap + lastSwap) >>> 0;
    mix = swapAndMultiply(Math.imul(mix + firstWord, firstKey), MIX_FIRST);
    mixSum = (mixSum + mix) >>> 0;
    mix = swapAndMultiply(Math.imul(mix + secondWord, secondKey), MIX_SECOND);
    mixSum = (mixSum + mix) >>> 0;
  }

  const checksum = new Uint8Array(8);
  const view = new DataView(checksum.buffer);
  view.setUint32(0, lastSwap ^ mix, true);
  view.setUint32(4, swapSum ^ mixSum, true);
  return checksum;
}

async function generateSecMsGec() {
  const windowsEpochOffset = 11644473600;
  const seconds = Math.floor(Date.now() / 1000) + windowsEpochOffset;
  const roundedSeconds = seconds - (seconds % 300);
  const windowsTicks = roundedSeconds * 10000000;
  const message = new TextEncoder().encode(EDGE_COPYRIGHT + String(windowsTicks) + EDGE_TTS_TOKEN);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", message));
  return upperHex(cs64Checksum(message, digest)) + "-" + upperHex(digest);
}

function randomHex(byteCount = 16) {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

async function loadEdgeVoices() {
  if (edgeVoiceCache.length && Date.now() - edgeVoiceCacheAt < 30 * 60 * 1000) return edgeVoiceCache;
  const response = await fetch(EDGE_VOICE_LIST_URL, {
    headers: {
      "User-Agent": EDGE_TTS_USER_AGENT,
      "Accept": "*/*",
      "Accept-Language": "en-US,en;q=0.9",
      "Cache-Control": "no-cache",
    },
  });
  if (!response.ok) throw new Error("Microsoft's online voice catalogue returned HTTP " + response.status + ".");
  const result = await response.json();
  if (!Array.isArray(result) || !result.length) throw new Error("The Microsoft online voice service returned an empty catalogue.");
  edgeVoiceCache = result;
  edgeVoiceCacheAt = Date.now();
  return edgeVoiceCache;
}

async function synthesizeMicrosoftSpeech(text: string, voiceId: string): Promise<Uint8Array> {
  const secMsGec = await generateSecMsGec();
  const connectionId = randomHex(16).toLowerCase();
  const params = new URLSearchParams({
    "Ocp-Apim-Subscription-Key": EDGE_TTS_TOKEN,
    "Sec-MS-GEC": secMsGec,
    "Sec-MS-GEC-Version": "2-" + EDGE_TTS_VERSION,
    "ConnectionId": connectionId,
  });
  const socketUrl = EDGE_SPEECH_SOCKET_URL + "?" + params.toString();
  const locale = voiceId.match(/^[a-z]{2,}-[A-Z]{2}/)?.[0] || "en-US";
  const safeText = text
    .replace(/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
  const timestamp = new Date().toString();
  const requestId = randomHex(16).toLowerCase();
  const socketHeaders = {
    "User-Agent": EDGE_TTS_USER_AGENT,
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip, deflate, br",
    "Origin": "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
    "Pragma": "no-cache",
    "Cache-Control": "no-cache",
    "Cookie": "muid=" + randomHex(16) + ";",
  };

  return await new Promise<Uint8Array>((resolve, reject) => {
    const socket = new WebSocket(socketUrl, {
      headers: socketHeaders,
      handshakeTimeout: 15000,
      perMessageDeflate: false,
      maxPayload: 16 * 1024 * 1024,
    });
    const chunks: Uint8Array[] = [];
    const decoder = new TextDecoder();
    let totalBytes = 0;
    let settled = false;
    let turnEnded = false;
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    let synthesisTimer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (connectTimer) clearTimeout(connectTimer);
      if (synthesisTimer) clearTimeout(synthesisTimer);
      socket.removeAllListeners();
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        try { socket.close(1000, "Speech request complete"); } catch { /* already closed */ }
      }
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const succeed = () => {
      if (settled) return;
      if (!totalBytes) {
        fail(new Error("Microsoft Edge TTS finished without returning audio data."));
        return;
      }
      settled = true;
      const audio = new Uint8Array(totalBytes);
      let offset = 0;
      for (const chunk of chunks) {
        audio.set(chunk, offset);
        offset += chunk.length;
      }
      cleanup();
      resolve(audio);
    };
    const appendAudio = (raw: any) => {
      let bytes: Uint8Array;
      if (raw instanceof Uint8Array) {
        bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
      } else if (raw instanceof ArrayBuffer) {
        bytes = new Uint8Array(raw);
      } else if (Array.isArray(raw)) {
        const parts = raw.map((part: any) => part instanceof Uint8Array
          ? new Uint8Array(part.buffer, part.byteOffset, part.byteLength)
          : new Uint8Array(part));
        const length = parts.reduce((sum: number, part: Uint8Array) => sum + part.length, 0);
        bytes = new Uint8Array(length);
        let cursor = 0;
        for (const part of parts) { bytes.set(part, cursor); cursor += part.length; }
      } else {
        bytes = new Uint8Array(raw);
      }
      if (bytes.length < 2) return;
      const headerLength = (bytes[0] << 8) | bytes[1];
      if (headerLength < 1 || headerLength + 2 > bytes.length) return;
      const headerText = decoder.decode(bytes.subarray(2, headerLength + 2));
      const path = headerText.match(/^Path:\\s*([^\\r\\n]+)/im)?.[1]?.trim().toLowerCase();
      const contentType = headerText.match(/^Content-Type:\\s*([^\\r\\n]+)/im)?.[1]?.trim().toLowerCase();
      if (path !== "audio" || (contentType && contentType !== "audio/mpeg")) return;
      const payload = bytes.slice(headerLength + 2);
      if (!payload.length) return;
      totalBytes += payload.length;
      if (totalBytes > 12 * 1024 * 1024) throw new Error("The generated voice audio exceeded the allowed size.");
      chunks.push(payload);
    };
    const handleTextMessage = (message: string) => {
      const separator = message.indexOf("\\r\\n\\r\\n");
      const headerText = separator >= 0 ? message.slice(0, separator) : message;
      const headers = new Map<string, string>();
      for (const line of headerText.split("\\r\\n")) {
        const colon = line.indexOf(":");
        if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
      }
      const path = (headers.get("path") || "").toLowerCase();
      if (path === "response") {
        const status = headers.get("status");
        if (status && status !== "200") throw new Error("Microsoft Edge TTS returned status " + status + ".");
      }
      if (path === "turn.end") {
        turnEnded = true;
        succeed();
      }
    };
    const sendFrame = (frame: string) => new Promise<void>((sendResolve, sendReject) => {
      socket.send(frame, (error?: Error) => error ? sendReject(error) : sendResolve());
    });

    connectTimer = setTimeout(() => fail(new Error("Microsoft Edge TTS connection timed out after 15 seconds.")), 15000);
    socket.on("open", () => {
      if (connectTimer) clearTimeout(connectTimer);
      synthesisTimer = setTimeout(() => fail(new Error("Microsoft Edge TTS did not finish generating audio within 75 seconds.")), 75000);
      void (async () => {
        try {
          const config = {
            context: {
              synthesis: {
                audio: {
                  metadataoptions: {
                    sentenceBoundaryEnabled: "false",
                    wordBoundaryEnabled: "false",
                  },
                  outputFormat: EDGE_OUTPUT_FORMAT,
                },
              },
            },
          };
          await sendFrame(
            "X-Timestamp:" + timestamp +
            "\\r\\nContent-Type:application/json; charset=utf-8\\r\\nPath:speech.config\\r\\n\\r\\n" +
            JSON.stringify(config) + "\\r\\n"
          );
          const ssml =
            '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="' +
            locale + '"><voice name="' + voiceId +
            '"><prosody pitch="+0Hz" rate="+0%" volume="+0%">' +
            safeText +
            "</prosody></voice></speak>";
          await sendFrame(
            "X-RequestId:" + requestId +
            "\\r\\nContent-Type:application/ssml+xml\\r\\nPath:ssml\\r\\n\\r\\n" +
            ssml
          );
        } catch (error) {
          fail(error instanceof Error ? error : new Error("Could not send the Microsoft speech request."));
        }
      })();
    });
    socket.on("message", (data: any, isBinary: boolean) => {
      if (settled) return;
      try {
        if (isBinary) appendAudio(data);
        else handleTextMessage(data.toString());
      } catch (error) {
        fail(error instanceof Error ? error : new Error("Microsoft returned an invalid speech response."));
      }
    });
    socket.on("unexpected-response", (_request: any, response: any) => {
      fail(new Error("Microsoft Edge TTS rejected the WebSocket connection with HTTP " + response.statusCode + "."));
    });
    socket.on("error", (error: Error) => {
      fail(new Error("Microsoft Edge TTS connection failed: " + String(error.message || "network error").slice(0, 140)));
    });
    socket.on("close", (code: number) => {
      if (!settled && !turnEnded) fail(new Error("Microsoft Edge TTS closed the connection before completing audio (code " + code + ")."));
    });
  });
}
async function loadAzureVoices(apiKey: string, region: string) {
  if (azureVoiceCache.length && Date.now() - azureVoiceCacheAt < 30 * 60 * 1000) return azureVoiceCache;
  const endpoint = "https://" + region + ".tts.speech.microsoft.com/cognitiveservices/voices/list";
  const response = await fetch(endpoint, {
    headers: {
      "Ocp-Apim-Subscription-Key": apiKey,
      "User-Agent": "VicPro-Phone/0.6.14",
      "Accept": "application/json",
    },
  });
  if (!response.ok) throw new Error("Microsoft Azure Speech voice catalogue returned HTTP " + response.status + ".");
  const result = await response.json();
  if (!Array.isArray(result)) throw new Error("Microsoft Azure Speech returned an invalid voice catalogue.");
  azureVoiceCache = result.flatMap((voice: any) => {
    const shortName = typeof voice?.ShortName === "string" ? voice.ShortName : "";
    const locale = typeof voice?.Locale === "string" ? voice.Locale : "";
    if (!shortName || !locale) return [];
    return [{
      name: String(voice.DisplayName || voice.FriendlyName || shortName).slice(0, 180),
      shortName: shortName.slice(0, 100),
      gender: String(voice.Gender || "Unknown").slice(0, 20),
      locale: locale.slice(0, 20),
      status: "available",
      provider: "microsoft-azure",
    }];
  });
  azureVoiceCacheAt = Date.now();
  return azureVoiceCache;
}

async function synthesizeAzureSpeech(text: string, voiceId: string, apiKey: string, region: string): Promise<Uint8Array> {
  const voice = azureVoiceCache.find((item: any) => item.shortName === voiceId);
  if (!voice) throw new Error("That Microsoft Azure voice is no longer available. Refresh the voice catalogue and choose another.");
  const safeText = text
    .replace(/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  const ssml = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="' +
    voice.locale + '"><voice name="' + voiceId + '">' + safeText + "</voice></speak>";
  const endpoint = "https://" + region + ".tts.speech.microsoft.com/cognitiveservices/v1";
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Ocp-Apim-Subscription-Key": apiKey,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "audio-24khz-96kbitrate-mono-mp3",
      "User-Agent": "VicPro-Phone/0.6.14",
    },
    body: ssml,
  });
  if (!response.ok) {
    console.error("VicPro Microsoft Azure Speech synthesis failed", response.status);
    throw new Error("Microsoft Azure Speech could not generate audio (HTTP " + response.status + "). Check the Azure Speech key, region and quota.");
  }
  const audio = new Uint8Array(await response.arrayBuffer());
  if (!audio.byteLength) throw new Error("Microsoft Azure Speech returned an empty audio file.");
  if (audio.byteLength > 12 * 1024 * 1024) throw new Error("The generated voice audio exceeded the allowed size.");
  return audio;
}

async function loadGoogleVoices(apiKey: string) {
  if (googleVoiceCache.length && Date.now() - googleVoiceCacheAt < 30 * 60 * 1000) return googleVoiceCache;
  const response = await fetch("https://texttospeech.googleapis.com/v1/voices?key=" + encodeURIComponent(apiKey));
  if (!response.ok) throw new Error("Google Cloud Text-to-Speech did not return its voice catalogue.");
  const result = await response.json();
  if (!Array.isArray(result?.voices)) throw new Error("Google Cloud Text-to-Speech returned an invalid voice catalogue.");
  googleVoiceCache = result.voices.flatMap((voice: any) => {
    const name = typeof voice?.name === "string" ? voice.name : "";
    const locale = Array.isArray(voice?.languageCodes) ? String(voice.languageCodes[0] || "") : "";
    if (!name || !locale) return [];
    return [{
      name,
      shortName: name,
      gender: String(voice.ssmlGender || "Unknown"),
      locale,
      provider: "google-cloud",
      status: "available",
    }];
  });
  googleVoiceCacheAt = Date.now();
  return googleVoiceCache;
}

function audioResponse(bytes: Uint8Array) {
  return new Response(bytes, {
    status: 200,
    headers: {
      ...corsHeaders,
      "Content-Type": "audio/mpeg",
      "Content-Length": String(bytes.byteLength),
      "X-Content-Type-Options": "nosniff",
    },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return jsonResponse({ error: "Sign in to VicPro Phone before using online voices." }, 401);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (!supabaseUrl || !supabaseKey) return jsonResponse({ error: "The online voice service is not configured correctly." }, 500);

  try {
    const supabase = createClient(supabaseUrl, supabaseKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) return jsonResponse({ error: "Your VicPro sign-in has expired. Sign in again." }, 401);

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return jsonResponse({ error: "Choose an online voice action." }, 400);
    const action = body.action === "synthesize" ? "synthesize" : body.action === "voices" ? "voices" : "";
    if (!action) return jsonResponse({ error: "Unsupported online voice action." }, 400);

    const googleKey = Deno.env.get("GOOGLE_TTS_API_KEY") || "";
    const azureKey = Deno.env.get("AZURE_SPEECH_KEY") || "";
    const azureRegion = (Deno.env.get("AZURE_SPEECH_REGION") || "").trim().toLowerCase();
    const azureConfigured = Boolean(azureKey && /^[a-z0-9-]+$/.test(azureRegion));
    let azureVoices: any[] = [];
    let googleVoices: any[] = [];
    let azureWarning = "";
    let googleWarning = "";
    if (azureConfigured) {
      try {
        azureVoices = await loadAzureVoices(azureKey, azureRegion);
      } catch (error) {
        console.error("VicPro Microsoft Azure Speech catalogue unavailable", String((error as Error)?.message || "provider unavailable").slice(0, 180));
        azureWarning = "Microsoft Azure Speech voices could not be loaded. Check the Speech key and region.";
      }
    }
    if (googleKey) {
      try {
        googleVoices = await loadGoogleVoices(googleKey);
      } catch (error) {
        console.error("VicPro Google voice catalogue unavailable", String((error as Error)?.message || "provider unavailable").slice(0, 180));
        googleWarning = "Google Cloud voices could not be loaded at this time.";
      }
    }

    if (action === "voices") {
      const voices = [...azureVoices, ...googleVoices];
      return jsonResponse({
        voices,
        count: voices.length,
        microsoftAzureConfigured: azureConfigured,
        googleConfigured: Boolean(googleKey),
        azureWarning,
        googleWarning,
        setupMessage: voices.length ? "" : "To use browser-independent cloud neural voices, configure AZURE_SPEECH_KEY and AZURE_SPEECH_REGION or GOOGLE_TTS_API_KEY in the VicPro Supabase Edge Function secrets.",
      });
    }

    const text = typeof body.text === "string" ? body.text.trim() : "";
    const voiceId = typeof body.voice === "string" ? body.voice.trim() : "";
    const requestedProvider = typeof body.provider === "string" ? body.provider : "microsoft-edge";
    const provider = requestedProvider === "google-cloud" ? "google-cloud"
      : requestedProvider === "microsoft-azure" ? "microsoft-azure"
      : "microsoft-edge";
    if (!text || text.length > 3000) return jsonResponse({ error: "Enter text between 1 and 3,000 characters for online read-aloud." }, 400);
    if (!voiceId || voiceId.length > 100 || !/^[A-Za-z0-9-]+$/.test(voiceId)) return jsonResponse({ error: "Choose a valid online voice." }, 400);

    if (provider === "google-cloud") {
      if (!googleKey) return jsonResponse({ error: "Google Cloud voices are not enabled. Configure GOOGLE_TTS_API_KEY in VicPro Supabase Edge Function secrets." }, 503);
      const voice = googleVoices.find((item: any) => item.shortName === voiceId);
      if (!voice) return jsonResponse({ error: "That Google voice is no longer available. Refresh the online voice list and choose another." }, 404);
      const response = await fetch("https://texttospeech.googleapis.com/v1/text:synthesize?key=" + encodeURIComponent(googleKey), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          input: { text },
          voice: { languageCode: voice.locale, name: voice.shortName },
          audioConfig: { audioEncoding: "MP3" },
        }),
      });
      if (!response.ok) {
        console.error("VicPro Google voice synthesis failed", response.status);
        return jsonResponse({ error: "Google Cloud could not generate speech for this text. Check its API key, billing and quota, or try another voice." }, 502);
      }
      const generated = await response.json();
      if (typeof generated?.audioContent !== "string" || !generated.audioContent) {
        return jsonResponse({ error: "Google Cloud returned no audio for this request." }, 502);
      }
      const binary = atob(generated.audioContent);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
      return audioResponse(bytes);
    }

    // Older installations saved Microsoft's browser/Edge catalogue IDs. Route
    // those legacy IDs through the supported Azure REST provider when configured.
    if (!azureConfigured) {
      return jsonResponse({
        error: "Microsoft Edge's unofficial browser speech endpoint is being throttled and is no longer used by VicPro. Configure an Azure Speech key and region, or choose a Google Cloud voice, to use neural voices consistently across browsers and devices.",
      }, 503);
    }
    const audio = await synthesizeAzureSpeech(text, voiceId, azureKey, azureRegion);
    return audioResponse(audio);
  } catch (error) {
    console.error("VicPro cloud voice request failed", error);
    const detail = String((error as any)?.message || "").slice(0, 220);
    return jsonResponse({
      error: detail
        ? "The online voice service could not generate audio: " + detail
        : "The online voice service is temporarily unavailable. Refresh the voice list or try again later.",
    }, 502);
  }
});
