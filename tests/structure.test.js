/* 확장 프로그램의 필수 파일과 제외 범위를 검증한다. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));

test("Manifest V3 필수 진입점이 모두 존재한다", () => {
  const files = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...Object.values(manifest.icons || {}),
    ...Object.values(manifest.action.default_icon || {}),
    ...manifest.content_scripts.flatMap((script) => [...(script.js || []), ...(script.css || [])])
  ];
  assert.equal(manifest.manifest_version, 3);
  assert.ok(
    manifest.content_scripts[0].matches.includes("https://detail.tmall.hk/*"),
    "Tmall Global 상세 페이지가 주입 대상이어야 합니다."
  );
  assert.ok(
    manifest.content_scripts[0].matches.includes("https://item.jd.com/*"),
    "JD 상품 상세 페이지가 주입 대상이어야 합니다."
  );
  files.forEach((file) => assert.ok(fs.existsSync(path.join(root, file)), file));
});

test("확장 아이콘 크기와 투명 PNG 파일이 모두 선언된다", () => {
  for (const size of ["16", "32", "48", "128"]) {
    assert.equal(manifest.icons[size], `assets/icon-${size}.png`);
    assert.equal(manifest.action.default_icon[size], `assets/icon-${size}.png`);
  }
});

test("런타임에 일괄 처리 기능이 포함되지 않는다", () => {
  const runtimeFiles = [
    "manifest.json",
    "background.js",
    "bg/core.js",
    "bg/mapi.js",
    "bg/cutout.js",
    "bg/search.js",
    "content_product.js",
    "content_copy.js",
    "content_taobao.js",
    "popup.html",
    "popup.js"
  ];
  const forbidden = /TBIS_BATCH|TBIS_EXTRACT_PRODUCT_IMAGE|open-batch|batch\.html|image_similarity|name_match|批量检测|대량 경쟁상품/i;
  runtimeFiles.forEach((file) => {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), "utf8"), forbidden, file);
  });
});

test("런타임 코드에 IIFE 패턴이 없다", () => {
  const runtimeFiles = [
    "background.js",
    "bg/core.js",
    "bg/mapi.js",
    "bg/cutout.js",
    "bg/search.js",
    "content_product.js",
    "content_copy.js",
    "content_taobao.js",
    "popup.js"
  ];
  const iife = /^\s*\(\s*(?:function\b|(?:async\s*)?\([^)]*\)\s*=>)|^\s*[!+~-]\s*function\b/m;
  runtimeFiles.forEach((file) => {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), "utf8"), iife, file);
  });
});

test("天猫 구분은 셀러명 색상과 카드 테두리를 사용한다", () => {
  const script = fs.readFileSync(path.join(root, "content_product.js"), "utf8");
  const style = fs.readFileSync(path.join(root, "content.css"), "utf8");

  assert.doesNotMatch(script, /tbis-card-mall-badge/);
  assert.doesNotMatch(style, /tbis-card-mall-badge/);
  assert.match(style, /\.tbis-product-card\.tmall/);
  assert.match(style, /\.tbis-product-card\.global/);
  assert.match(style, /\.tbis-card-shop\.tmall/);
  assert.match(style, /\.tbis-card-shop\.global/);
});

test("검색 버튼은 반투명 엔진 그룹으로 구성된다", () => {
  const script = fs.readFileSync(path.join(root, "content_product.js"), "utf8");
  const style = fs.readFileSync(path.join(root, "content.css"), "utf8");

  assert.match(script, /createButtonGroup\("상품 이미지"/);
  assert.match(script, /createButtonGroup\("영역 캡처"/);
  assert.match(script, /button\.dataset\.engine = mode\.engine/);
  assert.match(style, /backdrop-filter:\s*blur/);
  assert.match(style, /\.tbis-product-search-button:focus-visible/);
});

test("상품 분리는 명시 버튼과 원본 비교 패널로 제공된다", () => {
  const script = fs.readFileSync(path.join(root, "content_product.js"), "utf8");
  const style = fs.readFileSync(path.join(root, "content.css"), "utf8");
  const background = fs.readFileSync(path.join(root, "background.js"), "utf8");

  assert.match(script, /TBIS_SEPARATE_PRODUCT_IMAGE/);
  assert.match(script, /createButtonGroup\("BiRefNet"/);
  assert.match(script, /tbis-cutout-comparison/);
  assert.match(style, /\.tbis-cutout-result-grid/);
  assert.match(background, /bg\/cutout\.js/);
});

test("분리 결과는 검색, 저장, 큰 미리보기 액션을 제공하고 전체 이미지가 보인다", () => {
  const script = fs.readFileSync(path.join(root, "content_product.js"), "utf8");
  const style = fs.readFileSync(path.join(root, "content.css"), "utf8");

  assert.match(script, /data-cutout-action="taobao"/);
  assert.match(script, /data-cutout-action="mapi"/);
  assert.match(script, /function runCutoutSearch/);
  assert.match(script, /function openCutoutModal/);
  assert.match(script, /tbis-cutout-modal-stage/);
  assert.match(style, /\.tbis-cutout-modal\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  assert.match(style, /object-fit:\s*contain\s*!important/);
  assert.match(style, /\.tbis-cutout-card-actions/);
});

test("JD 콘텐츠 스크립트는 상품 상세 호스트에만 주입된다", () => {
  const matches = manifest.content_scripts[0].matches;
  const script = fs.readFileSync(path.join(root, "content_product.js"), "utf8");

  assert.ok(!matches.includes("https://*.jd.com/*"));
  assert.ok(!matches.includes("https://*.jd.hk/*"));
  assert.ok(!matches.includes("https://*.360buy.com/*"));
  assert.match(script, /isSupportedProductPage\(\)/);
  assert.match(script, /document\.body \|\| document\.documentElement/);
  assert.doesNotMatch(script, /new MutationObserver\(schedule\)\.observe\(document\.documentElement/);
});
