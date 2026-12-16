declare module "sherpa-onnx-node" {
  const sherpa: {
    OfflineTts: new (config: unknown) => {
      generate: (input: unknown) => { samples: Float32Array; sampleRate: number };
      free?: () => void;
    };
    GenerationConfig?: new (config: { sid: number; speed: number; silenceScale?: number }) => unknown;
  };
  export default sherpa;
}
