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
- "animal": Hebrew names of animals, birds, fish, insects, or wildlife.
- "furniture": Hebrew names of furniture or home appliances.
- "compliment": Clear Hebrew compliments or praise.
- "insult": Unambiguous Hebrew insults or derogatory name-calling ONLY.
- "pronoun": Hebrew personal, possessive, demonstrative, or interrogative pronouns.
- "none": Everything else, including any non-Hebrew word.

Rules:
- When uncertain, ALWAYS choose "none".
- Return items in the exact order they appear in the input.`;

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
  const maxBytes = 64 * 1024;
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
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 300) {
      sendJson(res, 400, { error: 'Provide a non-empty text string up to 300 characters.' });
      return;
    }

    if (!HEBREW_CHAR_RE.test(text) || countHebrewLetters(text) < 2) {
      sendJson(res, 200, { items: [{ word: text, category: 'none' }] });
      return;
    }

    const apiKey = getServerApiKey();
    if (!apiKey) {
      sendJson(res, 500, {
        error:
          'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Vercel Project Settings > Environment Variables and redeploy.',
      });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Classify the spoken words in order: "${text}"`,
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
                  word: { type: Type.STRING },
                  category: {
                    type: Type.STRING,
                    enum: ['animal', 'furniture', 'compliment', 'insult', 'pronoun', 'none'],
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

    const parsed = JSON.parse((response.text ?? '{"items":[]}').trim()) as {
      items?: Array<{ word?: unknown; category?: unknown }>;
    };
    const results: ClassifiedToken[] = [];
    for (const item of Array.isArray(parsed.items) ? parsed.items : []) {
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

    sendJson(res, 200, { items: results });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { error: msg || 'Failed to classify words.' });
  }
}
