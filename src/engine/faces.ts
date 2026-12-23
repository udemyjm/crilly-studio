// YuNet (OpenCV Zoo) exécuté en WebAssembly. Entrée BGR 0-255, au format letterbox.
import * as ort from "onnxruntime-web/wasm";
import { iou, type Face } from "@/lib/core/framing";

const W = 640;
const H = 384;
const THRESHOLD = 0.6;

export async function createDetector() {
  ort.env.wasm.wasmPaths = new URL("/ort/", self.location.origin).href;
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(new URL("/models/face_detection_yunet_2026may.onnx", self.location.origin).href);
  const canvas = new OffscreenCanvas(W, H);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;

  return async function detect(image: CanvasImageSource, width: number, height: number): Promise<Face[]> {
    const scale = Math.min(W / width, H / height);
    const sw = width * scale;
    const sh = height * scale;
    context.fillStyle = "#000";
    context.fillRect(0, 0, W, H);
    context.drawImage(image, 0, 0, sw, sh);
    const { data } = context.getImageData(0, 0, W, H);
    const input = new Float32Array(3 * W * H);
    for (let i = 0; i < W * H; i++) {
      input[i] = data[i * 4 + 2]!;
      input[W * H + i] = data[i * 4 + 1]!;
      input[2 * W * H + i] = data[i * 4]!;
    }
    const output = await session.run({ input: new ort.Tensor("float32", input, [1, 3, H, W]) });

    const found: Face[] = [];
    for (const stride of [8, 16, 32]) {
      const cls = output[`cls_${stride}`]!.data as Float32Array;
      const obj = output[`obj_${stride}`]!.data as Float32Array;
      const box = output[`bbox_${stride}`]!.data as Float32Array;
      const columns = W / stride;
      for (let i = 0; i < cls.length; i++) {
        const score = Math.sqrt(Math.max(0, cls[i]!) * Math.max(0, obj[i]!));
        if (score < THRESHOLD) continue;
        const cx = ((i % columns) + box[i * 4]!) * stride;
        const cy = (Math.floor(i / columns) + box[i * 4 + 1]!) * stride;
        const w = Math.exp(box[i * 4 + 2]!) * stride;
        const h = Math.exp(box[i * 4 + 3]!) * stride;
        found.push({ x: (cx - w / 2) / sw, y: (cy - h / 2) / sh, w: w / sw, h: h / sh, score });
      }
    }
    found.sort((a, b) => b.score - a.score);
    return found.filter((face, i) => found.slice(0, i).every((other) => iou(face, other) < 0.3));
  };
}
