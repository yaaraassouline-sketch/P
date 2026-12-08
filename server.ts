import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  const headers = { 'User-Agent': 'aistudio-build' };
  return {
    ai: new GoogleGenAI({ apiKey, httpOptions: { headers } }),
    audioAi: new GoogleGenAI({ apiKey, apiVersion: 'v1beta', httpOptions: { headers } }),
  };
}

const singleWordCache = new Map<string, WordCategory>();
const MAX_CACHE_SIZE = 500;

function setCachedWord(key: string, category: WordCategory): void {
  if (singleWordCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = singleWordCache.keys().next().value;
    if (oldestKey !== undefined) {
      singleWordCache.delete(oldestKey);
    }
  }
  singleWordCache.set(key, category);
}

const HEBREW_CHAR_RE = /[\u0590-\u05FF]/;
const HEBREW_LETTER_RE = /[\u05D0-\u05EA]/g;
const HEBREW_NIQQUD_RE = /[\u0591-\u05C7]/g;

function normalizeHebrewToken(token: string): string {
  return token
    .replace(HEBREW_NIQQUD_RE, '')
    .replace(/^[.,!?;:"'()״׳\-–—]+|[.,!?;:"'()״׳\-–—]+$/g, '')
    .trim();
}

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

  const words = cleaned.split(/\s+/);
  if (words.length === 1) {
    const normalized = normalizeHebrewToken(words[0]);
    if (!normalized || countHebrewLetters(normalized) < 2) {
      return [{ word: words[0], category: 'none' }];
    }
    const cached = singleWordCache.get(normalized);
    if (cached) {
      return [{ word: words[0], category: cached }];
    }
  }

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

    if (!tokenWord.includes(' ')) {
      const normalized = normalizeHebrewToken(tokenWord);
      if (normalized) {
        setCachedWord(normalized, cat);
      }
    }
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
    return 'Invalid or missing Gemini API key. Please check your GEMINI_API_KEY in Settings > Secrets.';
  }
  if (msg.includes('RESOURCE_EXHAUSTED')) {
    return 'Gemini API quota exceeded. Please check your quota or upgrade your key in Settings > Secrets.';
  }
  return msg || 'Failed to reach Gemini transcription service.';
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.post('/api/analyze-speech', async (req, res) => {
    try {
      const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
      const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : 'audio/wav';

      if (!audioBase64 || audioBase64.length > 1_600_000) {
        res.status(400).json({ error: 'Invalid or oversized audio payload.' });
        return;
      }

      if (!['audio/wav', 'audio/webm', 'audio/mp3', 'audio/ogg'].includes(mimeType)) {
        res.status(400).json({ error: 'Unsupported audio MIME type.' });
        return;
      }

      const transcript = await transcribeHebrewAudio(audioBase64, mimeType);
      if (!transcript) {
        res.json({ transcript: '', items: [] });
        return;
      }

      const items = await classifyUtterance(transcript);
      res.json({ transcript, items });
    } catch (err) {
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  app.post('/api/classify-words', async (req, res) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text || text.length > 300) {
        res.status(400).json({ error: 'Provide a non-empty text string up to 300 characters.' });
        return;
      }
      const items = await classifyUtterance(text);
      res.json({ items });
    } catch (err) {
      res.status(500).json({ error: formatGeminiError(err) });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const server = http.createServer(app);
  server.listen(port, '0.0.0.0', () => {
    console.log(`VoxCanvas server running at http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
