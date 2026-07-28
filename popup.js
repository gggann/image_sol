"use strict";

const apiForm = document.getElementById("api-form");
const apiInput = document.getElementById("api-base");
const apiStatus = document.getElementById("api-status");
const apiDetail = document.getElementById("api-detail");

initialize();

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error || "요청을 처리하지 못했습니다.");
  return response.result;
}

async function initialize() {
  try {
    const settings = await send({ type: "TBIS_GET_CUTOUT_SETTINGS" });
    apiInput.value = settings.apiBase;
  } catch (error) {
    setStatus("error", "설정 오류", error?.message || String(error));
  }
}

apiForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = apiForm.querySelector("button[type='submit']");
  button.disabled = true;
  setStatus("checking", "확인 중", "BiRefNet 모델 상태를 확인하고 있습니다.");
  try {
    const settings = await send({
      type: "TBIS_SAVE_CUTOUT_SETTINGS",
      apiBase: apiInput.value
    });
    apiInput.value = settings.apiBase;
    const health = await send({
      type: "TBIS_CHECK_CUTOUT_HEALTH",
      apiBase: settings.apiBase
    });
    const device = health.device ? health.device.toUpperCase() : "장치 확인 안 됨";
    setStatus("ready", "연결됨", `${health.backend} · ${device} · 모델 준비 완료`);
  } catch (error) {
    setStatus("error", "연결 실패", error?.message || String(error));
  } finally {
    button.disabled = false;
  }
});

function setStatus(state, label, detail) {
  apiStatus.className = `api-status ${state}`;
  apiStatus.textContent = label;
  apiDetail.className = `api-detail ${state === "error" ? "error" : ""}`;
  apiDetail.textContent = detail;
}

document.getElementById("open-taobao").addEventListener("click", () => {
  chrome.tabs.create({
    url: "https://s.taobao.com/search?imgfile=&js=1&q=&search_type=item&sourceId=tb.index&ie=utf8",
    active: true
  });
});
