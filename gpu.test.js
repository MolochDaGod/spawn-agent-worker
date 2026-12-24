import { describe, expect, test } from "bun:test";
import { GPU_PROBE, GPU_WATCH, gpuFlags, summarize } from "./lib/gpu.js";
import { fromCdp } from "./lib/debuglog.js";
import { DEPS } from "./lib/deps.js";

describe("smart browser GPU switches", () => {
  test("Windows: hardware WebGPU through D3D11, never throttled when hidden", () => {
    const f = gpuFlags("win32", {});
    for (const x of ["--enable-unsafe-webgpu", "--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=d3d11", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"]) expect(f).toContain(x);
    expect(f).not.toContain("--disable-gpu");
  });
  test("Linux uses Vulkan; SAW_GPU=off falls back to software but keeps the page running", () => {
    expect(gpuFlags("linux", {})).toContain("--use-angle=vulkan");
    const off = gpuFlags("win32", { SAW_GPU: "off" });
    expect(off).toContain("--disable-gpu");
    expect(off).not.toContain("--enable-unsafe-webgpu");
    expect(off).toContain("--disable-background-timer-throttling");
  });
  test("the page scripts are valid JavaScript", () => {
    expect(() => new Function(GPU_WATCH)).not.toThrow();
    expect(() => new Function("return " + GPU_PROBE)).not.toThrow();
  });
});

describe("what the GPU report says", () => {
  const hw = { webgpu: true, adapter: { vendor: "nvidia", architecture: "ada", description: "NVIDIA GeForce RTX 4070", fallback: false,
    features: ["texture-compression-bc", "float32-filterable", "shader-f16", "timestamp-query", "indirect-first-instance", "rg11b10ufloat-renderable"], limits: { maxBufferSize: 4294967296 } }, webgl: { renderer: "ANGLE (NVIDIA, D3D11)" } };
  test("a real GPU is hardware, ok, with nothing to fix", () => {
    const r = summarize(hw, { gpu: { devices: [{ driverVersion: "32.0.15.6614" }], featureStatus: { webgpu: "enabled" } } }, "Edg/131.0.2903.112");
    expect(r.level).toBe("hardware"); expect(r.ok).toBe(true); expect(r.fix).toBe(""); expect(r.missing).toEqual([]);
    expect(r.line).toContain("RTX 4070"); expect(r.line).toContain("4096 MB"); expect(r.driver).toBe("32.0.15.6614");
  });
  test("SwiftShader or a fallback adapter is software, with a driver fix", () => {
    const r = summarize({ webgpu: true, adapter: { description: "SwiftShader Device", fallback: true, features: [], limits: {} } }, null, "Edg/131.0");
    expect(r.level).toBe("software"); expect(r.ok).toBe(false); expect(r.fix).toMatch(/graphics driver/);
    expect(r.missing).toContain("texture-compression-bc");
  });
  test("no adapter says so, and an old browser is told to upgrade", () => {
    expect(summarize({ webgpu: false }, null, "Chrome/120.0").level).toBe("none");
    expect(summarize({ webgpu: false }, null, "Chrome/110.0").fix).toMatch(/113/);
  });
});

describe("WebGPU errors in the debug stream", () => {
  test("a [webgpu] console error is its own kind", () => {
    const row = fromCdp("Runtime.consoleAPICalled", { type: "error", args: [{ type: "string", value: "[webgpu] GPUValidationError: Buffer is destroyed" }] });
    expect(row.kind).toBe("webgpu"); expect(row.level).toBe("error");
    expect(fromCdp("Runtime.consoleAPICalled", { type: "log", args: [{ type: "string", value: "hello" }] }).kind).toBe("console");
  });
});

test("asset tools are offered through winget", () => {
  for (const id of ["python", "ffmpeg", "blender"]) expect(DEPS.find((d) => d.id === id)?.winget).toBeTruthy();
});
