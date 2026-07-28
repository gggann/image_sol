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

test("투명 분리 이미지를 mapi용 JPEG로 바꿀 때 흰 배경을 먼저 합성한다", async () => {
  const operations = [];
  context.createImageBitmap = async () => ({ width: 100, height: 200, close() {} });
  context.OffscreenCanvas = class {
    constructor(width, height) {
      operations.push(["canvas", width, height]);
    }

    getContext() {
      return {
        set fillStyle(value) { operations.push(["fillStyle", value]); },
        fillRect(...args) { operations.push(["fillRect", ...args]); },
        drawImage(...args) { operations.push(["drawImage", ...args.slice(1)]); }
      };
    }

    async convertToBlob() {
      return new Blob([Uint8Array.from([1, 2, 3])], { type: "image/jpeg" });
    }
  };

  const result = await core.resizeForMapi("data:image/png;base64,iVBORw0KGgo=");
  assert.match(result, /^data:image\/jpeg;base64,/);
  assert.deepEqual(operations.slice(0, 3), [
    ["canvas", 100, 200],
    ["fillStyle", "#fff"],
    ["fillRect", 0, 0, 100, 200]
  ]);
  assert.equal(operations[3][0], "drawImage");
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

test("Taobao 일반 셀러(Bene小铺, 泰真实 등)의 상품 제목에 '直邮'나 '海外' 키워드가 들어있어도 天猫国际(global)로 오판하지 않는다", () => {
  const products = mapi.normalizeProducts([
    {
      item_id: "500",
      title: "韩国直邮Nucare控糖低卡羊羹...",
      auctionURL: "//item.taobao.com/item.htm?id=500",
      shopInfo: { title: "Bene小铺" }
    },
    {
      item_id: "600",
      title: "泰国直邮【68元包邮】711款handyherb...",
      auctionURL: "//item.taobao.com/item.htm?id=600",
      shopInfo: { title: "泰真实" }
    }
  ]);

  assert.equal(products[0].tmallType, "");
  assert.equal(products[1].tmallType, "");
});

test("content_copy.js가 npcitem.jd.hk 스타일 DOM에서 판매가격과 행사가격을 정확히 추출하고 복사 문자열을 생성한다", () => {
  const windowContext = vm.createContext({
    location: { href: "https://npcitem.jd.hk/10225564455749.html?shshshfpx=13bffa2c" },
    document: {
      querySelector(selector) {
        if (selector === ".product-price--gray-line-through") {
          return { textContent: "¥77.98", getAttribute: () => null, closest: () => null };
        }
        if (selector === ".product-price--main .product-price--value") {
          return { textContent: "63.58", getAttribute: () => null, closest: () => null };
        }
        return null;
      },
      querySelectorAll(selector) {
        if (selector === ".product-price--main .product-price--value") {
          return [{ textContent: "63.58", getAttribute: () => null, closest: () => null }];
        }
        return [];
      }
    },
    navigator: {}
  });

  vm.runInContext(fs.readFileSync(path.join(root, "content_copy.js"), "utf8"), windowContext);
  const { sellPrice, promoPrice } = windowContext.__tbisExtractProductPrices();
  assert.equal(sellPrice, "77.98");
  assert.equal(promoPrice, "63.58");

  const formatted = windowContext.__tbisFormatCopyString(windowContext.location.href, sellPrice, promoPrice);
  assert.equal(formatted, "https://npcitem.jd.hk/10225564455749.html?shshshfpx=13bffa2c\t77.98\t63.58\t");
});

test("content_copy.js가 detail.tmall.hk, detail.tmall.com, item.taobao.com DOM 구조에서 행사가격과 판매가격(subPrice)을 정확히 추출한다", () => {
  const cases = [
    {
      url: "https://detail.tmall.hk/hk/item.htm?id=1",
      subPriceText: "优惠前￥99",
      highlightText: "平台加补后￥72",
      expectedSell: "99",
      expectedPromo: "72"
    },
    {
      url: "https://detail.tmall.com/item.htm?id=2",
      subPriceText: "优惠前￥74.9",
      highlightText: "店铺优惠后￥64.9",
      expectedSell: "74.9",
      expectedPromo: "64.9"
    },
    {
      url: "https://item.taobao.com/item.htm?id=3",
      subPriceText: "优惠前￥8.03",
      highlightText: "店铺优惠后￥7.03",
      expectedSell: "8.03",
      expectedPromo: "7.03"
    }
  ];

  for (const c of cases) {
    const windowContext = vm.createContext({
      location: { href: c.url },
      document: {
        querySelector(selector) {
          if (selector === "[class*='subPrice--']") {
            return { textContent: c.subPriceText, getAttribute: () => null, closest: () => null };
          }
          if (selector === "[class*='highlightPrice--']") {
            return { textContent: c.highlightText, getAttribute: () => null, closest: () => null };
          }
          return null;
        },
        querySelectorAll(selector) {
          if (selector === "[class*='highlightPrice--']") {
            return [{ textContent: c.highlightText, getAttribute: () => null, closest: () => null }];
          }
          return [];
        }
      },
      navigator: {}
    });

    vm.runInContext(fs.readFileSync(path.join(root, "content_copy.js"), "utf8"), windowContext);
    const { sellPrice, promoPrice } = windowContext.__tbisExtractProductPrices();
    assert.equal(sellPrice, c.expectedSell);
    assert.equal(promoPrice, c.expectedPromo);

    const formatted = windowContext.__tbisFormatCopyString(c.url, sellPrice, promoPrice);
    assert.equal(formatted, `${c.url}\t${c.expectedSell}\t${c.expectedPromo}\t`);
  }
});

test("content_copy.js가 subTitleInnerWrap DOM 구조에서 '已售 400+', '已售 1万+' 등 판매량에서 순수 숫자(400, 10000 등)만 정확히 추출한다", () => {
  const salesCases = [
    { text: "已售 1000+", expected: "1000" },
    { text: "已售 400+", expected: "400" },
    { text: "已售 1万+", expected: "10000" }
  ];

  for (const item of salesCases) {
    const windowContext = vm.createContext({
      location: { href: "https://item.taobao.com/item.htm?id=99" },
      document: {
        querySelector() { return null; },
        querySelectorAll(selector) {
          if (selector === "[class*='subTitleInnerWrap--']") {
            return [{ textContent: item.text, closest: () => null }];
          }
          return [];
        }
      },
      navigator: {}
    });

    vm.runInContext(fs.readFileSync(path.join(root, "content_copy.js"), "utf8"), windowContext);
    const sales = windowContext.__tbisExtractSalesVolume();
    assert.equal(sales, item.expected);

    const formatted = windowContext.__tbisFormatCopyString("https://item.taobao.com/item.htm?id=99", "74.9", "64.9", sales);
    assert.equal(formatted, `https://item.taobao.com/item.htm?id=99\t74.9\t64.9\t${item.expected}`);
  }
});
