/* 상품 상세 페이지에서 URL, 판매가격, 행사가격을 추출하고 클립보드에 복사한다. */
"use strict";

{
  function extractNumericPrice(text) {
    if (!text) return "";
    const cleaned = String(text).replace(/\s+/g, " ").trim();
    if (!cleaned || /暂无|参考价|原价|市场价|예약|품절/i.test(cleaned)) return "";
    const match = cleaned.match(/[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?/);
    return match ? match[0].replace(/,/g, "") : "";
  }

  function getElementText(selector) {
    const el = document.querySelector(selector);
    return el ? (el.textContent || el.getAttribute("content") || "").trim() : "";
  }

  function extractProductPrices() {
    let promoPrice = "";
    let sellPrice = "";

    // 1. 판매가격 (라인스루 / 회색 가격 / Regular Price / subPrice)
    const lineThroughSelectors = [
      "[class*='subPrice--']",
      "[class*='Price--subPrice']",
      "[class*='Price--originalPrice']",
      "[class*='Price--lineThrough']",
      ".product-price--gray-line-through",
      ".product-price--gray",
      ".p-price del",
      ".summary-price del",
      "del"
    ];

    for (const selector of lineThroughSelectors) {
      if (document.querySelector(selector)?.closest("#tbis-mapi-sidebar, #tbis-cutout-sidebar, #tbis-product-button-bar")) continue;
      const text = getElementText(selector);
      const parsed = extractNumericPrice(text);
      if (parsed) {
        sellPrice = parsed;
        break;
      }
    }

    // 2. 행사가격 (메인 가격 / Highlight Price / Main Price)
    const mainSelectors = [
      "[class*='highlightPrice--']",
      "[class*='Price--highlightPrice']",
      ".product-price--main .product-price--value",
      ".product-price--main",
      ".product-price--value",
      "[class*='Price--priceText']",
      "[class*='Price--price']",
      "#jd-price",
      "[id^='jd-price']",
      "[class*='J-p-']",
      ".summary-price .price",
      ".p-price .price"
    ];

    for (const selector of mainSelectors) {
      for (const el of document.querySelectorAll(selector)) {
        if (el.closest("#tbis-mapi-sidebar, #tbis-cutout-sidebar, #tbis-product-button-bar")) continue;
        const text = (el.textContent || el.getAttribute("content") || "").trim();
        const parsed = extractNumericPrice(text);
        if (parsed) {
          promoPrice = parsed;
          break;
        }
      }
      if (promoPrice) break;
    }

    if (!promoPrice) {
      const meta = document.querySelector("meta[property='product:price:amount'], meta[itemprop='price']");
      promoPrice = extractNumericPrice(meta?.content || "");
    }

    if (!sellPrice) {
      sellPrice = promoPrice;
    }

    if (!promoPrice) {
      promoPrice = sellPrice;
    }

    return { sellPrice, promoPrice };
  }

  function extractSalesVolume() {
    const selectors = [
      "[class*='subTitleInnerWrap--']",
      "[class*='itemInfo--']",
      "[class*='subTitle']",
      "[class*='sales--']",
      "[class*='Sales--']",
      "[class*='sales']",
      ".sales-count",
      ".p-parameter"
    ];

    for (const selector of selectors) {
      for (const el of document.querySelectorAll(selector)) {
        if (el.closest("#tbis-mapi-sidebar, #tbis-cutout-sidebar, #tbis-product-button-bar")) continue;
        const text = (el.textContent || "").trim();
        if (!text) continue;
        if (/已售|月销|销量|付款/i.test(text)) {
          const match = text.match(/([\d.]+)\s*(万)?/);
          if (match) {
            const num = Number(match[1]);
            if (Number.isFinite(num)) {
              return match[2] ? String(num * 10000) : String(num);
            }
          }
        }
      }
    }
    return "";
  }

  function formatCopyString(url, sellPrice, promoPrice, salesVolume = "") {
    return `${url}\t${sellPrice}\t${promoPrice}\t${salesVolume}`;
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {
        // fallback
      }
    }
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const success = document.execCommand("copy");
    textarea.remove();
    return success;
  }

  const globalTarget = typeof window !== "undefined" ? window : globalThis;
  globalTarget.__tbisCopyInfo = async function () {
    const url = location.href;
    const { sellPrice, promoPrice } = extractProductPrices();
    const salesVolume = extractSalesVolume();
    const copyText = formatCopyString(url, sellPrice, promoPrice, salesVolume);
    const ok = await copyToClipboard(copyText);
    return { ok, copyText, sellPrice, promoPrice, salesVolume };
  };
  globalTarget.__tbisExtractProductPrices = extractProductPrices;
  globalTarget.__tbisExtractSalesVolume = extractSalesVolume;
  globalTarget.__tbisFormatCopyString = formatCopyString;
}
