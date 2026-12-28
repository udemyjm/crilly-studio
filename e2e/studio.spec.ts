import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";

const dir = "test-results/fixtures";
const video = `${dir}/source.mp4`;

test.beforeAll(() => {
  mkdirSync(dir, { recursive: true });
  // 70 s en 720p, avec un son faible coupé une seconde sur cinq (comme des silences entre phrases).
  const audio = "sine=frequency=330:duration=70,volume='if(lt(mod(t,5),4),0.15,0)':eval=frame";
  const picture = process.env.E2E_VIDEO;
  if (!picture) {
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=70", "-f", "lavfi", "-i", audio, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", video]);
  } else {
    execFileSync("ffmpeg", ["-y", "-v", "error", "-i", picture, "-f", "lavfi", "-i", audio, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-shortest", video]);
  }
});

test("de l'import au MP4 9:16", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(`${m.text()} ${m.location().url}`));

  await page.goto("/");
  await expect(page).toHaveURL(/login/);
  await page.getByLabel("Email").fill("test@example.com");
  await page.getByLabel("Mot de passe").fill("faux");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByText("Email ou mot de passe incorrect.")).toBeVisible();
  await page.getByLabel("Email").fill("test@example.com");
  await page.getByLabel("Mot de passe").fill("mot-de-passe-de-test");
  await page.getByRole("button", { name: "Se connecter" }).click();

  await page.locator('input[type="file"]').setInputFiles(video);
  // Un seul clic : analyse puis MP4 de chaque clip, sans nombre imposé.
  const started = Date.now();
  // Taille des sous-titres réglable avant de générer.
  await page.getByLabel(/Taille des sous-titres/).fill("1.2");
  await page.getByRole("button", { name: "Générer les clips" }).click();
  await expect(page).toHaveURL(/projects\//);
  await expect(page.getByRole("button", { name: "Tout télécharger (2)" })).toBeVisible({ timeout: 180_000 });
  const elapsed = (Date.now() - started) / 1000;

  // Aperçu : l'image n'est pas noire.
  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible({ timeout: 90_000 });
  await expect
    .poll(() => canvas.evaluate((c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(540, 960, 1, 1).data.slice(0, 3).reduce((a, b) => a + b, 0)), { timeout: 30_000 })
    .toBeGreaterThan(0);
  await page.screenshot({ path: "test-results/studio.png", fullPage: true });

  const download = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("button", { name: "Télécharger le MP4" }).click();
  const file = `${dir}/clip.mp4`;
  await (await download).saveAs(file);

  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]).toString());
  const picture = probe.streams.find((s: { codec_type: string }) => s.codec_type === "video");
  const sound = probe.streams.find((s: { codec_type: string }) => s.codec_type === "audio");
  expect([picture.codec_name, picture.width, picture.height, sound.codec_name]).toEqual(["h264", 1080, 1920, "aac"]);
  const duration = Number(probe.format.duration);
  expect(duration).toBeGreaterThan(14);
  expect(Math.abs(Number(picture.duration) - Number(sound.duration))).toBeLessThan(0.15);
  expect(Number(probe.format.size)).toBeLessThan(50 * 1024 * 1024);
  const report = spawnSync("ffmpeg", ["-i", file, "-af", "ebur128", "-f", "null", "-"]).stderr.toString();
  const lufs = Number([...report.matchAll(/I:\s+(-[\d.]+) LUFS/g)].pop()![1]);
  console.log(`2 clips analysés et générés en ${elapsed.toFixed(1)} s ; premier : ${duration.toFixed(1)} s, ${lufs} LUFS`);
  expect(Math.abs(lufs + 14)).toBeLessThan(1.5);

  await expect(page.getByLabel(/Taille des sous-titres/)).toHaveValue("1.2");

  // Montage par le texte : retirer un mot raccourcit la vidéo.
  const length = () => page.getByText(/Durée finale/).textContent();
  const before = await length();
  await page.getByRole("button", { name: "regarde", exact: true }).first().click();
  await page.getByRole("button", { name: "Retirer de la vidéo" }).click();
  await expect.poll(length).not.toBe(before);
  // Clip modifié : le MP4 est refait avant le téléchargement.
  const updated = page.waitForEvent("download", { timeout: 120_000 });
  await page.getByRole("button", { name: "Mettre à jour et télécharger" }).click();
  await (await updated).saveAs(`${dir}/clip2.mp4`);
  await expect(page.getByRole("button", { name: "Télécharger le MP4" })).toBeVisible();

  // Au rechargement, tout est repris sans nouvel appel d'analyse.
  await page.reload();
  await expect(page.getByText("Le défi numéro 1").first()).toBeVisible();
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Tout télécharger (2)" })).toBeVisible();
  expect(errors.filter((e) => !e.includes("400"))).toEqual([]);
});
