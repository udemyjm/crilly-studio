import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";

// Faux lecteur YouTube : une animation et un son, avec la même interface que l'IFrame API.
const FAKE_API = `
window.YT = { Player: class {
  constructor(mount, options) {
    const canvas = document.createElement("canvas");
    canvas.width = 640; canvas.height = 360; canvas.style.cssText = "width:100%;height:100%";
    mount.replaceWith(canvas);
    const g = canvas.getContext("2d");
    this.time = 0; this.state = -1; this.last = performance.now();
    window.__captionsOff = 0;
    setInterval(() => {
      const now = performance.now();
      if (this.state === 1) this.time += (now - this.last) / 1000;
      this.last = now;
      g.fillStyle = "#246"; g.fillRect(0, 0, 640, 360);
      g.fillStyle = "#fd0"; g.fillRect((this.time * 40) % 600, 160, 40, 40);
    }, 33);
    const sound = new AudioContext(); const tone = sound.createOscillator(); const gain = sound.createGain();
    gain.gain.value = 0.1; tone.connect(gain).connect(sound.destination); tone.start();
    setTimeout(() => options.events.onReady(), 50);
  }
  getDuration() { return 70; }
  getCurrentTime() { return this.time; }
  seekTo(t) { this.time = t; }
  playVideo() { this.state = 1; }
  pauseVideo() { this.state = 2; }
  getPlayerState() { return this.state; }
  unloadModule() { window.__captionsOff++; }
  setOption() {}
  destroy() {}
} };
window.onYouTubeIframeAPIReady();
`;

test.use({
  launchOptions: { args: ["--auto-accept-this-tab-capture", "--autoplay-policy=no-user-gesture-required"] },
});

const dir = "test-results/fixtures";
const video = `${dir}/youtube-source.mp4`;

test.beforeAll(() => {
  mkdirSync(dir, { recursive: true });
  const audio = "sine=frequency=330:duration=70,volume='if(lt(mod(t,5),4),0.15,0)':eval=frame";
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=70", "-f", "lavfi", "-i", audio, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", video]);
});

test("lien YouTube : aperçu sans capture d'écran, puis MP4 dès que le fichier est déposé", async ({ page }) => {
  await page.addInitScript(() => {
    // Aucune demande de partage d'écran ne doit partir.
    navigator.mediaDevices.getDisplayMedia = () => {
      throw new Error("capture interdite");
    };
  });
  await page.route("https://www.youtube.com/iframe_api", (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_API }));
  await page.route("https://www.youtube.com/embed/**", (route) => route.fulfill({ contentType: "text/html", body: "<p>video</p>" }));
  await page.goto("/");
  await page.getByLabel("Email").fill("test@example.com");
  await page.getByLabel("Mot de passe").fill("mot-de-passe-de-test");
  await page.getByRole("button", { name: "Se connecter" }).click();

  await page.getByLabel("Ou un lien YouTube (vidéo publique)").fill("https://youtu.be/abcdefghijk");
  // Lien vérifié : la vidéo s'affiche avant de lancer.
  await expect(page.locator('iframe[title="Aperçu de la vidéo"]')).toBeVisible();
  await page.getByLabel("Durée minimale (s)").fill("10");
  await page.getByLabel("Durée maximale (s)").fill("30");
  await page.getByRole("button", { name: "Générer les clips" }).click();

  // Analyse terminée : les passages sont listés, avec la demande du fichier.
  await expect(page.getByText("Passage 0-0").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Pour obtenir les MP4")).toBeVisible();
  // Sans fichier : la mini-analyse de l'extrait alimente l'aperçu.
  await expect(page.getByText("Aperçu approximatif")).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => (window as unknown as { __captionsOff: number }).__captionsOff)).toBeGreaterThan(0);

  await page.getByLabel("Ajouter la vidéo pour créer les MP4").setInputFiles(video);
  await expect(page.getByRole("status")).toBeVisible();
  const all = page.getByRole("button", { name: /Tout télécharger/ });
  await expect(all).toBeVisible({ timeout: 200_000 });
  await expect(page.getByRole("status")).toBeHidden({ timeout: 200_000 });
  await expect(page.getByRole("button", { name: /Continuer la génération/ })).toBeHidden();
  await expect(page.locator("canvas[width='1080']")).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: "test-results/youtube.png" });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Télécharger le MP4" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.mp4$/);

  // Au rechargement, les clips sont toujours prêts.
  await page.reload();
  await expect(all).toBeVisible({ timeout: 60_000 });
});

test("lien YouTube sans fichier : un clip par enregistrement d'écran", async ({ page }) => {
  await page.route("https://www.youtube.com/iframe_api", (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_API }));
  await page.route("https://www.youtube.com/embed/**", (route) => route.fulfill({ contentType: "text/html", body: "<p>video</p>" }));
  await page.goto("/");
  await page.getByLabel("Email").fill("test@example.com");
  await page.getByLabel("Mot de passe").fill("mot-de-passe-de-test");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await page.getByLabel("Ou un lien YouTube (vidéo publique)").fill("https://youtu.be/abcdefghijk");
  await page.getByLabel("Durée minimale (s)").fill("10");
  await page.getByLabel("Durée maximale (s)").fill("30");
  await page.getByRole("button", { name: "Générer les clips" }).click();

  const record = page.getByRole("button", { name: "Télécharger par enregistrement d'écran" });
  await expect(record).toBeVisible({ timeout: 60_000 });
  const download = page.waitForEvent("download", { timeout: 180_000 });
  await record.click();
  const file = `${dir}/recorded.mp4`;
  await (await download).saveAs(file);
  const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", file]).toString());
  const picture = probe.streams.find((s: { codec_type: string }) => s.codec_type === "video");
  expect([picture.width, picture.height]).toEqual([1080, 1920]);
  expect(Number(picture.duration)).toBeGreaterThan(10);
  await expect(page.getByRole("button", { name: "Télécharger le MP4" })).toBeVisible();
  // Le lecteur était masqué pendant l'enregistrement : c'est bien lui qui est filmé, pas le masque.
  const colour = execFileSync("ffmpeg", ["-v", "error", "-ss", "2", "-i", file, "-frames:v", "1", "-vf", "crop=2:2:20:1800", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  expect(colour[2]!).toBeGreaterThan(70);
  // Les silences restent réglables sur un passage enregistré.
  await expect(page.getByLabel("Retirer silences et hésitations")).toBeEnabled();
  // Le passage reste affiché avec toutes les options.
  await expect(page.locator("canvas[width='1080']:visible")).toBeVisible({ timeout: 30_000 });
  // Nouvelle sélection dans le même projet.
  const address = page.url();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Régénérer les clips" }).click();
  await expect(record).toBeVisible({ timeout: 60_000 });
  expect(page.url()).toBe(address);
});
