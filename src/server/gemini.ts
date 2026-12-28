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

/** Au-delà, le modèle principal est considéré comme saturé : on passe au léger sans attendre son erreur. */
export const DEADLINE = 60_000;

/** JSON validé, avec repli sur le modèle léger (quota quotidien bien plus large). */
export async function generateJson<T extends z.ZodType>(
  parts: Part[],
  schema: T,
  speed: { mediaResolution?: MediaResolution; thinking?: ThinkingLevel; deadline?: number } = {},
): Promise<{ data: z.infer<T>; model: string }> {
  const ai = gemini();
  const { analyze, lite } = models();
  const list = [...new Set([analyze, lite])];
  for (let i = 0; ; i++) {
    const model = list[i]!;
    const last = i === list.length - 1;
    try {
      const response = await withRetry(
        () =>
          ai.models.generateContent({
            model,
            contents: [{ role: "user", parts }],
            config: {
              responseMimeType: "application/json",
              responseJsonSchema: z.toJSONSchema(schema),
              ...(speed.mediaResolution ? { mediaResolution: speed.mediaResolution } : {}),
              // Le modèle léger réfléchit déjà au minimum par défaut.
              ...(speed.thinking && !last ? { thinkingConfig: { thinkingLevel: speed.thinking } } : {}),
              ...(last ? {} : { abortSignal: AbortSignal.timeout(speed.deadline ?? DEADLINE) }),
            },
          }),
        last ? 3 : 1,
      );
      return { data: schema.parse(JSON.parse(response.text ?? "")), model };
    } catch (error) {
      const status = statusOf(error);
      if (last || status === 401 || status === 403) throw error;
      console.warn(`${model} indisponible (${status ?? "réponse illisible"}), repli sur ${list[i + 1]}`);
    }
  }
}
