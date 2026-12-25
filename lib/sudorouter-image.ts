import "server-only";
import sharp from "sharp";
import type { RequestInit as UndiciRequestInit } from "undici";
import {
  buildGptImage25OutputParams,
  getGptImage25QualityOptions,
  normalizeGptImage25Mode,
  resolveSudorouterApiBaseUrl,
  SUDOROUTER_GPT_IMAGE_25_MAX_REFERENCES,
  SUDOROUTER_GPT_IMAGE_25_MODEL_ID,
  SUDOROUTER_GPT_IMAGE_25_SIZES,
  SUDOROUTER_GPT_IMAGE_25_UPSTREAM_MODELS,
  SUDOROUTER_PROVIDER_ID,
} from "@/lib/gpt-image-25-models";
import { resolvedProviderApiKey } from "@/lib/providers/resolve";
import { providerErrorSensitiveValues, sanitizeProviderErrorText } from "@/lib/providers/error-safety";
import { fetchWithProviderEgress, resolveProviderRequestContext } from "@/lib/providers/transport";
import { resolveLocalUploadPath } from "@/lib/tool-media/media-probe";

type RequestInput = {
  prompt: string;
  mode?: string;
  aspectRatio?: string;
  quality?: string;
  background?: string;
  outputFormat?: string;
};

export function buildSudorouterGptImage25Request(input: RequestInput) {
  const prompt = input.prompt.trim();
  if (!prompt) throw new Error("Sudorouter 缺少提示词");
  const mode = normalizeGptImage25Mode(input.mode);
  const ratio = input.aspectRatio?.trim() || "auto";
  if (!Object.hasOwn(SUDOROUTER_GPT_IMAGE_25_SIZES, ratio)) throw new Error("Sudorouter 图片比例无效");
  const quality = input.quality?.trim().toLowerCase() || "medium";
  if (quality !== "auto" && !getGptImage25QualityOptions(SUDOROUTER_GPT_IMAGE_25_MODEL_ID).some(option => option.value === quality)) {
    throw new Error("Sudorouter 画质请选择低、标准或高");
  }
  return {
    model: SUDOROUTER_GPT_IMAGE_25_UPSTREAM_MODELS[mode],
    prompt,
    n: 1,
    size: SUDOROUTER_GPT_IMAGE_25_SIZES[ratio],
    quality,
    ...buildGptImage25OutputParams({ ...input, outputFormat: input.outputFormat || "png" }),
  };
}

type SudorouterImageRequest = ReturnType<typeof buildSudorouterGptImage25Request>;

async function buildEditBody(body: SudorouterImageRequest, referencePaths: string[]) {
  const form = new FormData();
  for (const [name, value] of Object.entries(body)) form.set(name, String(value));
  const field = referencePaths.length === 1 ? "image" : "image[]";
  for (const [index, localPath] of referencePaths.entries()) {
    const png = await sharp(resolveLocalUploadPath(localPath)).png().toBuffer();
    form.append(field, new Blob([new Uint8Array(png)], { type: "image/png" }), "image-" + (index + 1) + ".png");
  }
  return form as unknown as UndiciRequestInit["body"];
}

type ImageResponse = {
  data?: { url?: string; b64_json?: string }[];
  error?: { message?: string };
  message?: string;
  usage?: unknown;
};

export async function sudorouterGenerateGptImage25(body: SudorouterImageRequest, referencePaths: string[]) {
  if (referencePaths.length > SUDOROUTER_GPT_IMAGE_25_MAX_REFERENCES) throw new Error("Sudorouter 最多支持 16 张参考图");
  const { provider, decision } = await resolveProviderRequestContext(SUDOROUTER_PROVIDER_ID);
  const apiKey = resolvedProviderApiKey(provider);
  const editing = referencePaths.length > 0;
  const url = new URL(editing ? "images/edits" : "images/generations", resolveSudorouterApiBaseUrl(provider.baseUrl)).toString();
  const requestBody = editing ? await buildEditBody(body, referencePaths) : JSON.stringify(body);
  const sensitive = providerErrorSensitiveValues(decision, apiKey, provider.baseUrl, url);
  const fallback = "Sudorouter 图片请求失败";
  const response = await fetchWithProviderEgress(decision, url, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      ...(!editing ? { "Content-Type": "application/json" } : {}),
    },
    body: requestBody,
    signal: AbortSignal.timeout(300_000),
  }).catch(() => {
    throw new Error("Sudorouter 图片请求连接中断，提交结果未知，请核对上游调用记录");
  });
  const result = await response.json().catch(() => null) as ImageResponse | null;
  if (!response.ok) {
    throw new Error(sanitizeProviderErrorText(result?.error?.message || result?.message, sensitive, fallback + " (" + response.status + ")"));
  }
  if (!result) throw new Error("Sudorouter 图片响应读取失败，提交结果未知，请核对上游调用记录");
  const format = body.output_format || "png";
  const images = (Array.isArray(result.data) ? result.data : []).flatMap((item) => {
    if (typeof item?.url === "string" && /^https?:\/\//i.test(item.url)) return [item.url];
    if (typeof item?.b64_json === "string" && item.b64_json) return ["data:image/" + format + ";base64," + item.b64_json];
    return [];
  });
  if (!images.length) throw new Error("Sudorouter 未返回可用图片");
  return { images, usage: result.usage };
}
