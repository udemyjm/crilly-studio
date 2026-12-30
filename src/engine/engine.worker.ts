import { analyzeFraming, findFacecam, grabFrames } from "./analyze";
import { excerptAudio, extractAudio } from "./audio";
import { probe } from "./media";
import type { FromWorker, Requests, ToWorker } from "./protocol";
import { renderClip } from "./render";

type Handler<K extends keyof Requests> = (
  input: Requests[K]["in"],
  signal: AbortSignal,
  progress: (value: number) => void,
) => Promise<Requests[K]["out"]>;

const handlers: { [K in keyof Requests]: Handler<K> } = {
  probe: ({ file }) => probe(file),
  audio: ({ file }, signal, progress) => extractAudio(file, signal, progress),
  excerpt: async ({ file, start, end, times }, signal) => ({
    audio: await excerptAudio(file, start, end, signal),
    frames: await grabFrames(file, times, signal),
  }),
  framing: ({ file, start, end, facecam }, signal, progress) => analyzeFraming(file, start, end, signal, progress, facecam),
  facecam: ({ file }, signal) => findFacecam(file, signal),
  render: (input, signal, progress) => renderClip(input, signal, progress),
};

const running = new Map<number, AbortController>();
const send = (message: FromWorker) => self.postMessage(message);

self.onmessage = async ({ data }: MessageEvent<ToWorker>) => {
  if (data.kind === "cancel") return running.get(data.id)?.abort();
  const controller = new AbortController();
  running.set(data.id, controller);
  try {
    const handler = handlers[data.type] as Handler<typeof data.type>;
    const output = await handler(data.input as never, controller.signal, (value) => send({ kind: "progress", id: data.id, value }));
    send({ kind: "done", id: data.id, output });
  } catch (error) {
    send({
      kind: "error",
      id: data.id,
      message: error instanceof Error ? error.message : String(error),
      aborted: controller.signal.aborted,
    });
  } finally {
    running.delete(data.id);
  }
};
