import {
  analyzeOverlapSamples,
  combineOverlapMatches,
  type OverlapSampleOptions,
} from './overlapSamples';

interface WorkerSample {
  a: Uint8ClampedArray;
  b: Uint8ClampedArray;
  span: number;
  max: number;
  axis: 'vertical' | 'horizontal';
  scale: number;
  options: OverlapSampleOptions;
}

self.onmessage = ({ data }: { data: { samples: WorkerSample[] } }) =>
  self.postMessage(
    combineOverlapMatches(
      data.samples.map((sample) =>
        analyzeOverlapSamples(
          sample.a,
          sample.b,
          sample.span,
          sample.max,
          sample.axis,
          sample.scale,
          sample.options
        )
      )
    )
  );
