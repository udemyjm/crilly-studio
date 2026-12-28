import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { z } from "zod";
import { generateJson } from "./gemini";

vi.mock("server-only", () => ({}));

// Faux Gemini : `main` décide de la réponse de chaque demande au modèle principal.
let main: "ignore-first" | "fail" = "ignore-first";
let asked = 0;
const answer = JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: '{"ok":true}' }] } }] });
const server = createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.url!.includes("lite")) return res.end(answer);
  asked++;
  if (main === "fail") {
    res.statusCode = 503;
    return res.end(JSON.stringify({ error: { code: 503, message: "saturé" } }));
  }
  if (asked > 1) res.end(answer);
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

const ask = () => generateJson([{ text: "test" }], z.object({ ok: z.boolean() }), { hedgeAfter: 300 });

it("relance le modèle principal quand une demande reste sans réponse", async () => {
  [main, asked] = ["ignore-first", 0];
  const reply = await ask();
  expect(reply.data.ok).toBe(true);
  expect(reply.model).not.toContain("lite");
  expect(asked).toBe(2);
});

it("ne passe au modèle léger que si le principal échoue deux fois", async () => {
  [main, asked] = ["fail", 0];
  expect((await ask()).model).toContain("lite");
  expect(asked).toBe(2);
});
