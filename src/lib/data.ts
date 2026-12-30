import type { Json, Database } from "./database.types";
import { DEFAULT_SETTINGS, type ClipSettings, type ProjectOptions, type Word } from "./core/types";
import { StepError } from "./api";
import { browserClient } from "./supabase/client";

export type Project = Database["public"]["Tables"]["projects"]["Row"];
export type ClipRow = Database["public"]["Tables"]["clips"]["Row"];
export type RenderRow = Database["public"]["Tables"]["renders"]["Row"];

export const STORAGE_LIMIT = 1024 * 1024 * 1024;

export function check<T>(step: string, result: { data: T; error: { message: string } | null }): T {
  if (result.error) {
    throw new StepError({
      step,
      cause: result.error.message,
      action: "Vérifie ta connexion et que le projet Supabase est actif, puis réessaie.",
    });
  }
  return result.data;
}

export async function userId(): Promise<string> {
  const { data } = await browserClient().auth.getClaims();
  if (!data?.claims) throw new StepError({ step: "Session", cause: "Session expirée.", action: "Reconnecte-toi." });
  return data.claims.sub;
}

export const projectOptions = (project: Project): ProjectOptions => ({
  count: 0,
  language: "auto",
  content: "youtube",
  mode: "face",
  ...(project.options as Partial<ProjectOptions> | null),
});

export const clipSettings = (clip: ClipRow, options: ProjectOptions): ClipSettings => ({
  ...DEFAULT_SETTINGS,
  mode: options.mode,
  style: options.style ?? DEFAULT_SETTINGS.style,
  size: options.size ?? DEFAULT_SETTINGS.size,
  ...(clip.settings as Partial<ClipSettings> | null),
});

export async function saveStep(projectId: string, step: string, result: unknown) {
  check(
    step,
    await browserClient()
      .from("jobs")
      .upsert(
        { project_id: projectId, step, status: "done", progress: 1, result: result as Json, updated_at: new Date().toISOString() },
        { onConflict: "project_id,step" },
      ),
  );
}

/** Signature des MP4 déjà produits, pour savoir s'ils sont à jour. */
export async function loadOutputs(projectId: string): Promise<Map<string, string>> {
  const rows = check("Clips", await browserClient().from("jobs").select("step, result").eq("project_id", projectId)) ?? [];
  return new Map(
    rows.filter((r) => r.step.startsWith("output:")).map((r) => [r.step.slice(7), (r.result as { signature: string }).signature]),
  );
}

export type Recording = { offset: number; end: number; key: string; words: Word[]; levels?: number[] };

/** Passages enregistrés depuis le lecteur YouTube, par clip. */
export async function loadRecordings(projectId: string): Promise<[string, Recording][]> {
  const rows = check("Clips", await browserClient().from("jobs").select("step, result").eq("project_id", projectId)) ?? [];
  return rows.filter((r) => r.step.startsWith("record:")).map((r) => [r.step.slice(7), r.result as unknown as Recording]);
}

/** Résultat d'une étape déjà faite, ou exécution puis mémorisation (reprise après erreur). */
export async function cachedStep<T>(projectId: string, step: string, run: () => Promise<T>): Promise<T> {
  const db = browserClient();
  const found = check(step, await db.from("jobs").select("result").eq("project_id", projectId).eq("step", step).maybeSingle());
  if (found?.result) return found.result as T;
  const result = await run();
  check(
    step,
    await db
      .from("jobs")
      .upsert(
        { project_id: projectId, step, status: "done", progress: 1, result: result as Json, updated_at: new Date().toISOString() },
        { onConflict: "project_id,step" },
      ),
  );
  return result;
}

export async function loadTranscript(projectId: string): Promise<{ words: Word[]; approximate: boolean } | null> {
  const row = check(
    "Transcription",
    await browserClient().from("transcripts").select("words, approximate").eq("project_id", projectId).maybeSingle(),
  );
  return row ? { words: row.words as Word[], approximate: row.approximate } : null;
}

export async function storageUsed(): Promise<number> {
  const rows = check("Stockage", await browserClient().from("renders").select("size_bytes"));
  return (rows ?? []).reduce((sum, r) => sum + Number(r.size_bytes), 0);
}

export async function saveRender(clip: ClipRow, blob: Blob, width: number, height: number, duration: number) {
  const db = browserClient();
  const path = `${await userId()}/${clip.project_id}/${clip.id}.mp4`;
  const upload = await db.storage.from("clips").upload(path, blob, { contentType: "video/mp4", upsert: true });
  check("Stockage du clip", upload);
  check(
    "Stockage du clip",
    await db
      .from("renders")
      .upsert(
        { clip_id: clip.id, storage_path: path, size_bytes: blob.size, width, height, duration_s: duration },
        { onConflict: "storage_path" },
      ),
  );
}

async function removeFiles(paths: string[]) {
  if (paths.length) check("Suppression", await browserClient().storage.from("clips").remove(paths));
}

export async function deleteRender(render: RenderRow) {
  await removeFiles([render.storage_path]);
  check("Suppression", await browserClient().from("renders").delete().eq("id", render.id));
}

export async function deleteProject(projectId: string) {
  const db = browserClient();
  const clips = check("Suppression", await db.from("clips").select("id").eq("project_id", projectId));
  const uid = await userId();
  await removeFiles((clips ?? []).map((c) => `${uid}/${projectId}/${c.id}.mp4`));
  check("Suppression", await db.from("projects").delete().eq("id", projectId));
}
