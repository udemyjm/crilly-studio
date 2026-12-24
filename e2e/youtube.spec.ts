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
    const audio = new AudioContext(); const tone = audio.createOscillator(); const gain = audio.createGain();
    gain.gain.value = 0.1; tone.connect(gain).connect(audio.destination); tone.start();
    setTimeout(() => options.events.onReady(), 50);
  }
  getDuration() { return 1900; }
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

test("lien YouTube : un clic, puis tous les clips enregistrés et prêts à télécharger", async ({ page }) => {
  await page.route("https://www.youtube.com/iframe_api", (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_API }));
  await page.route("https://www.youtube.com/embed/**", (route) => route.fulfill({ contentType: "text/html", body: "<p>video</p>" }));
  await page.goto("/");
  await page.getByLabel("Email").fill("test@example.com");
  await page.getByLabel("Mot de passe").fill("mot-de-passe-de-test");
  await page.getByRole("button", { name: "Se connecter" }).click();

  await page.getByLabel("Ou un lien YouTube (vidéo publique)").fill("https://youtu.be/abcdefghijk");
  // Lien vérifié : la vidéo s'affiche avant de lancer.
  await expect(page.locator('iframe[title="Aperçu de la vidéo"]')).toBeVisible();
  await page.getByLabel("Nombre de clips (facultatif)").fill("2");
  await page.getByLabel("Durée minimale (s)").fill("10");
  await page.getByLabel("Durée maximale (s)").fill("15");
  await page.getByRole("button", { name: "Générer les clips" }).click();

  await expect(page.getByRole("button", { name: "Tout télécharger (2)" })).toBeVisible({ timeout: 200_000 });
  await expect(page.getByText("15 s · prêt", { exact: true })).toHaveCount(2);
  expect(await page.evaluate(() => (window as unknown as { __captionsOff: number }).__captionsOff)).toBeGreaterThan(0);
  await expect(page.locator("canvas[width='1080']")).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: "test-results/youtube.png" });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Télécharger le MP4" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.mp4$/);

  // Au rechargement, les clips sont toujours prêts.
  await page.reload();
  await expect(page.getByRole("button", { name: "Tout télécharger (2)" })).toBeVisible({ timeout: 60_000 });
});
