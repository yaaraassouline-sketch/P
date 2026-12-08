import { WordCategory } from './voiceMappings';

export interface ClassifiedWordItem {
  word: string;
  category: WordCategory;
}

export interface AnalyzeSpeechResult {
  transcript: string;
  items: ClassifiedWordItem[];
}

export async function analyzeCompletedSpeech(
  audioBase64: string,
  mimeType = 'audio/wav'
): Promise<AnalyzeSpeechResult> {
  const response = await fetch('/api/analyze-speech', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audioBase64, mimeType }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    transcript?: unknown;
    items?: unknown;
    error?: unknown;
  };

  if (!response.ok) {
    const msg =
      typeof data.error === 'string' && data.error
        ? data.error
        : `Speech analysis failed (${response.status})`;
    throw new Error(msg);
  }

  return {
    transcript: typeof data.transcript === 'string' ? data.transcript : '',
    items: Array.isArray(data.items) ? (data.items as ClassifiedWordItem[]) : [],
  };
}
