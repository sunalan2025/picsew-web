import {
  phaseCorrelate,
  resizeGrayArea,
  type PhaseCorrelationResult,
} from './phaseCorrelation.ts';

interface CrossAxisWorkerRequest {
  first: ImageBitmap;
  second: ImageBitmap;
  width: number;
  height: number;
}

function grayWindow(bitmap: ImageBitmap): Uint8ClampedArray {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('无法创建离屏画布');
  context.drawImage(bitmap, 0, 0);
  const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  return pixels;
}

self.onmessage = ({
  data,
}: {
  data: CrossAxisWorkerRequest;
}) => {
  const { first, second, width, height } = data;
  try {
    const a = resizeGrayArea(
      grayWindow(first),
      first.width,
      first.height,
      width,
      height
    );
    const b = resizeGrayArea(
      grayWindow(second),
      second.width,
      second.height,
      width,
      height
    );
    const result: PhaseCorrelationResult = phaseCorrelate(a, b, width, height);
    self.postMessage({ result });
  } catch {
    self.postMessage({ error: true } as const);
  } finally {
    first.close();
    second.close();
  }
};
