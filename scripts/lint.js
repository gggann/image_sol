/* 외부 패키지 없이 문법, 매니페스트 참조, 제외 기능 혼입을 검사한다. */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : walk(target);
    return [target];
  });
}

const files = walk(root);
const javaScriptFiles = files.filter((file) => file.endsWith(".js"));
for (const file of javaScriptFiles) {
  new vm.Script(fs.readFileSync(file, "utf8"), { filename: file });
}

const manifestPath = path.join(root, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
if (manifest.manifest_version !== 3) throw new Error("Manifest V3가 아닙니다.");

const referencedFiles = [
  manifest.background?.service_worker,
  manifest.action?.default_popup,
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
  ...manifest.content_scripts.flatMap((script) => [...(script.css || []), ...(script.js || [])])
].filter(Boolean);
for (const file of referencedFiles) {
  if (!fs.existsSync(path.join(root, file))) throw new Error(`매니페스트 참조 파일이 없습니다: ${file}`);
}

const runtimeFiles = [
  "manifest.json",
  "background.js",
  "bg/core.js",
  "bg/mapi.js",
  "bg/cutout.js",
  "bg/search.js",
  "content_product.js",
  "content_taobao.js",
  "popup.html",
  "popup.js"
].map((file) => path.join(root, file));
const forbidden = /TBIS_BATCH|TBIS_EXTRACT_PRODUCT_IMAGE|open-batch|batch\.html|image_similarity|name_match|批量检测|대량 경쟁상품/i;
for (const file of runtimeFiles) {
  const source = fs.readFileSync(file, "utf8");
  if (forbidden.test(source)) {
    throw new Error(`제외 대상 기능이 런타임에 포함되었습니다: ${path.relative(root, file)}`);
  }
  if (/^\s*\(\s*(?:function\b|(?:async\s*)?\([^)]*\)\s*=>)|^\s*[!+~-]\s*function\b/m.test(source)) {
    throw new Error(`IIFE 패턴이 포함되었습니다: ${path.relative(root, file)}`);
  }
}

console.log(`${javaScriptFiles.length}개 JavaScript 파일과 manifest.json 검사를 통과했습니다.`);
