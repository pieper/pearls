// WebGPU device/context acquisition, canvas sizing and quality tier detection (adapted from pinwar).

export type QualityTier = 'high' | 'medium' | 'low';

export interface Gpu {
  adapter: GPUAdapter;
  device: GPUDevice;
  context: GPUCanvasContext;
  canvas: HTMLCanvasElement;
  format: GPUTextureFormat;
  /** The canvas is Display P3 (else sRGB). */
  p3: boolean;
  hasTimestamps: boolean;
  tier: QualityTier;
  adapterInfo: Record<string, string>;
  /** Device pixels. */
  width: number;
  height: number;
  dpr: number;
}

/** Touch screens get the compact layout: a field shaped to the screen, larger text, an aim dial, and
 *  vivid colour. ?layout=touch or ?layout=desk overrides the guess. */
export function isCompact(): boolean {
  const q = new URLSearchParams(location.search).get('layout');
  if (q === 'touch') return true;
  if (q === 'desk') return false;
  return matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
}

export function isMobileUA(): boolean {
  return /iPhone|iPad|iPod|Android/.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)); // iPadOS
}

export async function initGpu(canvas: HTMLCanvasElement, opts: { wide?: boolean } = {}): Promise<Gpu> {
  if (!('gpu' in navigator) || !navigator.gpu) {
    throw new Error('WebGPU is not available in this browser (needs Safari 26 or later on iPhone, iPad and Mac, or Chrome or Edge 113 or later).');
  }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('No WebGPU adapter found.');

  const requiredFeatures: GPUFeatureName[] = [];
  const hasTimestamps = adapter.features.has('timestamp-query');
  if (hasTimestamps) requiredFeatures.push('timestamp-query');
  if (adapter.features.has('rg11b10ufloat-renderable')) requiredFeatures.push('rg11b10ufloat-renderable');

  const lim = adapter.limits;
  const device = await adapter.requestDevice({
    requiredFeatures,
    requiredLimits: {
      maxStorageBuffersPerShaderStage: Math.min(lim.maxStorageBuffersPerShaderStage, 10),
      maxComputeWorkgroupStorageSize: lim.maxComputeWorkgroupStorageSize,
      maxBufferSize: lim.maxBufferSize,
      maxStorageBufferBindingSize: lim.maxStorageBufferBindingSize,
    },
  });
  device.lost.then((info) => console.error(`WebGPU device lost (${info.reason}): ${info.message}`));
  device.addEventListener('uncapturederror', (e: any) => console.error('WebGPU error:', e.error?.message ?? e));

  const context = canvas.getContext('webgpu');
  if (!context) throw new Error('Could not get a webgpu canvas context.');
  const format = navigator.gpu.getPreferredCanvasFormat();
  const base: GPUCanvasConfiguration = {
    device,
    format,
    alphaMode: 'opaque',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  };
  // a wide-gamut screen (wanted on touch screens) gets a Display P3 canvas, for the jewels' colours
  let p3 = false;
  if (opts.wide && matchMedia('(color-gamut: p3)').matches) {
    try {
      context.configure({ ...base, colorSpace: 'display-p3' });
      p3 = (context as any).getConfiguration?.()?.colorSpace !== 'srgb';
    } catch { p3 = false; }
  }
  if (!p3) context.configure(base);

  const info: any = (adapter as any).info ?? {};
  const adapterInfo: Record<string, string> = {
    vendor: String(info.vendor ?? ''), architecture: String(info.architecture ?? ''),
    device: String(info.device ?? ''), description: String(info.description ?? ''),
  };

  const mobile = isMobileUA();
  const forced = new URLSearchParams(location.search).get('quality') as QualityTier | null;
  const tier: QualityTier = forced ?? (mobile ? 'medium' : 'high');

  const gpu: Gpu = { adapter, device, context, canvas, format, p3, hasTimestamps, tier, adapterInfo, width: 1, height: 1, dpr: 1 };
  resizeGpu(gpu);
  return gpu;
}

/** Sizes the canvas backing store to its CSS box × capped DPR. Returns true if it changed. */
export function resizeGpu(gpu: Gpu): boolean {
  const cap = gpu.tier === 'high' ? 2 : gpu.tier === 'medium' ? 2 : 1.5;
  const dpr = Math.min(window.devicePixelRatio || 1, cap);
  const rect = gpu.canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width * dpr));
  const h = Math.max(1, Math.round(rect.height * dpr));
  if (w === gpu.width && h === gpu.height && dpr === gpu.dpr) return false;
  gpu.canvas.width = w;
  gpu.canvas.height = h;
  gpu.width = w;
  gpu.height = h;
  gpu.dpr = dpr;
  return true;
}
