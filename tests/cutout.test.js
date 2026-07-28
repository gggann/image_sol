/* BiRefNet 주소, 상태 확인과 상품 분리 요청 흐름을 검증한다. */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");

function createContext(fetchImpl = fetch) {
  const storage = {};
  const chrome = {
    storage: {
      local: {
        async get(defaults) { return { ...defaults, ...storage }; },
        async set(values) { Object.assign(storage, values); }
      }
    }
  };
  const context = vm.createContext({
    chrome,
    console,
    URL,
    TextEncoder,
    Uint8Array,
    Blob,
    FormData,
    Response,
    fetch: fetchImpl,
    btoa,
    crypto: crypto.webcrypto,
    setTimeout,
    clearTimeout
  });
  for (const file of ["bg/core.js", "bg/cutout.js"]) {
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
  }
  return context;
}

test("BiRefNet API 주소를 정규화하고 위험한 형식을 거부한다", () => {
  const { cutout } = createContext().TBIS;
  assert.equal(cutout.normalizeApiBase("http://10.240.129.15:8765/"), "http://10.240.129.15:8765");
  assert.equal(cutout.normalizeApiBase(""), "http://10.240.129.15:8765");
  assert.throws(() => cutout.normalizeApiBase("ftp://127.0.0.1:8765"), /http/);
  assert.throws(() => cutout.normalizeApiBase("http://user:pass@127.0.0.1:8765"), /인증 정보/);
});

test("상품 이미지를 multipart로 전송하고 모든 투명 PNG를 회수한다", async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const value = String(url);
    calls.push({ url: value, options });
    if (value.startsWith("data:")) return fetch(value);
    if (value === "https://shop.example/product.jpg") {
      return new Response(new Blob([Uint8Array.from([1, 2, 3])], { type: "image/jpeg" }), {
        status: 200,
        headers: { "content-type": "image/jpeg" }
      });
    }
    if (value.endsWith("/health")) {
      return new Response(JSON.stringify({ status: "ok", backend: "birefnet", device: "cuda", modelLoaded: true }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
    if (value.endsWith("/v1/separate")) {
      assert.equal(options.method, "POST");
      assert.ok(options.body instanceof FormData);
      assert.equal(options.body.get("min_area"), "0");
      return new Response(JSON.stringify({
        requestId: "abc",
        processingMs: 120,
        source: { width: 100, height: 80 },
        objects: [
          { name: "상품 영역 1", labelNum: 1, width: 40, height: 50, imageUrl: "http://127.0.0.1:8765/v1/results/abc/1.png" },
          { name: "상품 영역 2", labelNum: 2, width: 30, height: 20, imageUrl: "http://127.0.0.1:8765/v1/results/abc/2.png" }
        ]
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (value.includes("/v1/results/")) {
      return new Response(new Blob([Uint8Array.from([137, 80, 78, 71])], { type: "image/png" }), {
        status: 200,
        headers: { "content-type": "image/png" }
      });
    }
    throw new Error(`unexpected fetch: ${value}`);
  };
  const { cutout } = createContext(fetchImpl).TBIS;
  const result = await cutout.separate({ imageUrl: "https://shop.example/product.jpg" });

  assert.equal(result.requestId, "abc");
  assert.equal(result.objects.length, 2);
  assert.match(result.sourceDataUrl, /^data:image\/jpeg;base64,/);
  result.objects.forEach((object, index) => {
    assert.match(object.dataUrl, /^data:image\/png;base64,/);
    assert.equal(object.downloadName, `product-${index + 1}.png`);
  });
  assert.equal(calls.filter((call) => call.url.includes("/v1/results/")).length, 2);
});

test("준비되지 않은 모델은 분리 전에 명확한 오류를 반환한다", async () => {
  const context = createContext(async () => new Response(JSON.stringify({ modelLoaded: false }), {
    status: 200,
    headers: { "content-type": "application/json" }
  }));
  await assert.rejects(
    context.TBIS.cutout.checkHealth("http://127.0.0.1:8765"),
    /모델이 아직 준비되지 않았습니다/
  );
});

test("이전 localhost 설정을 기본 LAN API 주소로 이전한다", async () => {
  const context = createContext();
  await context.TBIS.cutout.saveSettings({ apiBase: "http://127.0.0.1:8765" });
  const settings = await context.TBIS.cutout.getSettings();
  assert.equal(settings.apiBase, "http://10.240.129.15:8765");
});
