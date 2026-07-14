/* 공통 순수 함수와 mapi 응답 정규화를 검증한다. */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const context = vm.createContext({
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

for (const file of ["bg/core.js", "bg/mapi.js"]) {
  vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
}

const { core, mapi } = context.TBIS;

test("MD5가 ASCII와 한글 입력을 정확히 계산한다", () => {
  for (const value of ["abc", "타오바오 이미지 검색"]) {
    const expected = crypto.createHash("md5").update(value).digest("hex");
    assert.equal(core.md5(value), expected);
  }
});

test("JD 이미지 주소를 원본 검색에 적합하게 정규화한다", () => {
  const result = core.normalizeImageUrl("//img10.360buyimg.com/n5/jfs/demo.jpg.avif");
  assert.equal(result, "https://img10.360buyimg.com/n1/jfs/demo.jpg");
});

test("순수 JSON과 JSONP mapi 응답을 모두 읽는다", () => {
  assert.equal(mapi.parseResponse('{"data":{"itemsArray":[]}}').data.itemsArray.length, 0);
  assert.equal(mapi.parseResponse('mtopjsonp1({"data":{"itemsArray":[1]}})').data.itemsArray[0], 1);
});

test("mapi 상품을 중복 없이 화면 표시 형식으로 변환한다", () => {
  const products = mapi.normalizeProducts([
    {
      item_id: "100",
      title: "상품",
      auctionURL: "//detail.tmall.com/item.htm?id=100",
      pic_path: "//img.alicdn.com/demo.jpg",
      priceShow: { price: "19.9" },
      realSales: "3人付款",
      shopInfo: { title: "상점" },
      procity: "上海"
    },
    { item_id: "100", title: "중복" }
  ]);

  assert.equal(products.length, 1);
  assert.equal(products[0].detailUrl, "https://detail.tmall.com/item.htm?id=100");
  assert.equal(products[0].imageUrl, "https://img.alicdn.com/demo.jpg");
  assert.equal(products[0].price, "19.9");
  assert.equal(products[0].tmallType, "normal");
});

test("상점명에 해외 플래그십 신호가 있으면 天猫国际을 우선 판정한다", () => {
  const [product] = mapi.normalizeProducts([{
    item_id: "200",
    title: "韩国进口好丽友蘑古力巧克力饼干",
    auctionURL: "//detail.tmall.com/item.htm?id=200",
    shopInfo: { title: "好丽友ORION海外旗舰店" }
  }]);

  assert.equal(product.tmallType, "global");
});

test("일반 天猫과 Taobao 상품을 구분한다", () => {
  const products = mapi.normalizeProducts([
    {
      item_id: "300",
      title: "일반 天猫 상품",
      auctionURL: "//detail.tmall.com/item.htm?id=300",
      shopInfo: { title: "好丽友麦软专卖店" }
    },
    {
      item_id: "400",
      title: "일반 Taobao 상품",
      auctionURL: "//item.taobao.com/item.htm?id=400",
      shopInfo: { title: "韩国进口食品" }
    }
  ]);

  assert.equal(products[0].tmallType, "normal");
  assert.equal(products[1].tmallType, "");
});
