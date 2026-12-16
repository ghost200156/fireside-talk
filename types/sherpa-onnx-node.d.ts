declare module "sherpa-onnx-node" {
  const sherpa: {
    OfflineTts: new (config: unknown) => {
      generate: (input: unknown) => { samples: Float32Array; sampleRate: number };
      free?: () => void;
    };
    GenerationConfig?: new (config: Record<string, unknown>) => unknown;
    readWave?: (filename: string) => { samples: Float32Array; sampleRate: number };
  };
  export default sherpa;
}
