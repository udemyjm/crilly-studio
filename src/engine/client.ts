import type { FromWorker, Requests, ToWorker } from "./protocol";

type Pending = {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  progress?: (value: number) => void;
};

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

function start(): Worker {
  const created = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
  created.onmessage = ({ data }: MessageEvent<FromWorker>) => {
    const request = pending.get(data.id);
    if (!request) return;
    if (data.kind === "progress") return request.progress?.(data.value);
    pending.delete(data.id);
    if (data.kind === "done") request.resolve(data.output);
    else request.reject(data.aborted ? new DOMException("Annulé", "AbortError") : new Error(data.message));
  };
  created.onerror = (event) => {
    for (const request of pending.values()) request.reject(new Error(event.message || "Le moteur vidéo s'est arrêté."));
    pending.clear();
    created.terminate();
    worker = null;
  };
  return created;
}

export function run<K extends keyof Requests>(
  type: K,
  input: Requests[K]["in"],
  options: { progress?: (value: number) => void; signal?: AbortSignal } = {},
): Promise<Requests[K]["out"]> {
  worker ??= start();
  const target = worker;
  const id = nextId++;
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) return reject(new DOMException("Annulé", "AbortError"));
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject, progress: options.progress });
    options.signal?.addEventListener("abort", () => target.postMessage({ kind: "cancel", id } satisfies ToWorker), {
      once: true,
    });
    target.postMessage({ kind: "run", id, type, input } satisfies ToWorker);
  });
}
