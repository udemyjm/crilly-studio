import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { z } from "zod";
import { generateJson } from "./gemini";

vi.mock("server-only", () => ({}));

// Faux Gemini : le modèle principal ne répond jamais, comme lorsqu'il est saturé.
const server = createServer((req, res) => {
  if (!req.url!.includes("lite")) return;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: '{"ok":true}' }] } }] }));
});

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("GEMINI_API_KEY", "test");
  vi.stubEnv("GEMINI_BASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

it("passe au modèle léger quand le principal ne répond pas à temps", async () => {
  const started = Date.now();
  const reply = await generateJson([{ text: "test" }], z.object({ ok: z.boolean() }), { deadline: 300 });
  expect(reply.data.ok).toBe(true);
  expect(reply.model).toContain("lite");
  expect(Date.now() - started).toBeLessThan(3000);
});
