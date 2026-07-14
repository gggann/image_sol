/* Taobao 검색 페이지에서 대기 중인 이미지를 자동으로 업로드한다. */
"use strict";

{
  const HANDLED_PREFIX = "tbis_handled_";
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  if (!window.__TBIS_TAOBAO_LOADED__) {
    window.__TBIS_TAOBAO_LOADED__ = true;
    initializeTaobaoContent();
  }

  function initializeTaobaoContent() {
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === "TBIS_UPLOAD_IMAGE") uploadPendingImage(message.requestId);
    });

    const initialRequestId = new URL(location.href).searchParams.get("tbis_request_id");
    if (initialRequestId) setTimeout(() => uploadPendingImage(initialRequestId), 800);
  }

  async function uploadPendingImage(requestId) {
    if (!requestId || !isSearchPage()) return;
    const handledKey = `${HANDLED_PREFIX}${requestId}`;
    if (sessionStorage.getItem(handledKey)) return;

    try {
      const response = await chrome.runtime.sendMessage({
        type: "TBIS_GET_PENDING_UPLOAD",
        requestId
      });
      const pending = response?.ok ? response.result : null;
      if (!pending?.dataUrl || pending.requestId !== requestId) return;

      sessionStorage.setItem(handledKey, "1");
      const input = await findUploadInput();
      if (!input) throw new Error("Taobao 이미지 업로드 입력창을 찾지 못했습니다.");

      const before = getDialogState();
      input.files = makeFileList(pending);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      if (!await waitForUploadReady(before)) {
        throw new Error("이미지 미리보기가 준비되지 않았습니다.");
      }
      if (!await clickSearchButton()) {
        throw new Error("Taobao 이미지 검색 버튼을 찾지 못했습니다.");
      }

      const completion = await chrome.runtime.sendMessage({
        type: "TBIS_COMPLETE_PENDING_UPLOAD",
        requestId
      });
      if (!completion?.ok) throw new Error(completion?.error || "업로드 정보를 정리하지 못했습니다.");
    } catch (error) {
      sessionStorage.removeItem(handledKey);
      console.warn("[tbis] Taobao 이미지 자동 업로드 실패", error);
    }
  }

  function isSearchPage() {
    return location.protocol === "https:"
      && location.hostname === "s.taobao.com"
      && location.pathname.startsWith("/search");
  }

  async function findUploadInput() {
    for (const wait of [0, 900, 1400]) {
      if (wait) await delay(wait);
      const input = document.getElementById("image-search-custom-file-input")
        || [...document.querySelectorAll("input[type='file']")].find(isImageInput);
      if (input) return input;
      clickCameraControl();
    }
    return null;
  }

  function isImageInput(input) {
    const text = [input.accept, input.name, input.id, input.className].join(" ").toLowerCase();
    return !input.accept || /image|img|pic|photo|file/.test(text);
  }

  function clickCameraControl() {
    const selectors = [
      "[title*='图片']",
      "[title*='相机']",
      "[aria-label*='图片']",
      "[aria-label*='相机']",
      "[class*='camera']",
      "[class*='image-search']",
      "[class*='imgsearch']",
      "[class*='upload']"
    ];
    for (const selector of selectors) {
      const control = [...document.querySelectorAll(selector)].find(isVisible);
      if (control) {
        control.click();
        return;
      }
    }
  }

  async function waitForUploadReady(before) {
    const startedAt = Date.now();
    let previousSignature = "";
    let stableCount = 0;

    while (Date.now() - startedAt < 15000) {
      await delay(500);
      const state = getDialogState();
      const signature = `${state.previewCount}:${state.completeCount}:${state.maxArea}`;
      stableCount = signature === previousSignature ? stableCount + 1 : 0;
      previousSignature = signature;

      const hasPreview = state.previewCount > before.previewCount || state.previewCount > 0;
      if (hasPreview && state.completeCount >= state.previewCount && isEnabled(state.button) && stableCount) {
        return true;
      }
    }
    return false;
  }

  function getDialogState() {
    const button = findSearchButton();
    const root = button ? findDialogRoot(button) : document.body;
    const images = [...root.querySelectorAll("img")].filter((image) => {
      const rect = image.getBoundingClientRect();
      return rect.width >= 24 && rect.height >= 24 && isVisible(image);
    });
    return {
      button,
      previewCount: images.length,
      completeCount: images.filter((image) => image.complete && image.naturalWidth).length,
      maxArea: images.reduce((max, image) => {
        const rect = image.getBoundingClientRect();
        return Math.max(max, rect.width * rect.height);
      }, 0)
    };
  }

  async function clickSearchButton() {
    for (const wait of [300, 600, 1000]) {
      await delay(wait);
      const button = findSearchButton();
      if (isEnabled(button)) {
        button.click();
        return true;
      }
    }
    return false;
  }

  function findSearchButton() {
    const accepted = new Set(["搜索", "搜同款", "搜索同款", "搜图"]);
    return [...document.querySelectorAll("button, a, input, div, span")]
      .map((element) => {
        const text = getElementText(element).replace(/\s+/g, "");
        const rect = element.getBoundingClientRect();
        if (!accepted.has(text) || rect.width < 36 || rect.height < 24 || !isEnabled(element)) return null;
        const context = findDialogRoot(element).textContent || "";
        const score = (element.tagName === "BUTTON" ? 30 : 0)
          + (rect.top > 100 ? 40 : 0)
          + (/图片搜索|上传|搜同款|搜图/.test(context) ? 80 : 0);
        return { element, score };
      })
      .filter(Boolean)
      .sort((left, right) => right.score - left.score)[0]?.element || null;
  }

  function findDialogRoot(element) {
    let current = element;
    let best = element.parentElement || document.body;
    for (let depth = 0; depth < 6 && current; depth += 1) {
      if (/图片搜索|上传|搜同款/.test(current.textContent || "")) best = current;
      current = current.parentElement;
    }
    return best;
  }

  function getElementText(element) {
    if (element.tagName === "INPUT") return element.value || element.ariaLabel || "";
    return element.textContent || element.ariaLabel || element.title || "";
  }

  function isVisible(element) {
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width >= 8
      && rect.height >= 8
      && style.display !== "none"
      && style.visibility !== "hidden"
      && !element.closest("[aria-hidden='true']");
  }

  function isEnabled(element) {
    if (!element || !isVisible(element)) return false;
    const style = getComputedStyle(element);
    return !element.disabled
      && element.getAttribute("aria-disabled") !== "true"
      && !/disabled|loading/i.test(String(element.className))
      && style.pointerEvents !== "none"
      && Number(style.opacity || 1) >= 0.45;
  }

  function makeFileList(pending) {
    const [header, encoded = ""] = pending.dataUrl.split(",");
    const mimeType = header.match(/data:([^;]+)/)?.[1] || pending.mimeType || "image/jpeg";
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const file = new File([bytes], pending.fileName || "product-image.jpg", { type: mimeType });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    return transfer.files;
  }
}
