import "server-only";
import { GoogleGenAI, type MediaResolution, type Part, type ThinkingLevel } from "@google/genai";
import { z } from "zod";

export const models = () => ({
  transcribe: process.env.GEMINI_TRANSCRIBE_MODEL || "gemini-3.5-transcribe",
  analyze: process.env.GEMINI_ANALYZE_MODEL || "gemini-3.8-flash",
  lite: process.env.GEMINI_LITE_MODEL || "gemini-3.5-flash-lite",
});

export class AppError extends Error {
  constructor(
    public step: string,
    message: string,
    public action: string,
    public status = 500,
  ) {
    super(message);
  }
}

export function gemini() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new AppError("Gemini", "Clé API Gemini absente.", "Ajoute GEMINI_API_KEY dans Vercel puis redéploie.", 503);
  }
  const baseUrl = process.env.GEMINI_BASE_URL; // tests de bout en bout uniquement
  return new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1beta", timeout: 280_000, ...(baseUrl ? { baseUrl } : {}) } });
}

export const statusOf = (error: unknown): number | undefined => {
  const e = error as { status?: unknown; code?: unknown; statusCode?: unknown };
  return [e?.status, e?.statusCode, e?.code].find((v): v is number => typeof v === "number");
};

/** Réessaie les erreurs passagères (quota par minute, surcharge). */
export async function withRetry<T>(call: () => Promise<T>, attempts = 3, delay = 5000): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      const status = statusOf(error);
      if (![429, 500, 502, 503, 504].includes(status ?? 0) || attempt >= attempts - 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay * 2 ** attempt));
    }
  }
}

/** Sans réponse après ce délai, la même demande est relancée en parallèle : la première réponse gagne. */
export const HEDGE_AFTER = 45_000;
/** Au-delà, une demande est abandonnée (la fonction Vercel s'arrête à 300 s). */
const ATTEMPT_LIMIT = 150_000;

/** Contourne une demande restée bloquée sans changer de modèle, donc sans perdre en qualité. */
async function hedged<T>(call: (signal: AbortSignal) => Promise<T>, after: number): Promise<T> {
  const cancel = new AbortController();
  const attempt = () => call(AbortSignal.any([cancel.signal, AbortSignal.timeout(ATTEMPT_LIMIT)]));
  const first = attempt();
  let timer: NodeJS.Timeout | undefined;
  const trigger = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, after);
    // Échec immédiat : courte pause puis second essai, sans attendre le délai.
    first.catch(() => {
      clearTimeout(timer);
      timer = setTimeout(resolve, Math.min(after, 3000));
    });
  });
  try {
    return await Promise.any([first, trigger.then(attempt)]);
  } catch (error) {
    throw (error as AggregateError).errors[0];
  } finally {
    clearTimeout(timer);
    cancel.abort();
  }
}

/** JSON validé, avec repli sur le modèle léger seulement si le principal échoue vraiment. */
export async function generateJson<T extends z.ZodType>(
  parts: Part[],
  schema: T,
  speed: { mediaResolution?: MediaResolution; thinking?: ThinkingLevel; hedgeAfter?: number } = {},
): Promise<{ data: z.infer<T>; model: string }> {
  const ai = gemini();
  const { analyze, lite } = models();
  const list = [...new Set([analyze, lite])];
  for (let i = 0; ; i++) {
    const model = list[i]!;
    const last = i === list.length - 1;
    const ask = async (signal?: AbortSignal) => {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config: {
          responseMimeType: "application/json",
          responseJsonSchema: z.toJSONSchema(schema),
          ...(speed.mediaResolution ? { mediaResolution: speed.mediaResolution } : {}),
          // Le modèle léger réfléchit déjà au minimum par défaut.
          ...(speed.thinking && !last ? { thinkingConfig: { thinkingLevel: speed.thinking } } : {}),
          ...(signal ? { abortSignal: signal } : {}),
        },
      });
      return schema.parse(JSON.parse(response.text ?? ""));
    };
    try {
      const data = last ? await withRetry(() => ask()) : await hedged(ask, speed.hedgeAfter ?? HEDGE_AFTER);
      return { data, model };
    } catch (error) {
      const status = statusOf(error);
      if (last || status === 401 || status === 403) throw error;
      console.warn(`${model} indisponible (${status ?? "réponse illisible"}), repli sur ${list[i + 1]}`);
    }
  }
}
