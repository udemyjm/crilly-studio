import { afterEach, expect, it, vi } from "vitest";
import { post } from "./api";

const busy = () => Response.json({ step: "Analyse", cause: "saturé", action: "", retry: true }, { status: 503 });

afterEach(() => vi.unstubAllGlobals());

it("redemande tant que Gemini est saturé", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(busy()).mockResolvedValueOnce(busy()).mockResolvedValue(Response.json({ ok: 1 }));
  vi.stubGlobal("fetch", fetch);
  const wait = vi.fn();
  await expect(post("/api/x", {}, undefined, wait, [1, 1, 1])).resolves.toEqual({ ok: 1 });
  expect(wait).toHaveBeenCalledTimes(2);
});

it("abandonne après les essais prévus, et tout de suite pour les autres erreurs", async () => {
  const fetch = vi.fn().mockImplementation(async () => busy());
  vi.stubGlobal("fetch", fetch);
  await expect(post("/api/x", {}, undefined, undefined, [1])).rejects.toThrow("saturé");
  expect(fetch).toHaveBeenCalledTimes(2);
  fetch.mockReset().mockResolvedValue(Response.json({ step: "Gemini", cause: "clé absente", action: "" }, { status: 503 }));
  await expect(post("/api/x", {}, undefined, undefined, [1])).rejects.toThrow("clé absente");
  expect(fetch).toHaveBeenCalledTimes(1);
});
