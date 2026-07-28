/* 로컬 BiRefNet API 연결, 상품 분리와 투명 PNG 수집을 담당한다. */
"use strict";

globalThis.TBIS = globalThis.TBIS || {};

{
  const DEFAULT_API_BASE = "http://10.240.129.15:8765";
  const LEGACY_API_BASE = "http://127.0.0.1:8765";
  const API_BASE_KEY = "tbis_cutout_api_base";
  const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
  const SUPPORTED_UPLOAD_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
  let requestTail = Promise.resolve();

  function normalizeApiBase(value) {
    const input = String(value || DEFAULT_API_BASE).trim();
    let url;
    try {
      url = new URL(input);
    } catch (_) {
      throw new Error("BiRefNet API 주소가 올바르지 않습니다.");
    }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error("BiRefNet API 주소는 인증 정보가 없는 http(s) 주소여야 합니다.");
    }
    return url.toString().replace(/\/$/, "");
  }

  async function getSettings() {
    const saved = await chrome.storage.local.get(API_BASE_KEY);
    const current = saved[API_BASE_KEY];
    const apiBase = !current || normalizeApiBase(current) === LEGACY_API_BASE
      ? DEFAULT_API_BASE
      : normalizeApiBase(current);
    if (current !== apiBase) await chrome.storage.local.set({ [API_BASE_KEY]: apiBase });
    return { apiBase };
  }

  async function saveSettings(settings = {}) {
    const apiBase = normalizeApiBase(settings.apiBase);
    await chrome.storage.local.set({ [API_BASE_KEY]: apiBase });
    return { apiBase };
  }

  async function readPayload(response) {
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (_) {
      return text;
    }
  }

  function getApiError(response, payload, fallback) {
    const code = payload?.error?.code || `HTTP_${response.status}`;
    const message = payload?.error?.message || (typeof payload === "string" ? payload.slice(0, 500) : fallback);
    return new Error(`${code}: ${message}`);
  }

  async function checkHealth(apiBaseValue) {
    const apiBase = normalizeApiBase(apiBaseValue || (await getSettings()).apiBase);
    let response;
    try {
      response = await fetch(`${apiBase}/health`, { cache: "no-store" });
    } catch (_) {
      throw new Error(`BiRefNet API에 연결할 수 없습니다. 실행 상태와 주소(${apiBase})를 확인해 주세요.`);
    }
    const payload = await readPayload(response);
    if (!response.ok) throw getApiError(response, payload, "상태 확인에 실패했습니다.");
    if (!payload?.modelLoaded) throw new Error("BiRefNet 모델이 아직 준비되지 않았습니다. 잠시 후 다시 시도해 주세요.");
    return {
      apiBase,
      status: payload.status || "ok",
      backend: payload.backend || "birefnet",
      device: payload.device || "",
      modelLoaded: true,
      version: payload.version || ""
    };
  }

  async function convertToPng(blob) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext("2d").drawImage(bitmap, 0, 0);
      return await canvas.convertToBlob({ type: "image/png" });
    } catch (_) {
      throw new Error("브라우저가 이 이미지 형식을 PNG로 변환하지 못했습니다.");
    } finally {
      bitmap?.close?.();
    }
  }

  async function prepareUpload(prepared) {
    const blob = await (await fetch(prepared.dataUrl)).blob();
    if (SUPPORTED_UPLOAD_TYPES.has(blob.type)) {
      return { blob, fileName: prepared.fileName };
    }
    const png = await convertToPng(blob);
    if (png.size > MAX_IMAGE_BYTES) {
      throw new Error("PNG 변환 후 이미지가 20 MiB를 초과했습니다. 더 작은 이미지를 사용해 주세요.");
    }
    return { blob: png, fileName: "product-image.png" };
  }

  async function downloadObjects(objects) {
    return Promise.all(objects.map(async (object, index) => {
      let response;
      try {
        response = await fetch(object.imageUrl, { cache: "no-store" });
      } catch (_) {
        throw new Error(`분리된 상품 ${index + 1} 이미지를 가져오지 못했습니다.`);
      }
      if (!response.ok) throw new Error(`분리된 상품 ${index + 1} 다운로드 실패: HTTP ${response.status}`);
      const blob = await response.blob();
      return {
        ...object,
        dataUrl: await TBIS.core.blobToDataUrl(blob),
        downloadName: `product-${object.labelNum || index + 1}.png`
      };
    }));
  }

  async function separateOnce(payload = {}) {
    if (!payload.imageUrl) throw new Error("분리할 상품 이미지를 찾지 못했습니다.");
    const { apiBase } = await getSettings();
    const prepared = await TBIS.core.prepareImage(payload.imageUrl, MAX_IMAGE_BYTES);
    const [health, upload] = await Promise.all([
      checkHealth(apiBase),
      prepareUpload(prepared)
    ]);
    const form = new FormData();
    form.append("image", upload.blob, upload.fileName || "product-image.png");
    form.append("min_area", "0");

    let response;
    try {
      response = await fetch(`${apiBase}/v1/separate`, {
        method: "POST",
        body: form
      });
    } catch (_) {
      throw new Error("BiRefNet 상품 분리 요청을 보내지 못했습니다.");
    }
    const result = await readPayload(response);
    if (!response.ok) throw getApiError(response, result, "상품 분리에 실패했습니다.");
    if (!Array.isArray(result?.objects)) throw new Error("BiRefNet API 응답에 objects 배열이 없습니다.");

    return {
      requestId: result.requestId || "",
      processingMs: Number(result.processingMs) || 0,
      expiresAt: result.expiresAt || "",
      source: result.source || {},
      parameters: result.parameters || {},
      sourceDataUrl: prepared.dataUrl,
      health,
      objects: await downloadObjects(result.objects)
    };
  }

  function separate(payload) {
    const run = requestTail.catch(() => {}).then(() => separateOnce(payload));
    requestTail = run.catch(() => {});
    return run;
  }

  TBIS.cutout = {
    DEFAULT_API_BASE,
    normalizeApiBase,
    getSettings,
    saveSettings,
    checkHealth,
    separate
  };
}
