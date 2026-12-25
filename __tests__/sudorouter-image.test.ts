import { beforeEach, describe, expect, it, vi } from "vitest";
import { SUDOROUTER_GPT_IMAGE_25_MODEL_ID } from "@/lib/gpt-image-25-models";
import { getBuiltinProviders, toResolvedProvider } from "@/lib/providers/registry";
import { isProviderModelEnabled } from "@/lib/providers/model-availability";
import { listUpstreamModels } from "@/lib/providers/upstream";
import { buildSudorouterGptImage25Request, sudorouterGenerateGptImage25 } from "@/lib/sudorouter-image";

const { upstreamFetch, resolveContext, toPng, resolveUploadPath } = vi.hoisted(() => ({
  upstreamFetch: vi.fn(),
  resolveContext: vi.fn(),
  toPng: vi.fn(),
  resolveUploadPath: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/prisma", () => ({ default: {} }));
vi.mock("@/lib/providers/transport", () => ({
  fetchWithProviderEgress: upstreamFetch,
  resolveProviderRequestContext: resolveContext,
}));
vi.mock("@/lib/providers/resolve", () => ({
  resolvedProviderApiKey: (provider: { apiKey: string }) => provider.apiKey,
}));
vi.mock("@/lib/tool-media/media-probe", () => ({ resolveLocalUploadPath: resolveUploadPath }));
vi.mock("sharp", () => ({
  default: (file: string) => ({ png: () => ({ toBuffer: () => toPng(file) }) }),
}));

describe("Sudorouter GPT-Image-2.5", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resolveContext.mockResolvedValue({
      provider: { baseUrl: "https://hk.sudorouter.ai/", apiKey: "test-key" },
      decision: { mode: "direct" },
    });
  });

  it("registers both upstream variants under the same builtin provider", () => {
    const provider = getBuiltinProviders().find(item => item.id === "sudorouter");
    expect(provider).toMatchObject({
      baseUrl: "https://hk.sudorouter.ai/",
      envKeyName: "SUDOROUTER_API_KEY",
      imageModels: ["gpt-image-2.5-flare", "gpt-image-2.5-sunburst"],
      enabled: false,
    });
    expect(isProviderModelEnabled([{ ...provider!, enabled: true }], "image", SUDOROUTER_GPT_IMAGE_25_MODEL_ID)).toBe(true);
  });

  it("sends the precise flare model to the versioned generation endpoint", async () => {
    upstreamFetch.mockResolvedValue(Response.json({ data: [{ b64_json: "aW1hZ2U=" }], usage: { total_tokens: 8 } }));
    const body = buildSudorouterGptImage25Request({ prompt: "test", mode: "flare", aspectRatio: "3:2" });
    const result = await sudorouterGenerateGptImage25(body, []);
    expect(resolveContext).toHaveBeenCalledWith("sudorouter");
    expect(upstreamFetch).toHaveBeenCalledWith({ mode: "direct" }, "https://hk.sudorouter.ai/v1/images/generations",
      expect.objectContaining({
        method: "POST",
        headers: { Authorization: "Bearer test-key", "Content-Type": "application/json" },
      }));
    expect(JSON.parse(upstreamFetch.mock.calls[0][2].body)).toEqual({
      prompt: "test", model: "gpt-image-2.5-flare", size: "1536x1024", n: 1, quality: "medium", output_format: "png",
    });
    expect(result).toEqual({ images: ["data:image/png;base64,aW1hZ2U="], usage: { total_tokens: 8 } });
  });

  it("uses the versioned models endpoint in API settings", async () => {
    const provider = getBuiltinProviders().find(item => item.id === "sudorouter")!;
    upstreamFetch.mockResolvedValue(Response.json({ data: [{ id: "gpt-image-2.5-flare" }] }));
    const decision = { providerId: provider.id, mode: "direct", cacheKey: "direct" } as const;
    const result = await listUpstreamModels({ provider: toResolvedProvider({ ...provider, apiKey: "test-key" }), decision });
    expect(upstreamFetch).toHaveBeenCalledWith(decision, "https://hk.sudorouter.ai/v1/models",
      expect.objectContaining({ method: "GET", headers: { Authorization: "Bearer test-key" } }));
    expect(result.models).toEqual(["gpt-image-2.5-flare"]);
  });

  it("sends sunburst reference images as ordered multipart uploads without duplicating /v1", async () => {
    resolveContext.mockResolvedValue({
      provider: { baseUrl: "https://hk.sudorouter.ai/v1/", apiKey: "test-key" },
      decision: { mode: "direct" },
    });
    resolveUploadPath.mockImplementation((file: string) => file);
    toPng.mockImplementation(async (file: string) => Buffer.from(file));
    const imageUrl = "https://images.example/result.png";
    upstreamFetch.mockResolvedValue(Response.json({ data: [{ url: imageUrl }] }));
    const body = buildSudorouterGptImage25Request({ prompt: "test", mode: "sunburst", background: "transparent" });
    const result = await sudorouterGenerateGptImage25(body, ["/uploads/first.png", "/uploads/second.png"]);
    const [, url, request] = upstreamFetch.mock.calls[0];
    expect(url).toBe("https://hk.sudorouter.ai/v1/images/edits");
    expect(request.headers).toEqual({ Authorization: "Bearer test-key" });
    expect(request.body.get("model")).toBe("gpt-image-2.5-sunburst");
    expect(request.body.get("background")).toBe("transparent");
    const files = (request.body as FormData).getAll("image[]") as File[];
    expect(await Promise.all(files.map(file => file.text()))).toEqual(["/uploads/first.png", "/uploads/second.png"]);
    expect(result.images).toEqual([imageUrl]);
  });
});
