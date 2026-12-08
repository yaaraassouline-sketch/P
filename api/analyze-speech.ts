import type { IncomingMessage, ServerResponse } from 'node:http';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

type WordCategory =
  | 'animal'
  | 'furniture'
  | 'compliment'
  | 'insult'
  | 'pronoun'
  | 'none';

interface ClassifiedToken {
  word: string;
  category: WordCategory;
}

interface VercelRequest extends IncomingMessage {
  body?: unknown;
}

const VALID_CATEGORIES = new Set<WordCategory>([
  'animal',
  'furniture',
  'compliment',
  'insult',
  'pronoun',
  'none',
]);

function getServerApiKey(): string {
  return (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    ''
  ).trim();
}

function getClients() {
  const apiKey = getServerApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Vercel Project Settings > Environment Variables and redeploy.'
    );
  }
  const headers = { 'User-Agent': 'aistudio-build' };
  return {
    ai: new GoogleGenAI({ apiKey, httpOptions: { headers } }),
    audioAi: new GoogleGenAI({ apiKey, apiVersion: 'v1beta', httpOptions: { headers } }),
  };
}

const HEBREW_CHAR_RE = /[\u0590-\u05FF]/;
const HEBREW_LETTER_RE = /[\u05D0-\u05EA]/g;
const HEBREW_NIQQUD_RE = /[\u0591-\u05C7]/g;

function countHebrewLetters(text: string): number {
  const clean = text.replace(HEBREW_NIQQUD_RE, '');
  const matches = clean.match(HEBREW_LETTER_RE);
  return matches ? matches.length : 0;
}

const CLASSIFIER_SYSTEM_INSTRUCTION = `You are a strict, high-precision semantic classifier for Hebrew words in a voice-operated painting app.
ONLY genuine Hebrew words (written in Hebrew script) that clearly belong to one of the 5 target categories may trigger that category.
Most everyday speech, filler sounds, exclamations, greetings, verbs, prepositions, numbers, and non-Hebrew words MUST be classified as "none".

Categories:
- "animal": Hebrew names of animals, birds, fish, insects, or wildlife (e.g., כלב, חתול, אריה, פיל, ציפור, דג, סוס, נשר, זאב, ארנב, פרפר, צב, דוב, קוף, נחש, פרה).
- "furniture": Hebrew names of furniture or home appliances (e.g., כיסא, שולחן, ספה, כורסה, מיטה, ארון, מדף, מנורה, שטיח, מקרר, תנור, מיקרוגל, מכונת כביסה, מייבש, מדיח, מזגן, טלוויזיה, שואב אבק, קומקום, טוסטר).
- "compliment": Clear Hebrew compliments or praise directed at someone/something (e.g., חכם, חכמה, יפה, מדהים, מדהימה, מקסים, מקסימה, גאון, כל הכבוד, אלוף, אלופה, נהדר, נהדרת, מושלם, מושלמת, מתוק, מתוקה, מוכשר, מוכשרת).
- "insult": Unambiguous Hebrew insults or derogatory name-calling ONLY (e.g., טיפש, טיפשה, אידיוט, אידיוטית, מכוער, מכוערת, דביל, לוזר, מטומטם, מטומטמת, עלוב, אפס, חוצפן). Do NOT classify neutral words, exclamations (אוי, די, לא, אוף, איזה), filler sounds (אה, אמ, ממ), or ambiguous words as insults.
- "pronoun": Hebrew personal, possessive, demonstrative, or interrogative pronouns (e.g., אני, אתה, את, הוא, היא, אנחנו, אנו, אתם, אתן, הם, הן, שלי, שלך, שלנו, שלו, שלה, שלהם, שלהן, זה, זאת, זו, אלה, אלו, אותי, אותך, אותו, אותה, מי, מה).
- "none": Everything else — including filler sounds (אה, אממ, אוו, מממ), greetings (שלום, היי, ביי, תודה), general nouns/verbs/adjectives, and any non-Hebrew word.

Rules:
- When uncertain, ALWAYS choose "none". Never guess "insult" for unclear or noisy text.
- Keep multi-word Hebrew furniture/appliances ("מכונת כביסה", "שואב אבק") or multi-word Hebrew compliments ("כל הכבוד") together as one item.
- Return items in the exact order they appear in the input.`;

async function transcribeHebrewAudio(audioBase64: string, mimeType: string): Promise<string> {
  const { ai, audioAi } = getClients();

  const parts = [
    {
      inlineData: {
        mimeType,
        data: audioBase64,
      },
    },
    {
      text: 'Transcribe the spoken Hebrew word or short phrase accurately in Hebrew script (א-ת). If the speaker spoke in another language, transcribe in that language. Return ONLY the spoken words with no quotes or explanation. If there is only humming, breathing, or background noise with no spoken word, return exactly NONE.',
    },
  ];

  const cleanTranscript = (raw: string | undefined): string => {
    const trimmed = (raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
    if (!trimmed || trimmed.toUpperCase() === 'NONE') {
      return '';
    }
    return trimmed;
  };

  try {
    const response = await audioAi.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: { parts },
    });
    return cleanTranscript(response.text);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isModelNotFound =
      msg.includes('NOT_FOUND') || msg.includes('404') || msg.includes('is not found');
    if (!isModelNotFound) {
      throw err;
    }

    const fallbackResponse = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: { parts },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    return cleanTranscript(fallbackResponse.text);
  }
}

async function classifyUtterance(rawText: string): Promise<ClassifiedToken[]> {
  const cleaned = rawText.trim();
  if (!cleaned) return [];

  if (!HEBREW_CHAR_RE.test(cleaned) || countHebrewLetters(cleaned) < 2) {
    return [{ word: cleaned, category: 'none' }];
  }

  const { ai } = getClients();

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Classify the spoken words in order: "${cleaned}"`,
    config: {
      systemInstruction: CLASSIFIER_SYSTEM_INSTRUCTION,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                word: {
                  type: Type.STRING,
                  description: 'The spoken word or short phrase.',
                },
                category: {
                  type: Type.STRING,
                  enum: ['animal', 'furniture', 'compliment', 'insult', 'pronoun', 'none'],
                  description: 'The semantic category of the word or phrase.',
                },
              },
              required: ['word', 'category'],
            },
          },
        },
        required: ['items'],
      },
    },
  });

  const jsonStr = (response.text ?? '{"items":[]}').trim();
  let parsed: { items?: Array<{ word?: unknown; category?: unknown }> } = {};
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    return [];
  }

  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  const results: ClassifiedToken[] = [];

  for (const item of rawItems) {
    if (typeof item?.word !== 'string' || typeof item?.category !== 'string') continue;
    const tokenWord = item.word.trim();
    if (!tokenWord) continue;
    const isValidHebrewWord =
      HEBREW_CHAR_RE.test(tokenWord) && countHebrewLetters(tokenWord) >= 2;
    const cat =
      isValidHebrewWord && VALID_CATEGORIES.has(item.category as WordCategory)
        ? (item.category as WordCategory)
        : 'none';
    results.push({ word: tokenWord, category: cat });
  }

  return results;
}

function formatGeminiError(err: unknown): string {
  let msg = err instanceof Error ? err.message : String(err);
  if (msg.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(msg) as { error?: { message?: unknown }; message?: unknown };
      if (typeof parsed?.error?.message === 'string') {
        msg = parsed.error.message;
      } else if (typeof parsed?.message === 'string') {
        msg = parsed.message;
      }
    } catch {
      // Keep original message if not valid JSON
    }
  }
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
    return 'Invalid or missing Gemini API key. Please check your GEMINI_API_KEY environment variable.';
  }
  if (msg.includes('RESOURCE_EXHAUSTED')) {
    return 'Gemini API quota exceeded. Please check your quota or upgrade your key.';
  }
  return msg || 'Failed to reach Gemini transcription service.';
}

async function readJsonBody(req: VercelRequest): Promise<Record<string, unknown>> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      return JSON.parse(req.body || '{}') as Record<string, unknown>;
    }
    if (typeof req.body === 'object') {
      return req.body as Record<string, unknown>;
    }
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  const maxBytes = 2 * 1024 * 1024;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      throw new Error('Payload too large.');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

export default async function handler(req: VercelRequest, res: ServerResponse): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' });
    return;
  }

  try {
    const body = await readJsonBody(req);
    const audioBase64 = typeof body?.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const mimeType = typeof body?.mimeType === 'string' ? body.mimeType.trim() : 'audio/wav';

    if (!audioBase64 || audioBase64.length > 1_600_000) {
      sendJson(res, 400, { error: 'Invalid or oversized audio payload.' });
      return;
    }

    if (!['audio/wav', 'audio/webm', 'audio/mp3', 'audio/ogg'].includes(mimeType)) {
      sendJson(res, 400, { error: 'Unsupported audio MIME type.' });
      return;
    }

    const transcript = await transcribeHebrewAudio(audioBase64, mimeType);
    if (!transcript) {
      sendJson(res, 200, { transcript: '', items: [] });
      return;
    }

    const items = await classifyUtterance(transcript);
    sendJson(res, 200, { transcript, items });
  } catch (err) {
    sendJson(res, 500, { error: formatGeminiError(err) });
  }
}
