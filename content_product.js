/* 상품 상세 페이지에 검색 버튼, 캡처 도구, mapi 결과 사이드바를 추가한다. */
"use strict";

{
  const BAR_ID = "tbis-product-button-bar";
  const modes = {
    image: {
      text: "Taobao",
      ariaLabel: "상품 이미지로 Taobao 검색",
      loadingText: "여는 중…",
      doneText: "Taobao 이미지 검색 페이지를 열었습니다.",
      type: "TBIS_SEARCH_IMAGE",
      source: "productButton",
      engine: "taobao"
    },
    mapi: {
      text: "mapi",
      ariaLabel: "상품 이미지로 mapi 검색",
      loadingText: "검색 중…",
      type: "TBIS_MAPI_SEARCH_IMAGE",
      source: "productMapiButton",
      engine: "mapi",
      sidebar: true
    },
    cutout: {
      text: "상품 분리",
      ariaLabel: "대표 이미지에서 상품을 자동 분리",
      loadingText: "분리 중…",
      type: "TBIS_SEPARATE_PRODUCT_IMAGE",
      source: "productCutoutButton",
      engine: "cutout",
      cutout: true
    },
    captureImage: {
      text: "Taobao",
      ariaLabel: "선택 영역을 캡처해 Taobao 검색",
      loadingText: "검색 중…",
      doneText: "캡처 이미지로 Taobao 검색을 열었습니다.",
      type: "TBIS_SEARCH_IMAGE",
      source: "captureProductButton",
      engine: "taobao",
      capture: true
    },
    captureMapi: {
      text: "mapi",
      ariaLabel: "선택 영역을 캡처해 mapi 검색",
      loadingText: "검색 중…",
      type: "TBIS_MAPI_SEARCH_IMAGE",
      source: "captureProductMapiButton",
      engine: "mapi",
      capture: true,
      sidebar: true
    },
    copyInfo: {
      text: "정보 복사",
      ariaLabel: "상품 URL, 판매가격, 행사가격 복사",
      loadingText: "복사 중…",
      engine: "copyInfo",
      action: "copyInfo"
    }
  };
  let sidebarProducts = [];
  let sidebarSort = "default";
  let cutoutObjects = [];
  let cutoutSource = {};
  let cutoutModalTrigger = null;

  if (isSupportedProductPage()) {
    window.__TBIS_PRODUCT_LOADED__ = true;
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", init);
    } else {
      init();
    }
    setTimeout(init, 500);
    setTimeout(init, 1500);
  }

  function init() {
    if (document.getElementById(BAR_ID)) return;
    const bar = document.createElement("div");
    bar.id = BAR_ID;
    bar.className = "tbis-product-button-bar";
    bar.setAttribute("aria-label", "이미지 검색 도구");
    bar.appendChild(createButtonGroup("상품 이미지", [modes.image, modes.mapi]));
    bar.appendChild(createButtonGroup("BiRefNet", [modes.cutout]));
    bar.appendChild(createButtonGroup("영역 캡처", [modes.captureImage, modes.captureMapi]));
    bar.appendChild(createButtonGroup("정보 복사", [modes.copyInfo]));
    appendUi(bar);
    bindHotkeys();
    if (isJdDesktopHost()) bindJdDrawerAvoidance(bar);
  }

  function createButtonGroup(label, groupModes) {
    const group = document.createElement("section");
    group.className = "tbis-search-button-group";
    if (groupModes.length === 1) group.classList.add("wide");
    const heading = document.createElement("span");
    heading.className = "tbis-search-group-label";
    heading.textContent = label;
    group.appendChild(heading);
    groupModes.forEach((mode) => group.appendChild(createButton(mode)));
    return group;
  }

  function createButton(mode) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tbis-product-search-button";
    button.dataset.engine = mode.engine;
    button.setAttribute("aria-label", mode.ariaLabel);
    button.title = mode.ariaLabel;
    button.textContent = mode.text;
    button.addEventListener("click", () => runMode(button, mode));
    return button;
  }

  async function runMode(button, mode) {
    const originalText = button?.textContent || mode.text;
    closeCutoutModal();
    try {
      if (button) {
        button.disabled = true;
        button.textContent = mode.capture ? "선택 중…" : mode.loadingText;
      }

      if (mode.action === "copyInfo") {
        const result = await copyProductInfo();
        if (result?.ok) {
          const salesText = result.salesVolume ? ` | ${result.salesVolume}` : "";
          showToast(`정보가 복사되었습니다 (${result.sellPrice} / ${result.promoPrice}${salesText})`);
          if (button) {
            button.classList.add("copied");
            button.textContent = "복사 완료!";
            setTimeout(() => {
              button.classList.remove("copied");
              button.textContent = originalText;
            }, 2000);
          }
        } else {
          throw new Error("클립보드 복사에 실패했습니다.");
        }
        return;
      }

      const source = getProductSource();
      let imageUrl = findProductImage();

      if (mode.capture) {
        const rect = await selectCaptureRegion();
        if (button) button.textContent = "캡처 중…";
        const response = await chrome.runtime.sendMessage({
          type: "TBIS_CAPTURE_SELECTION_IMAGE",
          rect
        });
        if (!response?.ok || !response.result?.imageUrl) {
          throw new Error(response?.error || "캡처에 실패했습니다.");
        }
        imageUrl = response.result.imageUrl;
      }

      if (!imageUrl) {
        throw new Error("대표 이미지를 찾지 못했습니다. 상품 이미지를 우클릭해 검색해 주세요.");
      }
      if (button) button.textContent = mode.loadingText;
      if (mode.cutout) showCutoutLoading(source, imageUrl);
      else if (mode.sidebar) showSidebarLoading(source);

      const response = await chrome.runtime.sendMessage({
        type: mode.type,
        imageUrl,
        pageUrl: location.href,
        title: source.productTitle,
        productTitle: source.productTitle,
        productPrice: source.productPrice,
        source: mode.source
      });
      if (!response?.ok) throw new Error(response?.error || "검색을 시작하지 못했습니다.");

      if (mode.cutout) renderCutoutResult(response.result, source);
      else if (mode.sidebar) renderSidebar(response.result?.record);
      else showToast(mode.doneText);
    } catch (error) {
      if (error?.code === "selection_cancelled") {
        showToast("캡처 선택을 취소했습니다.");
      } else if (mode.cutout) {
        renderCutoutError(error?.message || String(error));
      } else if (mode.sidebar) {
        renderSidebarError(error?.message || String(error));
      } else {
        showToast(error?.message || String(error));
      }
    } finally {
      if (button) {
        button.disabled = false;
        if (!button.classList.contains("copied")) {
          button.textContent = originalText;
        }
      }
    }
  }

  function bindHotkeys() {
    document.addEventListener("keydown", (event) => {
      if (!event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.repeat) return;
      const mode = event.key === "F1" ? modes.captureImage : event.key === "F2" ? modes.captureMapi : null;
      if (!mode) return;
      event.preventDefault();
      event.stopPropagation();
      runMode(null, mode);
    }, true);
  }

  function selectCaptureRegion() {
    return new Promise((resolve, reject) => {
      document.getElementById("tbis-capture-overlay")?.remove();
      const overlay = document.createElement("div");
      overlay.id = "tbis-capture-overlay";
      overlay.className = "tbis-capture-overlay";
      overlay.innerHTML = `
        <div class="tbis-capture-tip">검색할 상품 영역을 드래그해서 선택하세요</div>
        <div class="tbis-capture-selection" hidden></div>
        <div class="tbis-capture-actions" hidden>
          <button type="button" class="tbis-capture-action tbis-capture-cancel" aria-label="취소">×</button>
          <button type="button" class="tbis-capture-action tbis-capture-confirm" aria-label="확인">✓</button>
        </div>`;
      appendUi(overlay);

      const selection = overlay.querySelector(".tbis-capture-selection");
      const actions = overlay.querySelector(".tbis-capture-actions");
      let dragging = false;
      let startX = 0;
      let startY = 0;
      let rect = null;

      const cleanup = () => {
        window.removeEventListener("mousemove", onMove, true);
        window.removeEventListener("mouseup", onUp, true);
        window.removeEventListener("keydown", onKey, true);
        overlay.remove();
      };
      const cancel = () => {
        const error = new Error("selection cancelled");
        error.code = "selection_cancelled";
        cleanup();
        reject(error);
      };
      const update = (value) => {
        rect = normalizeRect(value);
        selection.hidden = false;
        Object.assign(selection.style, {
          left: `${rect.x}px`,
          top: `${rect.y}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`
        });
        actions.hidden = rect.width < 24 || rect.height < 24;
        actions.style.left = `${Math.min(innerWidth - 96, Math.max(12, rect.x + rect.width / 2 - 46))}px`;
        actions.style.top = `${Math.min(innerHeight - 58, rect.y + rect.height + 12)}px`;
      };
      const onDown = (event) => {
        if (event.button !== 0 || event.target.closest(".tbis-capture-actions")) return;
        event.preventDefault();
        dragging = true;
        startX = event.clientX;
        startY = event.clientY;
        update({ x: startX, y: startY, width: 1, height: 1 });
      };
      const onMove = (event) => {
        if (!dragging) return;
        event.preventDefault();
        update({
          x: Math.min(startX, event.clientX),
          y: Math.min(startY, event.clientY),
          width: Math.abs(event.clientX - startX),
          height: Math.abs(event.clientY - startY)
        });
      };
      const onUp = () => {
        dragging = false;
        if (!rect || rect.width < 24 || rect.height < 24) {
          rect = null;
          selection.hidden = true;
          actions.hidden = true;
        }
      };
      const onKey = (event) => {
        if (event.key === "Escape") cancel();
      };

      overlay.addEventListener("mousedown", onDown, true);
      window.addEventListener("mousemove", onMove, true);
      window.addEventListener("mouseup", onUp, true);
      window.addEventListener("keydown", onKey, true);
      overlay.querySelector(".tbis-capture-cancel").addEventListener("click", cancel);
      overlay.querySelector(".tbis-capture-confirm").addEventListener("click", () => {
        if (!rect || rect.width < 24 || rect.height < 24) return;
        const result = {
          ...rect,
          viewportWidth: innerWidth,
          viewportHeight: innerHeight
        };
        cleanup();
        resolve(result);
      });
    });
  }

  function normalizeRect(rect) {
    const x = Math.max(0, Math.min(innerWidth - 1, rect.x));
    const y = Math.max(0, Math.min(innerHeight - 1, rect.y));
    const right = Math.max(x + 1, Math.min(innerWidth, rect.x + Math.max(1, rect.width)));
    const bottom = Math.max(y + 1, Math.min(innerHeight, rect.y + Math.max(1, rect.height)));
    return { x, y, width: right - x, height: bottom - y };
  }

  function openResultPanel(panel) {
    document.querySelectorAll("#tbis-mapi-sidebar, #tbis-cutout-sidebar").forEach((item) => {
      item.classList.toggle("open", item === panel);
    });
  }

  function ensureCutoutPanel() {
    let panel = document.getElementById("tbis-cutout-sidebar");
    if (panel) return panel;
    panel = document.createElement("aside");
    panel.id = "tbis-cutout-sidebar";
    panel.className = "tbis-cutout-sidebar";
    panel.setAttribute("aria-label", "상품 분리 결과");
    panel.innerHTML = `
      <header class="tbis-sidebar-header tbis-cutout-header">
        <div class="tbis-sidebar-heading">
          <strong>상품 분리</strong>
          <span class="tbis-sidebar-summary">분리 준비 중</span>
          <span class="tbis-cutout-engine">BiRefNet · 로컬 처리</span>
        </div>
        <button type="button" class="tbis-sidebar-close" aria-label="닫기">×</button>
      </header>
      <div class="tbis-cutout-body"></div>`;
    panel.querySelector(".tbis-sidebar-close").addEventListener("click", () => {
      panel.classList.remove("open");
    });
    panel.addEventListener("click", handleCutoutAction);
    appendUi(panel);
    return panel;
  }

  function showCutoutLoading(source, imageUrl) {
    cutoutObjects = [];
    cutoutSource = source;
    closeCutoutModal();
    const panel = ensureCutoutPanel();
    panel.querySelector(".tbis-sidebar-summary").textContent = "상품을 찾는 중…";
    panel.querySelector(".tbis-cutout-body").innerHTML = `
      <div class="tbis-cutout-loading">
        <figure class="tbis-cutout-source-card">
          <div class="tbis-cutout-preview"><img src="${escapeAttr(imageUrl)}" alt="분리할 원본 상품"></div>
          <figcaption>
            <strong>원본 상품 이미지</strong>
            <span>${escapeHtml(source.productTitle || "현재 페이지의 대표 이미지")}</span>
          </figcaption>
        </figure>
        <div class="tbis-cutout-progress" role="status">
          <span class="tbis-cutout-spinner" aria-hidden="true"></span>
          <strong>배경과 상품 경계를 분석하고 있습니다.</strong>
          <span>API는 한 번에 한 이미지씩 처리합니다.</span>
        </div>
      </div>`;
    openResultPanel(panel);
  }

  function renderCutoutResult(result, source = {}) {
    if (!result || !Array.isArray(result.objects)) {
      renderCutoutError("BiRefNet API 응답 형식을 확인할 수 없습니다.");
      return;
    }
    cutoutObjects = result.objects;
    cutoutSource = source;
    const panel = ensureCutoutPanel();
    const count = result.objects.length;
    const elapsed = result.processingMs ? ` · ${formatNumber(result.processingMs)}ms` : "";
    panel.querySelector(".tbis-sidebar-summary").textContent = `${count}개 상품 분리${elapsed}`;
    const sourceSize = result.source?.width && result.source?.height
      ? `${formatNumber(result.source.width)} × ${formatNumber(result.source.height)}px`
      : "원본 이미지";
    const resultMarkup = count
      ? `<div class="tbis-cutout-result-grid">${result.objects.map(renderCutoutObject).join("")}</div>`
      : `<div class="tbis-cutout-empty">
          <strong>분리할 상품을 찾지 못했습니다.</strong>
          <span>배경과 상품의 경계가 더 뚜렷한 이미지를 사용해 주세요.</span>
        </div>`;
    panel.querySelector(".tbis-cutout-body").innerHTML = `
      <div class="tbis-cutout-comparison">
        <figure class="tbis-cutout-source-card">
          <div class="tbis-cutout-preview"><img src="${escapeAttr(result.sourceDataUrl)}" alt="원본 상품"></div>
          <figcaption>
            <strong>원본</strong>
            <span>${escapeHtml(source.productTitle || sourceSize)}</span>
            <small>${escapeHtml(sourceSize)}</small>
          </figcaption>
        </figure>
        <div class="tbis-cutout-divider" aria-hidden="true"><span>→</span><small>자동 분리</small></div>
        <section class="tbis-cutout-results" aria-label="분리된 상품 ${count}개">
          ${resultMarkup}
        </section>
      </div>`;
    openResultPanel(panel);
  }

  function renderCutoutObject(object, index) {
    const name = object.name || `상품 영역 ${index + 1}`;
    const size = object.width && object.height
      ? `${formatNumber(object.width)} × ${formatNumber(object.height)}px`
      : "크기 정보 없음";
    const area = object.area ? `전경 ${formatNumber(object.area)}px²` : "";
    return `
      <article class="tbis-cutout-card">
        <button type="button" class="tbis-cutout-object-preview" data-cutout-action="preview" data-object-index="${index}" aria-label="${escapeAttr(name)} 크게 보기" title="크게 보기">
          <img src="${escapeAttr(object.dataUrl)}" alt="${escapeAttr(name)}">
          <span class="tbis-cutout-object-number">${index + 1}</span>
          <span class="tbis-cutout-zoom-label">크게 보기</span>
        </button>
        <div class="tbis-cutout-card-info">
          <div class="tbis-cutout-card-copy">
            <strong>${escapeHtml(name)}</strong>
            <small>${escapeHtml([size, area].filter(Boolean).join(" · "))}</small>
          </div>
          <div class="tbis-cutout-card-actions">
            <button type="button" class="tbis-cutout-action taobao" data-cutout-action="taobao" data-object-index="${index}">Taobao</button>
            <button type="button" class="tbis-cutout-action mapi" data-cutout-action="mapi" data-object-index="${index}">mapi</button>
            <a class="tbis-cutout-action save" href="${escapeAttr(object.dataUrl)}" download="${escapeAttr(object.downloadName || `product-${index + 1}.png`)}">PNG 저장</a>
          </div>
        </div>
      </article>`;
  }

  function handleCutoutAction(event) {
    const control = event.target.closest("[data-cutout-action]");
    if (!control) return;
    const index = Number(control.dataset.objectIndex);
    if (!Number.isInteger(index) || !cutoutObjects[index]) return;
    event.preventDefault();
    if (control.dataset.cutoutAction === "preview") {
      openCutoutModal(index, control);
      return;
    }
    runCutoutSearch(control, index, control.dataset.cutoutAction);
  }

  async function runCutoutSearch(button, index, action) {
    const object = cutoutObjects[index];
    const searchMode = action === "taobao" ? modes.image : action === "mapi" ? modes.mapi : null;
    if (!object || !searchMode) return;
    const originalText = button.textContent;
    closeCutoutModal();
    try {
      button.disabled = true;
      button.textContent = searchMode.loadingText;
      const title = [cutoutSource.productTitle, object.name].filter(Boolean).join(" · ");
      const response = await chrome.runtime.sendMessage({
        type: searchMode.type,
        imageUrl: object.dataUrl,
        pageUrl: location.href,
        title,
        productTitle: title,
        productPrice: cutoutSource.productPrice || "",
        source: `cutout${action === "mapi" ? "Mapi" : "Taobao"}Button`
      });
      if (!response?.ok) throw new Error(response?.error || "검색을 시작하지 못했습니다.");
      if (action === "mapi") renderSidebar(response.result?.record);
      else showToast("분리된 상품으로 Taobao 검색 페이지를 열었습니다.");
    } catch (error) {
      showToast(error?.message || String(error));
    } finally {
      button.disabled = false;
      button.textContent = originalText;
    }
  }

  function ensureCutoutModal() {
    let modal = document.getElementById("tbis-cutout-modal");
    if (modal) return modal;
    modal = document.createElement("div");
    modal.id = "tbis-cutout-modal";
    modal.className = "tbis-cutout-modal";
    modal.hidden = true;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "tbis-cutout-modal-title");
    modal.innerHTML = `
      <div class="tbis-cutout-modal-dialog" tabindex="-1">
        <header class="tbis-cutout-modal-header">
          <div>
            <strong id="tbis-cutout-modal-title">분리된 상품</strong>
            <span class="tbis-cutout-modal-meta"></span>
          </div>
          <button type="button" class="tbis-cutout-modal-close" data-cutout-close aria-label="큰 이미지 닫기">×</button>
        </header>
        <div class="tbis-cutout-modal-stage"><img alt=""></div>
        <footer class="tbis-cutout-modal-actions">
          <button type="button" class="tbis-cutout-action taobao" data-cutout-action="taobao">Taobao 검색</button>
          <button type="button" class="tbis-cutout-action mapi" data-cutout-action="mapi">mapi 검색</button>
          <a class="tbis-cutout-action save" download>PNG 저장</a>
        </footer>
      </div>`;
    modal.addEventListener("click", (event) => {
      if (event.target === modal || event.target.closest("[data-cutout-close]")) {
        closeCutoutModal();
        return;
      }
      handleCutoutAction(event);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !modal.hidden) closeCutoutModal();
    }, true);
    appendUi(modal);
    return modal;
  }

  function openCutoutModal(index, trigger) {
    const object = cutoutObjects[index];
    if (!object) return;
    const modal = ensureCutoutModal();
    cutoutModalTrigger = trigger;
    const name = object.name || `상품 영역 ${index + 1}`;
    const size = object.width && object.height
      ? `${formatNumber(object.width)} × ${formatNumber(object.height)}px`
      : "크기 정보 없음";
    modal.querySelector("#tbis-cutout-modal-title").textContent = name;
    modal.querySelector(".tbis-cutout-modal-meta").textContent = size;
    const image = modal.querySelector(".tbis-cutout-modal-stage img");
    image.src = object.dataUrl;
    image.alt = `${name} 큰 이미지`;
    modal.querySelectorAll("button[data-cutout-action]").forEach((button) => {
      button.dataset.objectIndex = String(index);
    });
    const save = modal.querySelector("a.save");
    save.href = object.dataUrl;
    save.download = object.downloadName || `product-${index + 1}.png`;
    modal.hidden = false;
    modal.querySelector(".tbis-cutout-modal-dialog").focus();
  }

  function closeCutoutModal() {
    const modal = document.getElementById("tbis-cutout-modal");
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    modal.querySelector(".tbis-cutout-modal-stage img").removeAttribute("src");
    if (cutoutModalTrigger?.isConnected) cutoutModalTrigger.focus();
    cutoutModalTrigger = null;
  }

  function renderCutoutError(message) {
    cutoutObjects = [];
    closeCutoutModal();
    const panel = ensureCutoutPanel();
    panel.querySelector(".tbis-sidebar-summary").textContent = "분리 실패";
    panel.querySelector(".tbis-cutout-body").innerHTML = `
      <div class="tbis-cutout-error">
        <strong>상품을 분리하지 못했습니다.</strong>
        <span>${escapeHtml(message)}</span>
        <small>확장 아이콘을 열어 BiRefNet 주소와 연결 상태를 확인할 수 있습니다.</small>
      </div>`;
    openResultPanel(panel);
  }

  function ensureSidebar() {
    let sidebar = document.getElementById("tbis-mapi-sidebar");
    if (sidebar) return sidebar;
    sidebar = document.createElement("aside");
    sidebar.id = "tbis-mapi-sidebar";
    sidebar.className = "tbis-mapi-sidebar";
    sidebar.innerHTML = `
      <header class="tbis-sidebar-header">
        <div class="tbis-sidebar-heading">
          <strong>mapi 검색</strong>
          <span class="tbis-sidebar-summary">검색 준비 중</span>
          <div class="tbis-sidebar-source" hidden>
            <span class="tbis-sidebar-source-label">원본</span>
            <a class="tbis-sidebar-source-title" target="_blank" rel="noopener"></a>
            <span class="tbis-sidebar-source-price"></span>
          </div>
        </div>
        <button type="button" class="tbis-sidebar-close" aria-label="닫기">×</button>
      </header>
      <nav class="tbis-sidebar-sort">
        <button type="button" data-sort="default" class="active">기본</button>
        <button type="button" data-sort="price">가격</button>
        <button type="button" data-sort="sales">판매량</button>
      </nav>
      <div class="tbis-sidebar-body"></div>`;
    sidebar.querySelector(".tbis-sidebar-close").addEventListener("click", () => {
      sidebar.classList.remove("open");
    });
    sidebar.querySelector(".tbis-sidebar-sort").addEventListener("click", (event) => {
      const button = event.target.closest("button[data-sort]");
      if (!button) return;
      sidebarSort = button.dataset.sort;
      renderProducts();
    });
    appendUi(sidebar);
    return sidebar;
  }

  function showSidebarLoading(source) {
    const sidebar = ensureSidebar();
    openResultPanel(sidebar);
    sidebar.querySelector(".tbis-sidebar-summary").textContent = "검색 중...";
    updateSidebarSource(sidebar, source);
    sidebar.querySelector(".tbis-sidebar-body").innerHTML = "<div class='tbis-sidebar-message'>Taobao mapi 요청 중...</div>";
  }

  function renderSidebar(record) {
    if (!record?.ok) {
      renderSidebarError(record?.error || "mapi 요청에 실패했습니다.");
      return;
    }
    sidebarProducts = Array.isArray(record.products) ? record.products : [];
    sidebarSort = "default";
    const sidebar = ensureSidebar();
    openResultPanel(sidebar);
    sidebar.querySelector(".tbis-sidebar-summary").textContent = `${sidebarProducts.length}개 상품 반환`;
    updateSidebarSource(sidebar, record);
    renderProducts();
  }

  function renderSidebarError(message) {
    const sidebar = ensureSidebar();
    openResultPanel(sidebar);
    sidebar.querySelector(".tbis-sidebar-summary").textContent = "mapi 요청 실패";
    sidebar.querySelector(".tbis-sidebar-body").innerHTML = `<div class="tbis-sidebar-message error">${escapeHtml(message)}</div>`;
  }

  function updateSidebarSource(sidebar, source = {}) {
    const box = sidebar.querySelector(".tbis-sidebar-source");
    const title = source.productTitle || source.title || "";
    const price = source.productPrice || "";
    box.hidden = !title && !price;
    const link = box.querySelector(".tbis-sidebar-source-title");
    link.textContent = title || source.pageUrl || "";
    link.href = source.pageUrl || location.href;
    box.querySelector(".tbis-sidebar-source-price").textContent = price;
  }

  function renderProducts() {
    const sidebar = ensureSidebar();
    const products = [...sidebarProducts];
    if (sidebarSort === "price") products.sort((left, right) => parsePrice(left.price) - parsePrice(right.price));
    if (sidebarSort === "sales") products.sort((left, right) => parseSales(right.sales) - parseSales(left.sales));
    sidebar.querySelectorAll(".tbis-sidebar-sort button").forEach((button) => {
      button.classList.toggle("active", button.dataset.sort === sidebarSort);
    });
    sidebar.querySelector(".tbis-sidebar-body").innerHTML = products.length
      ? `<div class="tbis-sidebar-grid">${products.map(renderProduct).join("")}</div>`
      : "<div class='tbis-sidebar-message'>검색 결과가 없습니다.</div>";
  }

  function renderProduct(product) {
    const sellerClass = product.tmallType === "global"
      ? " global"
      : product.tmallType === "normal"
        ? " tmall"
        : "";
    const meta = [
      product.sales && `<span>${escapeHtml(product.sales)}</span>`,
      product.location && `<span>${escapeHtml(product.location)}</span>`,
      product.shopName && `<span class="tbis-card-shop${sellerClass}">${escapeHtml(product.shopName)}</span>`
    ].filter(Boolean).join('<span class="tbis-card-separator"> · </span>');
    return `
      <a class="tbis-product-card${sellerClass}" href="${escapeAttr(product.detailUrl)}" target="_blank" rel="noopener">
        <img src="${escapeAttr(product.imageUrl)}" alt="">
        <div class="tbis-card-info">
          <div class="tbis-card-title">${escapeHtml(product.title)}</div>
          <div class="tbis-card-price">${formatPrice(product.price)}${product.originalPrice ? `<del>${formatPrice(product.originalPrice)}</del>` : ""}</div>
          <div class="tbis-card-meta">${meta}</div>
        </div>
      </a>`;
  }

  function getProductSource() {
    return {
      productTitle: extractProductTitle(),
      productPrice: extractProductPrice()
    };
  }

  function findProductImage() {
    const selectors = [
      "#spec-img",
      "#spec-n1 img",
      ".jqzoom img",
      "#J_ImgBooth",
      ".tb-main-pic img",
      ".main-img img",
      ".preview img",
      "[class*='PicGallery'] img",
      "[class*='MainPic'] img",
      "[class*='preview'] [data-origin]"
    ];
    for (const selector of selectors) {
      const url = getImageUrl(document.querySelector(selector));
      if (url) return url;
    }

    const meta = document.querySelector("meta[property='og:image'], meta[name='og:image']");
    const metaUrl = normalizeImageUrl(meta?.content || "");
    if (/^https?:/i.test(metaUrl)) return metaUrl;

    const viewportArea = Math.max(1, innerWidth * innerHeight);
    const candidates = [...document.images].map((image) => {
      const rect = image.getBoundingClientRect();
      const url = normalizeImageUrl(image.currentSrc || image.src);
      const text = [image.alt, image.id, image.className, url].join(" ");
      let score = Math.min((image.naturalWidth * image.naturalHeight) / 10000, 200);
      score += Math.min((rect.width * rect.height / viewportArea) * 300, 160);
      if (/360buyimg|alicdn|taobao|tmall/i.test(url)) score += 50;
      if (/sku|product|goods|main|spec|item|gallery|preview/i.test(text)) score += 30;
      if (/logo|icon|sprite|avatar|qr|risk|empty|shop/i.test(text)) score -= 220;
      if (rect.width < 80 || rect.height < 80) score -= 120;
      return { url, score };
    }).filter((item) => /^https?:/i.test(item.url)).sort((left, right) => right.score - left.score);
    return candidates[0]?.score > 0 ? candidates[0].url : "";
  }

  function getImageUrl(element) {
    if (!element) return "";
    const value = element.dataset.origin
      || element.dataset.lazyImg
      || element.dataset.img
      || element.dataset.url
      || element.currentSrc
      || element.src
      || "";
    const url = normalizeImageUrl(value);
    return /^https?:/i.test(url) ? url : "";
  }

  function normalizeImageUrl(value) {
    if (!value) return "";
    let url = String(value).trim();
    if (url.startsWith("//")) url = `https:${url}`;
    if (/^(?:jfs|pop)\//i.test(url)) url = `https://img10.360buyimg.com/n1/${url}`;
    try {
      const parsed = new URL(url);
      if (/360buyimg\.com$/i.test(parsed.hostname)) {
        parsed.pathname = parsed.pathname.replace(/\/n\d+\//i, "/n1/").replace(/\.avif$/i, "");
      }
      if (/alicdn\.com$/i.test(parsed.hostname)) {
        parsed.pathname = parsed.pathname.replace(/_(\d+x\d+|q\d+|sum)\.[a-z0-9]+(?:_[a-z0-9]+)?$/i, "");
      }
      url = parsed.toString();
    } catch (_) {
      // 주소를 해석하지 못하면 입력값을 유지한다.
    }
    return url;
  }

  function extractProductTitle() {
    const selectors = [
      ".sku-title",
      ".tb-main-title",
      "[class*='Title--title']",
      "[class*='ItemTitle']",
      "h1"
    ];
    for (const selector of selectors) {
      const text = document.querySelector(selector)?.textContent?.trim();
      if (text) return text;
    }
    return document.querySelector("meta[property='og:title']")?.content?.trim() || document.title || "";
  }

  function extractProductPrice() {
    const selectors = [
      ".product-price--value",
      "[class*='Price--priceText']",
      "[class*='Price--price']",
      "#jd-price",
      "[id^='jd-price']",
      "[class*='J-p-']",
      ".summary-price .price",
      ".p-price .price"
    ];
    for (const selector of selectors) {
      for (const element of document.querySelectorAll(selector)) {
        if (element.closest("#tbis-mapi-sidebar, #tbis-cutout-sidebar, #tbis-product-button-bar")) continue;
        const rect = element.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const price = normalizePrice(element.textContent || element.getAttribute("content"));
        if (price) return price;
      }
    }
    const meta = document.querySelector("meta[property='product:price:amount'], meta[itemprop='price']");
    return normalizePrice(meta?.content || "");
  }

  function normalizePrice(value) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (!text || /暂无|参考价|原价|市场价|예약|품절/i.test(text)) return "";
    const match = text.match(/(?:￥|¥|\$)?\s*([0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)/);
    return match ? `¥${match[1].replace(/,/g, "")}` : "";
  }

  function bindJdDrawerAvoidance(bar) {
    let scheduled = false;
    let observedDrawer = null;
    let drawerObserver = null;
    const timers = new Set();
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(update);
    };
    const observeDrawer = () => {
      const drawer = document.getElementById("imgSearchNpmDrawerWrapId");
      if (drawer === observedDrawer) return;
      drawerObserver?.disconnect();
      observedDrawer = drawer;
      drawerObserver = drawer ? new MutationObserver(schedule) : null;
      drawerObserver?.observe(drawer, {
        attributes: true,
        attributeFilter: ["class", "style", "hidden", "aria-hidden"]
      });
    };
    const update = () => {
      scheduled = false;
      observeDrawer();
      const drawer = document.getElementById("imgSearchNpmDrawerWrapId");
      const rect = drawer?.getBoundingClientRect();
      const style = drawer ? getComputedStyle(drawer) : null;
      const open = !!drawer && !!rect?.width && !!rect?.height
        && !drawer.hidden
        && drawer.getAttribute("aria-hidden") !== "true"
        && style.display !== "none"
        && style.visibility !== "hidden";
      bar.classList.toggle("hidden", open);
    };
    const checkAfterInteraction = () => {
      for (const wait of [0, 180, 600]) {
        const timer = setTimeout(() => {
          timers.delete(timer);
          schedule();
        }, wait);
        timers.add(timer);
      }
    };
    document.addEventListener("click", checkAfterInteraction, true);
    window.addEventListener("resize", schedule);
    window.addEventListener("pagehide", () => {
      drawerObserver?.disconnect();
      timers.forEach(clearTimeout);
      timers.clear();
    }, { once: true });
    update();
    setTimeout(schedule, 800);
  }

  function isJdDesktopHost() {
    return location.hostname === "item.jd.com";
  }

  function isSupportedProductPage() {
    const host = location.hostname.toLowerCase();
    const path = location.pathname;
    if (host === "item.jd.com") return /^\/\d+\.html$/i.test(path);
    if (host === "item.m.jd.com" || host === "mitem.jd.hk") {
      return /^\/(?:product\/|ware\/view\.action)/i.test(path);
    }
    if (host === "npcitem.jd.hk") return /^\/\d+\.html$/i.test(path);
    if (host === "item.jd.hk") return true;
    return host === "detail.tmall.com"
      || host === "detail.tmall.hk"
      || host === "item.taobao.com";
  }

  function appendUi(element) {
    (document.body || document.documentElement).appendChild(element);
  }

  function parsePrice(value) {
    const number = Number(String(value || "").replace(/[^\d.]/g, ""));
    return Number.isFinite(number) ? number : Number.MAX_SAFE_INTEGER;
  }

  function parseSales(value) {
    const match = String(value || "").match(/([\d.]+)\s*(万)?/);
    if (!match) return 0;
    return Number(match[1]) * (match[2] ? 10000 : 1);
  }

  function formatPrice(value) {
    if (value == null || value === "") return "가격 정보 없음";
    const text = escapeHtml(String(value).trim());
    return text.startsWith("¥") ? text : `¥${text}`;
  }

  function formatNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString("ko-KR") : String(value || "");
  }

  function showToast(message) {
    document.getElementById("tbis-toast")?.remove();
    const toast = document.createElement("div");
    toast.id = "tbis-toast";
    toast.className = "tbis-toast";
    toast.textContent = message;
    appendUi(toast);
    setTimeout(() => toast.remove(), 2800);
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeAttr(value) {
    return escapeHtml(value).replace(/`/g, "&#96;");
  }

  async function copyProductInfo() {
    if (typeof window.__tbisCopyInfo === "function") {
      return await window.__tbisCopyInfo();
    }
    const url = location.href;
    const { sellPrice, promoPrice } = extractProductPricesFallback();
    const salesVolume = extractSalesVolumeFallback();
    const copyText = `${url}\t${sellPrice}\t${promoPrice}\t${salesVolume}`;
    const ok = await copyToClipboardFallback(copyText);
    return { ok, copyText, sellPrice, promoPrice, salesVolume };
  }

  function extractSalesVolumeFallback() {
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

  function extractProductPricesFallback() {
    let promoPrice = "";
    let sellPrice = "";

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
      const text = document.querySelector(selector)?.textContent || "";
      const match = String(text).match(/[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?/);
      if (match) {
        sellPrice = match[0].replace(/,/g, "");
        break;
      }
    }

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
        const match = String(text).match(/[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?/);
        if (match) {
          promoPrice = match[0].replace(/,/g, "");
          break;
        }
      }
      if (promoPrice) break;
    }

    if (!promoPrice) {
      const meta = document.querySelector("meta[property='product:price:amount'], meta[itemprop='price']");
      const match = String(meta?.content || "").match(/[0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?/);
      if (match) promoPrice = match[0].replace(/,/g, "");
    }

    if (!sellPrice) sellPrice = promoPrice;
    if (!promoPrice) promoPrice = sellPrice;

    return { sellPrice, promoPrice };
  }

  async function copyToClipboardFallback(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {}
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
}
