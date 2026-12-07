/**
 * WebGPU compute backend for parallel per-pixel note print optimization.
 *
 * Uses structural WebGPU interfaces so TypeScript compiles cleanly without
 * requiring `@webgpu/types` as a build dependency. Automatically falls back
 * to `null` (so callers use WASM SIMD / WASM / JS) when WebGPU is unavailable,
 * buffer limits are exceeded, or the GPU device is lost.
 */

interface WebGpuBufferLike {
  mapAsync(mode: number): Promise<void>;
  getMappedRange(): ArrayBuffer;
  unmap(): void;
  destroy(): void;
}

interface WebGpuComputePassLike {
  setPipeline(pipeline: unknown): void;
  setBindGroup(index: number, bindGroup: unknown): void;
  dispatchWorkgroups(x: number, y?: number, z?: number): void;
  end(): void;
}

interface WebGpuCommandEncoderLike {
  beginComputePass(): WebGpuComputePassLike;
  copyBufferToBuffer(
    src: WebGpuBufferLike,
    srcOffset: number,
    dst: WebGpuBufferLike,
    dstOffset: number,
    size: number
  ): void;
  finish(): unknown;
}

interface WebGpuDeviceLike {
  limits: { maxStorageBufferBindingSize: number };
  lost: Promise<{ reason: string; message: string }>;
  queue: {
    writeBuffer(buffer: WebGpuBufferLike, bufferOffset: number, data: ArrayBufferView | ArrayBuffer): void;
    submit(commandBuffers: unknown[]): void;
  };
  createShaderModule(descriptor: { code: string }): unknown;
  createComputePipeline(descriptor: unknown): { getBindGroupLayout(index: number): unknown };
  createBuffer(descriptor: { size: number; usage: number }): WebGpuBufferLike;
  createBindGroup(descriptor: {
    layout: unknown;
    entries: Array<{ binding: number; resource: { buffer: WebGpuBufferLike } }>;
  }): unknown;
  createCommandEncoder(): WebGpuCommandEncoderLike;
}

interface WebGpuAdapterLike {
  requestDevice(): Promise<WebGpuDeviceLike | null>;
}

interface WebGpuNavigatorLike {
  gpu?: {
    requestAdapter(options?: { powerPreference?: 'low-power' | 'high-performance' }): Promise<WebGpuAdapterLike | null>;
  };
}

const GPU_BUFFER_USAGE = {
  MAP_READ: 0x0001,
  COPY_SRC: 0x0004,
  COPY_DST: 0x0008,
  UNIFORM: 0x0040,
  STORAGE: 0x0080,
};

const GPU_MAP_MODE_READ = 0x0001;

const SIMPLE_INVERT_WGSL = /* wgsl */ `
struct Params {
  width: u32,
  height: u32,
  bgThreshold: f32,
  contrast: f32,
};

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> inputPixels: array<u32>;
@group(0) @binding(2) var<storage, read_write> outputPixels: array<u32>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= params.width || gid.y >= params.height) {
    return;
  }
  let idx = gid.y * params.width + gid.x;
  let packed = inputPixels[idx];

  var r = f32(packed & 0xFFu) / 255.0;
  var g = f32((packed >> 8u) & 0xFFu) / 255.0;
  var b = f32((packed >> 16u) & 0xFFu) / 255.0;
  let a = (packed >> 24u) & 0xFFu;

  let luma = 0.299 * r + 0.587 * g + 0.114 * b;
  if (luma < params.bgThreshold) {
    r = 1.0;
    g = 1.0;
    b = 1.0;
  } else {
    r = clamp((1.0 - r - 0.5) * params.contrast + 0.5, 0.0, 1.0);
    g = clamp((1.0 - g - 0.5) * params.contrast + 0.5, 0.0, 1.0);
    b = clamp((1.0 - b - 0.5) * params.contrast + 0.5, 0.0, 1.0);
  }

  let outR = u32(clamp(round(r * 255.0), 0.0, 255.0)) & 0xFFu;
  let outG = (u32(clamp(round(g * 255.0), 0.0, 255.0)) & 0xFFu) << 8u;
  let outB = (u32(clamp(round(b * 255.0), 0.0, 255.0)) & 0xFFu) << 16u;
  outputPixels[idx] = outR | outG | outB | (a << 24u);
}
`;

let cachedDevice: WebGpuDeviceLike | null = null;
let cachedPipeline: { getBindGroupLayout(index: number): unknown } | null = null;
let deviceInitPromise: Promise<WebGpuDeviceLike | null> | null = null;

export function isWebGpuEnvironment(): boolean {
  return typeof navigator !== 'undefined' && Boolean((navigator as unknown as WebGpuNavigatorLike).gpu);
}

export async function detectWebGpuSupport(): Promise<boolean> {
  const device = await getWebGpuDevice();
  return device !== null;
}

export function resetWebGpuDevice(): void {
  cachedDevice = null;
  cachedPipeline = null;
  deviceInitPromise = null;
}

async function getWebGpuDevice(): Promise<WebGpuDeviceLike | null> {
  if (cachedDevice) return cachedDevice;
  if (deviceInitPromise) return deviceInitPromise;

  const gpu = (typeof navigator !== 'undefined' ? (navigator as unknown as WebGpuNavigatorLike).gpu : undefined);
  if (!gpu) return null;

  deviceInitPromise = (async () => {
    try {
      const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) return null;
      const device = await adapter.requestDevice();
      if (!device) return null;

      void device.lost.then(() => {
        resetWebGpuDevice();
      });

      cachedDevice = device;
      return device;
    } catch {
      return null;
    } finally {
      deviceInitPromise = null;
    }
  })();

  return deviceInitPromise;
}

/**
 * Runs a fast GPU compute pass for simple dark-note inversion & background whitening.
 * Returns `null` when WebGPU is unavailable or cannot safely allocate the buffer,
 * allowing the caller to fall back to WASM SIMD / WASM / JS.
 */
export async function processSimpleInvertWebGpu(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  bgThreshold = 0.18,
  contrast = 1.15
): Promise<ArrayBuffer | null> {
  const device = await getWebGpuDevice();
  if (!device) return null;

  const byteLength = rgba.byteLength;
  if (byteLength === 0 || byteLength > device.limits.maxStorageBufferBindingSize) {
    return null;
  }

  let uniformBuffer: WebGpuBufferLike | null = null;
  let inputBuffer: WebGpuBufferLike | null = null;
  let outputBuffer: WebGpuBufferLike | null = null;
  let readbackBuffer: WebGpuBufferLike | null = null;

  try {
    if (!cachedPipeline) {
      const shaderModule = device.createShaderModule({ code: SIMPLE_INVERT_WGSL });
      cachedPipeline = device.createComputePipeline({
        layout: 'auto',
        compute: { module: shaderModule, entryPoint: 'main' },
      });
    }

    const uniformData = new ArrayBuffer(16);
    const uView = new DataView(uniformData);
    uView.setUint32(0, width, true);
    uView.setUint32(4, height, true);
    uView.setFloat32(8, bgThreshold, true);
    uView.setFloat32(12, contrast, true);

    uniformBuffer = device.createBuffer({
      size: 16,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
    inputBuffer = device.createBuffer({
      size: byteLength,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
    });
    outputBuffer = device.createBuffer({
      size: byteLength,
      usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_SRC,
    });
    readbackBuffer = device.createBuffer({
      size: byteLength,
      usage: GPU_BUFFER_USAGE.MAP_READ | GPU_BUFFER_USAGE.COPY_DST,
    });

    device.queue.writeBuffer(uniformBuffer, 0, uniformData);
    device.queue.writeBuffer(inputBuffer, 0, rgba);

    const bindGroup = device.createBindGroup({
      layout: cachedPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniformBuffer } },
        { binding: 1, resource: { buffer: inputBuffer } },
        { binding: 2, resource: { buffer: outputBuffer } },
      ],
    });

    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(cachedPipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(width / 16), Math.ceil(height / 16));
    pass.end();
    encoder.copyBufferToBuffer(outputBuffer, 0, readbackBuffer, 0, byteLength);
    device.queue.submit([encoder.finish()]);

    await readbackBuffer.mapAsync(GPU_MAP_MODE_READ);
    const mapped = readbackBuffer.getMappedRange();
    const outCopy = mapped.slice(0);
    readbackBuffer.unmap();
    return outCopy;
  } catch {
    return null;
  } finally {
    uniformBuffer?.destroy();
    inputBuffer?.destroy();
    outputBuffer?.destroy();
    readbackBuffer?.destroy();
  }
}
