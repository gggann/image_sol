/* Taobao mapi 인증, 서명, 요청, 상품 정규화를 담당한다. */
"use strict";

{
  const APP_KEY = "12574478";
  const API_URL = "https://h5api.m.taobao.com/h5/mtop.relationrecommend.wirelessrecommend.recommend/2.0/";
  const PC_SIGN_SALT = "6dbd0668a0634ae9badd25d3da236f47";
  const DNR_RULE_ID = 6401;
  let requestTail = Promise.resolve();

  function getCookies(query) {
    return new Promise((resolve, reject) => {
      chrome.cookies.getAll(query, (cookies) => {
        const error = chrome.runtime.lastError;
        if (error && query.partitionKey) resolve([]);
        else if (error) reject(new Error(error.message));
        else resolve(cookies || []);
      });
    });
  }

  async function getTaobaoCookies() {
    const queries = [
      { domain: "taobao.com" },
      { domain: ".taobao.com" },
      { domain: "h5api.m.taobao.com" },
      { domain: "taobao.com", partitionKey: {} },
      { domain: ".taobao.com", partitionKey: {} },
      { domain: "taobao.com", partitionKey: { topLevelSite: "https://taobao.com" } },
      { domain: ".taobao.com", partitionKey: { topLevelSite: "https://taobao.com" } },
      { url: "https://s.taobao.com" },
      { url: "https://h5api.m.taobao.com" }
    ];
    const unique = new Map();
    for (const cookie of (await Promise.all(queries.map(getCookies))).flat()) {
      const previous = unique.get(cookie.name);
      if (!previous || (!previous.partitionKey && cookie.partitionKey)) {
        unique.set(cookie.name, cookie);
      }
    }
    return [...unique.values()];
  }

  async function warmupToken() {
    const timestamp = String(Date.now());
    const query = new URLSearchParams({
      jsv: "2.7.4",
      appKey: APP_KEY,
      t: timestamp,
      sign: "",
      api: "mtop.common.getTimestamp",
      v: "1.0",
      type: "originaljson",
      dataType: "jsonp"
    });
    try {
      await fetch(`https://h5api.m.taobao.com/h5/mtop.common.getTimestamp/1.0/?${query}`, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ data: "{}" }).toString()
      });
    } catch (error) {
      console.warn("[tbis] Taobao 토큰 준비 요청 실패", error);
    }
    await TBIS.core.delay(500);
  }

  async function findToken(timeoutMs = 0) {
    const startedAt = Date.now();
    do {
      const cookies = await getTaobaoCookies();
      const tokenCookie = cookies.find((cookie) => cookie.name === "_m_h5_tk" && cookie.value);
      if (tokenCookie) return { cookies, tokenCookie };
      if (!timeoutMs || Date.now() - startedAt >= timeoutMs) return null;
      await TBIS.core.delay(700);
    } while (true);
  }

  async function waitForTab(tabId, timeoutMs) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      try {
        const tab = await chrome.tabs.get(tabId);
        if (tab.status === "complete") return;
      } catch (_) {
        return;
      }
      await TBIS.core.delay(400);
    }
  }

  async function ensureToken() {
    let state = await findToken();
    if (state) return state;

    await warmupToken();
    state = await findToken();
    if (state) return state;

    const tab = await chrome.tabs.create({ url: "https://s.taobao.com/search", active: false });
    await waitForTab(tab.id, 20000);
    await warmupToken();
    state = await findToken(15000);
    if (state) {
      await chrome.tabs.remove(tab.id).catch(() => {});
      return state;
    }

    await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    const error = new Error("열린 Taobao 탭에서 로그인 또는 인증을 마친 뒤 다시 시도해 주세요.");
    error.verifyUrl = "https://s.taobao.com/search";
    throw error;
  }

  function updateRules(options) {
    return new Promise((resolve, reject) => {
      chrome.declarativeNetRequest.updateDynamicRules(options, () => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve();
      });
    });
  }

  async function setRequestHeaders(cookieHeader = "") {
    const requestHeaders = [
      { header: "Referer", operation: "set", value: "https://s.taobao.com/search/" },
      { header: "Origin", operation: "set", value: "https://s.taobao.com" }
    ];
    if (cookieHeader) {
      requestHeaders.push({ header: "Cookie", operation: "set", value: cookieHeader });
    }
    await updateRules({
      removeRuleIds: [DNR_RULE_ID],
      addRules: [{
        id: DNR_RULE_ID,
        priority: 1,
        action: { type: "modifyHeaders", requestHeaders },
        condition: {
          regexFilter: "h5api\\.m\\.taobao\\.com/h5/mtop\\.relationrecommend\\.wirelessrecommend\\.recommend/.*",
          resourceTypes: ["xmlhttprequest"],
          initiatorDomains: [chrome.runtime.id]
        }
      }]
    });
  }

  const clearRequestHeaders = () => updateRules({ removeRuleIds: [DNR_RULE_ID] });

  async function createPcSecurity() {
    const random = TBIS.core.randomBase64(32);
    const timestamp = String(Date.now());
    const payload = { pageFrom: "a21n57.imgsearch", imgFrom: "upload", random, timestamp };
    const pcSign = await TBIS.core.sha256Base64(JSON.stringify(payload) + PC_SIGN_SALT);
    return { pcSign, random, timestamp };
  }

  function buildBody(dataUrl, security) {
    return {
      appId: "46006",
      params: {
        m: "pc_picture_search",
        device: "HMA-AL00",
        isBeta: "false",
        grayHair: "false",
        from: "nt_history",
        brand: "HUAWEI",
        info: "wifi",
        index: "4",
        rainbow: "",
        schemaType: "auction",
        elderHome: "false",
        isEnterSrpSearch: "true",
        newSearch: "false",
        network: "wifi",
        subtype: "",
        hasPreposeFilter: "false",
        prepositionVersion: "v2",
        client_os: "Android",
        gpsEnabled: "false",
        searchDoorFrom: "srp",
        debug_rerankNewOpenCard: "false",
        homePageVersion: "v7",
        searchElderHomeOpen: "false",
        search_action: "initiative",
        sugg: "_4_1",
        sversion: "13.6",
        style: "list",
        ttid: "1@tbwang_mac_1.0.0#pc",
        needTabs: "true",
        areaCode: "CN",
        vm: "nw",
        countryNum: "156",
        page: 1,
        n: 48,
        q: "",
        qSource: "manual",
        pageSource: "a21bo.jianhua/a.201856.dimagesearch",
        myCNA: "",
        tab: "all",
        sort: "_coefp",
        filterTag: "",
        service: "",
        prop: "",
        loc: "",
        start_price: null,
        end_price: null,
        startPrice: null,
        endPrice: null,
        categoryp: "",
        pageSize: 60,
        strimg: String(dataUrl).replace(/^data:[^,]+,/, ""),
        imgFrom: "upload",
        pageFrom: "a21n57.imgsearch",
        ...security
      }
    };
  }

  function parseResponse(text) {
    const trimmed = String(text || "").trim();
    const json = trimmed.startsWith("{")
      ? trimmed
      : trimmed.replace(/^[^(]*\(/, "").replace(/\);?$/, "");
    return JSON.parse(json);
  }

  function getItems(json) {
    if (Array.isArray(json?.data?.itemsArray)) return json.data.itemsArray;
    if (Array.isArray(json?.data?.data?.itemsArray)) return json.data.data.itemsArray;
    return null;
  }

  function assertSuccess(json, text, items) {
    const resultText = Array.isArray(json?.ret) ? json.ret.join("; ") : "";
    const punishUrl = json?.data?.url || "";
    if (/RGV587|FAIL|ERROR|DENY|ILLEGAL|SESSION_EXPIRED/i.test(resultText) || /punish|deny/i.test(punishUrl)) {
      throw new Error(`${resultText || "mapi 보안 인증이 필요합니다."}${punishUrl ? `\n${punishUrl}` : ""}`);
    }
    if (!Array.isArray(items)) {
      throw new Error(resultText || json?.msg || String(text).slice(0, 500) || "상품 목록이 없습니다.");
    }
  }

  function normalizeUrl(value) {
    if (!value) return "";
    const url = String(value).trim();
    if (url.startsWith("//")) return `https:${url}`;
    return /^https?:/i.test(url) ? url : "";
  }

  function getTmallType(item, detailUrl) {
    const icons = [...(item.icons || []), ...(item.iconList || [])]
      .map((icon) => [icon.alias, icon.domClass, icon.text].filter(Boolean).join(" "))
      .join(" ");
    const shopName = item.shopInfo?.title || item.shopName || "";
    const shopText = [icons, shopName].join(" ");
    const explicitGlobalSignal = /天猫国际|天貓國際|tianmaoguoji|tmall\s*global|tmallglobal|tmallhk|国际直营|國際直營|天猫国际进口超市|天猫国际探物|天猫国际自营/i;
    const overseasShopSignal = /海外旗舰店|海外旗艦店|国际旗舰店|國際旗艦店/i;

    // 1. tmall.hk 주소이거나 상점명/아이콘에 天猫国际 키워드가 명확한 경우
    if (/tmall\.hk/i.test(detailUrl) || explicitGlobalSignal.test(shopText)) {
      return "global";
    }
    // 2. Tmall 브랜드 매장 중에서 해외 플래그십 매장인 경우
    if (overseasShopSignal.test(shopText) && (/tmall\.com/i.test(detailUrl) || /tmall|tianmao|天猫|天貓/i.test(icons))) {
      return "global";
    }
    // 3. 일반 天猫
    if (/tmall\.com/i.test(detailUrl) || /tmall|tianmao|天猫|天貓/i.test(icons)) {
      return "normal";
    }
    return "";
  }

  function normalizeProducts(items) {
    const seen = new Set();
    return items.flatMap((item) => {
      const id = String(item.item_id || item.itemId || item.nid || "");
      if (!id || seen.has(id)) return [];
      seen.add(id);
      const detailUrl = normalizeUrl(item.auctionURL || item.auctionUrl || item.detailUrl || item.url)
        || `https://item.taobao.com/item.htm?id=${id}`;
      const price = item.umpPriceLog?.item_price || item.priceShow?.price || item.priceWap || "";
      const originalPrice = item.price || item.reservePrice || item.originalPrice || "";
      const priceNumber = (value) => Number(String(value ?? "").replace(/[^\d.]/g, ""));
      const samePrice = Number.isFinite(priceNumber(price))
        && priceNumber(price) === priceNumber(originalPrice);
      return [{
        id,
        title: item.title || "",
        detailUrl,
        imageUrl: normalizeUrl(item.pic_path || item.picUrl),
        price,
        originalPrice: samePrice ? "" : originalPrice,
        sales: item.realSales || "",
        shopName: item.shopInfo?.title || "",
        location: item.procity || "",
        tmallType: getTmallType(item, detailUrl)
      }];
    });
  }

  const isTokenError = (error) =>
    /FAIL_SYS_TOKEN|TOKEN_EXOIRED|TOKEN_EXPIRED|TOKEN_EMPTY|ILLEGAL_ACCESS|SESSION_EXPIRED/i.test(error?.message || "");

  async function requestOnce(dataUrl, allowRefresh) {
    const { cookies, tokenCookie } = await ensureToken();
    const token = decodeURIComponent(tokenCookie.value).split("_")[0];
    const cookieHeader = tokenCookie.partitionKey
      ? cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ")
      : "";
    const timestamp = String(Date.now());
    const body = buildBody(dataUrl, await createPcSecurity());
    body.params = JSON.stringify(body.params);
    const bodyText = JSON.stringify(body);
    const sign = TBIS.core.md5(`${token}&${timestamp}&${APP_KEY}&${bodyText}`);
    const query = new URLSearchParams({
      jsv: "2.7.4",
      appKey: APP_KEY,
      t: timestamp,
      sign,
      api: "mtop.relationrecommend.wirelessrecommend.recommend",
      v: "2.0",
      timeout: "10000",
      type: "originaljson",
      dataType: "jsonp"
    });

    try {
      await setRequestHeaders(cookieHeader);
      const response = await fetch(`${API_URL}?${query}`, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json"
        },
        body: new URLSearchParams({ data: bodyText }).toString()
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`);
      const json = parseResponse(text);
      const items = getItems(json);
      assertSuccess(json, text, items);
      return {
        products: normalizeProducts(items),
        rawCount: items.length,
        ret: json.ret || [],
        searchUrl: "https://s.taobao.com/search"
      };
    } catch (error) {
      if (allowRefresh && isTokenError(error)) {
        await warmupToken();
        return requestOnce(dataUrl, false);
      }
      throw error;
    } finally {
      await clearRequestHeaders().catch(() => {});
    }
  }

  function search(dataUrl) {
    const run = requestTail.catch(() => {}).then(() => requestOnce(dataUrl, true));
    requestTail = run.catch(() => {});
    return run;
  }

  TBIS.mapi = {
    search,
    parseResponse,
    getItems,
    normalizeProducts,
    buildBody
  };
}
