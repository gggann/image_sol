/* 백그라운드 초기화가 필요한 리스너를 정확히 등록하는지 확인한다. */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");

function makeEvent() {
  return {
    listeners: [],
    addListener(listener) { this.listeners.push(listener); },
    removeListener(listener) {
      this.listeners = this.listeners.filter((item) => item !== listener);
    }
  };
}

test("백그라운드 초기화가 메시지와 우클릭 리스너를 등록한다", async () => {
  const chrome = {
    runtime: { id: "test-extension", lastError: null, onMessage: makeEvent(), onInstalled: makeEvent() },
    contextMenus: { onClicked: makeEvent(), removeAll(callback) { callback(); }, create() {} },
    tabs: { onUpdated: makeEvent(), onRemoved: makeEvent() },
    storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} } }
  };
  const context = vm.createContext({
    chrome,
    console,
    URL,
    URLSearchParams,
    TextEncoder,
    Uint8Array,
    Blob,
    fetch,
    btoa,
    crypto: crypto.webcrypto,
    setTimeout,
    clearTimeout
  });

  for (const file of ["bg/core.js", "bg/mapi.js", "bg/cutout.js", "bg/search.js"]) {
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
  }
  context.TBIS.search.init();
  await Promise.resolve();

  assert.equal(chrome.runtime.onMessage.listeners.length, 1);
  assert.equal(chrome.runtime.onInstalled.listeners.length, 1);
  assert.equal(chrome.contextMenus.onClicked.listeners.length, 1);

  const settings = await new Promise((resolve) => {
    const keepChannelOpen = chrome.runtime.onMessage.listeners[0](
      { type: "TBIS_GET_CUTOUT_SETTINGS" },
      {},
      resolve
    );
    assert.equal(keepChannelOpen, true);
  });
  assert.equal(settings.ok, true);
  assert.equal(settings.result.apiBase, "http://10.240.129.15:8765");
});
