/* 이미지 검색, 화면 캡처, 우클릭 메뉴와 메시지 연결을 담당한다. */
"use strict";

{
  const SEARCH_URL = "https://s.taobao.com/search?imgfile=&js=1&q=&search_type=item&sourceId=tb.index&ie=utf8";
  const PENDING_PREFIX = "tbis_pending_upload_";
  const PENDING_TTL = 10 * 60 * 1000;
  const MAX_PENDING_BYTES = 6 * 1024 * 1024;
  const MENU_ID = "tbis-search-image";
  const watches = new Map();

  const pendingKey = (requestId) => `${PENDING_PREFIX}${requestId}`;
  const requestId = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  async function removeExpiredPending() {
    const all = await chrome.storage.local.get(null);
    const expired = Object.entries(all)
      .filter(([key, value]) => key.startsWith(PENDING_PREFIX) && Date.now() - Number(value?.createdAt || 0) > PENDING_TTL)
      .map(([key]) => key);
    if (expired.length) await chrome.storage.local.remove(expired);
  }

  function clearWatch(id) {
    watches.get(id)?.();
  }

  function watchTab(tabId, id) {
    clearWatch(id);
    const timer = setTimeout(async () => {
      await chrome.storage.local.remove(pendingKey(id)).catch(() => {});
      cleanup();
    }, PENDING_TTL);

    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId !== tabId || changeInfo.status !== "complete") return;
      chrome.tabs.sendMessage(tabId, { type: "TBIS_UPLOAD_IMAGE", requestId: id }).catch(() => {});
    };
    const onRemoved = (removedTabId) => {
      if (removedTabId !== tabId) return;
      chrome.storage.local.remove(pendingKey(id)).catch(() => {});
      cleanup();
    };
    const cleanup = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      watches.delete(id);
    };

    watches.set(id, cleanup);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  }

  async function startImageSearch(payload) {
    if (!payload.imageUrl) throw new Error("검색할 이미지를 찾지 못했습니다.");
    await removeExpiredPending();
    const prepared = await TBIS.core.prepareImage(payload.imageUrl, MAX_PENDING_BYTES);
    const id = requestId();
    const url = `${SEARCH_URL}&tbis_request_id=${encodeURIComponent(id)}`;
    const tab = await chrome.tabs.create({ url, active: true });
    const pending = {
      ...prepared,
      requestId: id,
      targetTabId: tab.id,
      pageUrl: payload.pageUrl || "",
      title: payload.title || "",
      source: payload.source || "",
      createdAt: Date.now()
    };

    try {
      await chrome.storage.local.set({ [pendingKey(id)]: pending });
      watchTab(tab.id, id);
      return { tabId: tab.id, requestId: id, searchUrl: url };
    } catch (error) {
      await chrome.tabs.remove(tab.id).catch(() => {});
      throw error;
    }
  }

  async function getPendingUpload(id) {
    if (!id) throw new Error("requestId가 없습니다.");
    const key = pendingKey(id);
    const pending = (await chrome.storage.local.get(key))[key];
    if (!pending) return null;
    if (Date.now() - Number(pending.createdAt || 0) <= PENDING_TTL) return pending;
    await chrome.storage.local.remove(key);
    clearWatch(id);
    return null;
  }

  async function completePendingUpload(id) {
    if (!id) return;
    await chrome.storage.local.remove(pendingKey(id));
    clearWatch(id);
  }

  async function startMapiSearch(payload) {
    if (!payload.imageUrl) throw new Error("검색할 이미지를 찾지 못했습니다.");
    const id = requestId();
    const base = {
      requestId: id,
      pageUrl: payload.pageUrl || "",
      title: payload.title || "",
      productTitle: payload.productTitle || "",
      productPrice: payload.productPrice || "",
      source: payload.source || "",
      createdAt: Date.now()
    };

    try {
      const prepared = await TBIS.core.prepareImage(payload.imageUrl);
      const result = await TBIS.mapi.search(await TBIS.core.resizeForMapi(prepared.dataUrl));
      return { requestId: id, ok: true, record: { ...base, ok: true, ...result } };
    } catch (error) {
      return {
        requestId: id,
        ok: false,
        record: { ...base, ok: false, error: error?.message || String(error) }
      };
    }
  }

  function normalizeRect(rect = {}) {
    const viewportWidth = Math.max(1, Number(rect.viewportWidth) || 1);
    const viewportHeight = Math.max(1, Number(rect.viewportHeight) || 1);
    const x = Math.max(0, Math.min(viewportWidth - 1, Number(rect.x) || 0));
    const y = Math.max(0, Math.min(viewportHeight - 1, Number(rect.y) || 0));
    const right = Math.min(viewportWidth, x + Math.max(1, Number(rect.width) || 1));
    const bottom = Math.min(viewportHeight, y + Math.max(1, Number(rect.height) || 1));
    return { x, y, width: right - x, height: bottom - y, viewportWidth, viewportHeight };
  }

  function captureVisibleTab(windowId) {
    return new Promise((resolve, reject) => {
      chrome.tabs.captureVisibleTab(windowId, { format: "png" }, (dataUrl) => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else if (!dataUrl) reject(new Error("화면 캡처에 실패했습니다."));
        else resolve(dataUrl);
      });
    });
  }

  async function captureSelection(message, sender) {
    if (sender.tab?.windowId == null) throw new Error("캡처할 탭을 찾지 못했습니다.");
    const rect = normalizeRect(message.rect);
    const screenshot = await captureVisibleTab(sender.tab.windowId);
    const bitmap = await createImageBitmap(await (await fetch(screenshot)).blob());
    try {
      const scaleX = bitmap.width / rect.viewportWidth;
      const scaleY = bitmap.height / rect.viewportHeight;
      const sourceX = Math.max(0, Math.round(rect.x * scaleX));
      const sourceY = Math.max(0, Math.round(rect.y * scaleY));
      const width = Math.max(1, Math.min(bitmap.width - sourceX, Math.round(rect.width * scaleX)));
      const height = Math.max(1, Math.min(bitmap.height - sourceY, Math.round(rect.height * scaleY)));
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext("2d").drawImage(bitmap, sourceX, sourceY, width, height, 0, 0, width, height);
      return {
        imageUrl: await TBIS.core.blobToDataUrl(await canvas.convertToBlob({ type: "image/png" })),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      };
    } finally {
      bitmap.close?.();
    }
  }

  function normalizePayload(message, sender) {
    return {
      imageUrl: TBIS.core.normalizeImageUrl(message.imageUrl),
      pageUrl: message.pageUrl || sender.tab?.url || "",
      title: message.title || sender.tab?.title || "",
      productTitle: message.productTitle || "",
      productPrice: message.productPrice || "",
      source: message.source || "content"
    };
  }

  function bindMessages() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      const tasks = {
        TBIS_CAPTURE_SELECTION_IMAGE: () => captureSelection(message, sender),
        TBIS_CHECK_CUTOUT_HEALTH: () => TBIS.cutout.checkHealth(message.apiBase),
        TBIS_GET_CUTOUT_SETTINGS: () => TBIS.cutout.getSettings(),
        TBIS_SAVE_CUTOUT_SETTINGS: () => TBIS.cutout.saveSettings(message),
        TBIS_SEPARATE_PRODUCT_IMAGE: () => TBIS.cutout.separate(normalizePayload(message, sender)),
        TBIS_GET_PENDING_UPLOAD: () => getPendingUpload(message.requestId),
        TBIS_COMPLETE_PENDING_UPLOAD: () => completePendingUpload(message.requestId),
        TBIS_SEARCH_IMAGE: () => startImageSearch(normalizePayload(message, sender)),
        TBIS_MAPI_SEARCH_IMAGE: () => startMapiSearch(normalizePayload(message, sender))
      };
      const task = tasks[message?.type];
      if (!task) return false;

      task()
        .then((result) => sendResponse({ ok: true, result }))
        .catch((error) => sendResponse({ ok: false, error: error?.message || String(error) }));
      return true;
    });
  }

  function createMenu() {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: MENU_ID,
        title: "Taobao 이미지 검색",
        contexts: ["image"]
      });
    });
  }

  function bindContextMenu() {
    chrome.runtime.onInstalled.addListener(createMenu);
    chrome.contextMenus.onClicked.addListener((info, tab) => {
      if (info.menuItemId !== MENU_ID) return;
      startImageSearch({
        imageUrl: info.srcUrl || info.linkUrl || "",
        pageUrl: tab?.url || "",
        title: tab?.title || "",
        source: "contextMenu"
      }).catch((error) => console.warn("[tbis] 우클릭 이미지 검색 실패", error));
    });
  }

  function init() {
    bindMessages();
    bindContextMenu();
    removeExpiredPending().catch(() => {});
  }

  TBIS.search = { init };
}
