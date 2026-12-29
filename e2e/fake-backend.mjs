// Faux Supabase (auth, REST, storage) et faux Gemini pour le test de bout en bout.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

const PORT = Number(process.env.FAKE_PORT ?? 54399);
const USER = { id: "11111111-1111-4111-8111-111111111111", email: "test@example.com", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
const tables = {};
const objects = new Map();
const calls = [];

/** Une phrase de 8 mots toutes les 5 s : 4 s de parole puis 1 s de silence. */
export const fakeWords = (seconds = 70) =>
  Array.from({ length: Math.floor(seconds / 5) }, (_, s) =>
    Array.from({ length: 8 }, (_, i) => ({ word: i === 7 ? "incroyable." : ["alors", "regarde", "ce", "défi", "de", "100", "euros"][i], start: s * 5 + i * 0.5, end: s * 5 + i * 0.5 + 0.4 })),
  ).flat();

const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const token = () => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.c2lnbmF0dXJl`;

const DEFAULTS = {
  projects: () => ({ options: {}, source_url: null, file_name: null, duration_s: null }),
  clips: () => ({ settings: {}, position: 0, description: null, reason: null }),
  jobs: () => ({ result: null }),
  transcripts: () => ({ approximate: false }),
};

function matches(row, params) {
  for (const [key, value] of params) {
    if (["select", "order", "on_conflict", "columns", "limit"].includes(key)) continue;
    if (value.startsWith("eq.") && String(row[key]) !== value.slice(3)) return false;
    if (value.startsWith("in.") && !value.slice(4, -1).split(",").map((v) => v.replace(/"/g, "")).includes(String(row[key]))) return false;
  }
  return true;
}

function rest(req, url, body) {
  const name = url.pathname.split("/").pop();
  const rows = (tables[name] ??= []);
  const params = url.searchParams;
  let result = [];
  if (req.method === "GET") result = rows.filter((r) => matches(r, params));
  else if (req.method === "POST") {
    const conflict = params.get("on_conflict")?.split(",");
    for (const item of Array.isArray(body) ? body : [body]) {
      const found = conflict && rows.find((r) => conflict.every((k) => r[k] === item[k]));
      if (found) result.push(Object.assign(found, item));
      else {
        const row = { id: randomUUID(), user_id: USER.id, created_at: new Date().toISOString(), ...DEFAULTS[name]?.(), ...item };
        rows.push(row);
        result.push(row);
      }
    }
  } else if (req.method === "PATCH") result = rows.filter((r) => matches(r, params)).map((r) => Object.assign(r, body));
  else if (req.method === "DELETE") {
    result = rows.filter((r) => matches(r, params));
    tables[name] = rows.filter((r) => !result.includes(r));
  }
  const order = params.get("order");
  if (order) {
    const [column, direction] = order.split(".");
    result = [...result].sort((a, b) => (a[column] > b[column] ? 1 : -1) * (direction === "desc" ? -1 : 1));
  }
  if (req.headers.accept?.includes("vnd.pgrst.object")) return result[0] ?? null;
  return result;
}

function generated(prompt) {
  if (prompt.includes("note de 1 à 100")) {
    const ratings = [...prompt.matchAll(/--- Candidat (\d+) : .*?extrait proposé de ([\d.]+) à ([\d.]+) s/g)].map((m) => ({
      candidate: Number(m[1]), hook: 90 - Number(m[1]) * 5, payoff: 70, autonomy: 70, energy: 60,
      start: Number(m[2]), end: Number(m[3]), title: `Le défi numéro ${m[1]}`, reason: "Accroche directe et chute claire", description: "Tu tiens jusqu'au bout ? #defi",
    }));
    return { ratings };
  }
  if (prompt.includes("words : chaque mot")) {
    const from = Number(prompt.match(/entre (\d+) et (\d+)\./)[1]);
    return { words: [{ word: "bonjour", start: from + 1, end: from + 2 }], faces: [{ t: from, x: 0.3 }] };
  }
  if (prompt.includes("Regarde et écoute cette portion")) {
    const from = Number(prompt.match(/entre (\d+) et \d+\./)[1]);
    return { clips: [[20, 45], [100, 130]].map(([start, end], i) => ({ title: `Passage ${from}-${i}`, reason: "test", description: "test", score: 90 - i * 10 - from / 100, start: from + start, end: from + end })) };
  }
  if (prompt.includes("Repère les")) {
    return { clips: [[0, 24], [30, 55]].map(([start, end], i) => ({ title: `Candidat ${i + 1}`, reason: "test", description: "test", score: 80 - i * 10, start, end })) };
  }
  return { words: fakeWords() };
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks);
  const cors = {
    "access-control-allow-origin": req.headers.origin ?? "*",
    "access-control-allow-credentials": "true",
    "access-control-allow-headers": req.headers["access-control-request-headers"] ?? "*",
    "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,OPTIONS,HEAD",
  };
  const send = (status, data, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...cors, ...headers });
    res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data));
  };
  if (req.method === "OPTIONS") return send(204, {});
  calls.push(`${req.method} ${url.pathname}`);
  res.on("finish", () => res.statusCode >= 400 && console.log(res.statusCode, req.method, req.url));
  const json = () => (raw.length ? JSON.parse(raw.toString()) : {});
  const path = url.pathname;

  if (path === "/health") return send(200, { ok: true });
  if (path === "/_state") return send(200, { tables, objects: [...objects.keys()], calls });
  if (path === "/auth/v1/token") {
    const body = json();
    if (url.searchParams.get("grant_type") === "password" && body.password !== "mot-de-passe-de-test") return send(400, { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" });
    return send(200, { access_token: token(), token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "r", user: USER });
  }
  if (path === "/auth/v1/user") return send(200, USER);
  if (path.startsWith("/auth/v1/")) return send(200, { keys: [] });
  if (path.startsWith("/rest/v1/")) return send(200, rest(req, url, raw.length ? json() : undefined));

  if (path.startsWith("/storage/v1/object/")) {
    const key = decodeURIComponent(path.slice("/storage/v1/object/".length));
    if (req.method === "DELETE") {
      for (const prefix of json().prefixes ?? []) objects.delete(`${key}/${prefix}`);
      return send(200, []);
    }
    if (key.startsWith("sign/")) return send(200, { signedURL: `/object/${key.slice(5)}` });
    if (req.method === "POST" || req.method === "PUT") {
      let data = raw;
      if (req.headers["content-type"]?.startsWith("multipart/")) {
        const form = await new Response(raw, { headers: { "content-type": req.headers["content-type"] } }).formData();
        data = Buffer.from(await [...form.values()].find((v) => typeof v !== "string").arrayBuffer());
      }
      objects.set(key, data);
      return send(200, { Key: key, Id: randomUUID() });
    }
    const data = objects.get(key);
    return data ? send(200, data, { "content-type": "application/octet-stream" }) : send(404, { message: "not found" });
  }

  // Gemini
  if (path === "/upload/v1beta/files") return send(200, {}, { "x-goog-upload-url": `http://localhost:${PORT}/upload-data`, "x-goog-upload-status": "active" });
  if (path === "/upload-data") return send(200, { file: { name: "files/test", uri: `http://localhost:${PORT}/files/test`, mimeType: "audio/ogg", state: "ACTIVE" } }, { "x-goog-upload-status": "final" });
  if (path === "/v1beta/files/test") return send(200, {});
  if (path === "/v1beta/interactions") {
    const annotations = fakeWords().map((w) => ({ type: "word_info", text: w.word, start_offset: `${w.start}s`, end_offset: `${w.end}s` }));
    return send(200, { id: "i", status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: "", annotations }] }] });
  }
  if (path.includes(":generateContent")) {
    const prompt = json().contents.flatMap((c) => c.parts).map((p) => p.text ?? "").join("\n");
    return send(200, { candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify(generated(prompt)) }] }, finishReason: "STOP" }] });
  }
  send(404, { message: `Route inconnue : ${path}` });
}).listen(PORT, () => console.log(`Faux services sur ${PORT}`));
