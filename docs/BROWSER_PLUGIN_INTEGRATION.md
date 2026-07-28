# 浏览器插件接入 BiRefNet API 开发文档

生成日期：2026-07-20

本文档给开发浏览器插件的 AI / 开发者使用，目标是把本地 BiRefNet 抠图 API 集成到 Chrome / Edge 浏览器插件里。

当前 API 项目位置：

```text
E:\fastAPI\BiRefNet
```

本地 API 默认地址：

```text
http://127.0.0.1:8765
```

局域网地址示例：

```text
http://10.240.129.15:8765
```

---

## 1. 核心结论

插件不要只把图片 URL 发给 BiRefNet API。

推荐做法是：

```text
页面上的图片
  ↓
插件获取图片元素或当前图片 URL
  ↓
浏览器/插件侧获取图片二进制
  ↓
必要时用浏览器解码并通过 canvas 转成 PNG Blob
  ↓
FormData 上传 PNG/JPEG/WebP Blob 到 BiRefNet API
  ↓
读取 API 返回的 objects[].imageUrl
  ↓
再 fetch 下载透明 PNG
  ↓
在插件 UI 中显示 / 下载 / 替换页面图片
```

原因：

- API 只接受图片二进制上传，不接受“图片 URL 参数”。
- API 直接输入支持 PNG / JPG / JPEG / WebP，不直接支持 AVIF / HEIC。
- 很多电商图片 URL 看起来像 JPG，实际可能是 AVIF，例如 `.jpg.avif`。
- 浏览器能显示 AVIF，不代表后端 OpenCV 能解码 AVIF。
- 页面图片可能有 CDN 参数、防盗链、跨域限制，直接让后端拉 URL 不稳定。
- 浏览器已经能看到图片，插件应尽量利用浏览器侧解码能力。

---

## 2. BiRefNet API 能力摘要

### 2.1 健康检查

```http
GET http://127.0.0.1:8765/health
```

正常返回：

```json
{
  "status": "ok",
  "service": "BiRefNet product cutout API",
  "version": "0.1.0",
  "backend": "birefnet",
  "device": "cuda",
  "modelLoaded": true,
  "modelRevision": "e2bf8e4460fc8fa32bba5ea4d94b3233d367b0e4",
  "opencvVersion": "5.0.0"
}
```

插件启动或第一次使用时，建议先请求 `/health`：

- 连接失败：提示用户本地 API 未启动。
- `modelLoaded=false`：提示模型未加载完成。
- `device=cpu`：可以继续用，但速度可能明显更慢。

### 2.2 商品抠图接口

```http
POST http://127.0.0.1:8765/v1/separate
Content-Type: multipart/form-data
```

请求字段：

| 字段 | 必填 | 说明 |
|---|---:|---|
| `image` | 是 | 图片二进制文件，推荐插件端统一转 PNG Blob |
| `min_area` | 否 | `0` 表示自动，通常传 `0` 或不传 |
| `engine` | 否 | 不要传，默认就是 `birefnet` |
| `mode` | 否 | 可不传，旧兼容字段 |

成功返回：

```json
{
  "requestId": "6bb1987a90db4ae09f11ccf3404a17bb",
  "processingMs": 118,
  "expiresAt": "2026-07-16T12:30:00Z",
  "source": {
    "width": 1440,
    "height": 1440,
    "contentType": "image/png"
  },
  "parameters": {
    "mode": "product",
    "model": "ZhengPeng7/BiRefNet",
    "device": "cuda",
    "maskThreshold": 0.5,
    "minArea": 0
  },
  "objects": [
    {
      "name": "商品区域 1",
      "labelNum": 1,
      "left": 122,
      "top": 164,
      "width": 486,
      "height": 602,
      "area": 218430,
      "imageUrl": "http://127.0.0.1:8765/v1/results/6bb1987a90db4ae09f11ccf3404a17bb/1.png",
      "maskScore": null
    }
  ]
}
```

插件真正要展示或下载的透明图在：

```text
objects[].imageUrl
```

需要再次 `fetch(imageUrl)` 获取 PNG Blob。

### 2.3 输出格式

API 输出固定是透明 PNG。

这是正确设计，因为抠图结果需要 alpha 通道。插件端不要期望 API 返回 JPG。

---

## 3. 推荐插件架构

建议使用 Manifest V3。

推荐模块：

| 模块 | 作用 |
|---|---|
| `content script` | 在网页里识别用户点击/悬停/右键的图片元素 |
| `background service worker` | 负责跨域 fetch 图片、调用本地 BiRefNet API |
| `popup/options page` | 配置 API 地址、显示状态、提供测试按钮 |
| `offscreen document` | 可选，用于在 MV3 后台环境里做 canvas 转码 |

推荐数据流：

```text
content script
  识别目标 <img> / CSS background-image
  发送 image candidate 给 background

background
  获取图片 Blob
  转成 API 可接受格式，优先 PNG
  上传 /v1/separate
  下载 objects[].imageUrl
  返回结果给 content script 或 popup

content script / popup
  显示透明 PNG
  或把页面图片替换成透明结果
```

---

## 4. 图片获取策略

### 4.1 优先使用页面上的图片元素

对于 `<img>`：

```js
function getImageInfoFromElement(img) {
  return {
    tagName: "IMG",
    src: img.currentSrc || img.src,
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
    alt: img.alt || "",
  };
}
```

优先用：

```js
img.currentSrc || img.src
```

原因：

- `currentSrc` 能拿到浏览器实际选择的图片。
- 页面可能使用 `srcset`，`src` 不一定是当前显示的高清图。

### 4.2 支持 CSS background-image

很多电商页面商品图可能不是 `<img>`，而是背景图。

可以从 computed style 获取：

```js
function getBackgroundImageUrl(el) {
  const bg = getComputedStyle(el).backgroundImage;
  const match = bg && bg.match(/^url\(["']?(.*?)["']?\)$/);
  return match ? match[1] : "";
}
```

### 4.3 不建议只传 URL 给后端

不要设计成：

```text
POST /v1/separate { imageUrl: "https://..." }
```

当前 API 没有这个接口，而且后端直接拉 URL 会遇到：

- 防盗链
- Cookie / 登录态缺失
- CDN 根据请求头返回不同格式
- AVIF 后端不能解码
- 内网机器无法访问外网图片

---

## 5. AVIF / WebP / JPG 的正确处理

### 5.1 插件侧推荐统一转 PNG

最稳定方式：

```text
任意浏览器能解码的图片
  ↓
ImageBitmap / HTMLImageElement
  ↓
canvas
  ↓
canvas.toBlob("image/png")
  ↓
上传 PNG Blob
```

这样即使图片 URL 是：

```text
https://img10.360buyimg.com/.../xxx.jpg.avif
```

也可以由浏览器先解码，再转 PNG 给 API。

### 5.2 content script 里直接 canvas 可能失败

如果图片跨域且没有合适 CORS 头，下面流程可能导致 canvas 被污染：

```js
ctx.drawImage(img, 0, 0);
canvas.toBlob(...);
```

常见报错：

```text
Tainted canvases may not be exported
```

因此插件需要准备两套策略。

---

## 6. 推荐图片转 Blob 策略

### 6.1 策略 A：background fetch 原图 Blob

在 background service worker 里 fetch 图片 URL：

```js
async function fetchImageBlob(url) {
  const res = await fetch(url, {
    credentials: "include",
    cache: "force-cache",
  });
  if (!res.ok) {
    throw new Error(`IMAGE_FETCH_FAILED ${res.status}`);
  }
  return await res.blob();
}
```

优点：

- 插件 background 有 host permissions 时，跨域 fetch 更可控。
- 可以带上 cookie。

缺点：

- fetch 到的可能仍是 AVIF。
- API 不直接支持 AVIF，所以还需要转码。

### 6.2 策略 B：用 createImageBitmap + OffscreenCanvas 转 PNG

如果 background 环境支持 `OffscreenCanvas`：

```js
async function blobToPngBlob(blob) {
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return await canvas.convertToBlob({ type: "image/png" });
}
```

这是插件里推荐的核心转码方式。

### 6.3 策略 C：offscreen document 转 PNG

如果 service worker 里不能稳定使用 canvas，使用 Chrome MV3 的 `offscreen document`。

流程：

```text
background
  ↓
创建 offscreen document
  ↓
把图片 Blob / data URL 发给 offscreen document
  ↓
offscreen document 使用普通 canvas 转 PNG
  ↓
把 PNG Blob 返回 background
```

适合需要 DOM / HTMLCanvasElement 的情况。

### 6.4 策略 D：直接上传原 Blob

如果 Blob 类型是 API 支持格式，可以直接上传：

| Blob type | 可否直接上传 |
|---|---|
| `image/png` | 可以 |
| `image/jpeg` | 可以 |
| `image/webp` | 可以 |
| `image/avif` | 不建议，应该转 PNG |
| 空 type 或未知 | 建议转 PNG |

判断示例：

```js
function canUploadDirectly(blob) {
  return ["image/png", "image/jpeg", "image/webp"].includes(blob.type);
}
```

实际建议：为了一致性，插件可以全部转 PNG，再上传。

---

## 7. 调用 BiRefNet API 的代码示例

### 7.1 健康检查

```js
async function checkBiRefNetHealth(apiBase) {
  const res = await fetch(`${apiBase}/health`);
  if (!res.ok) {
    throw new Error(`HEALTH_FAILED ${res.status}`);
  }
  const data = await res.json();
  if (!data.modelLoaded) {
    throw new Error("MODEL_NOT_LOADED");
  }
  return data;
}
```

### 7.2 上传图片 Blob 抠图

```js
async function separateImageBlob(apiBase, imageBlob, options = {}) {
  const form = new FormData();
  form.append("image", imageBlob, options.filename || "source.png");
  form.append("min_area", String(options.minArea ?? 0));

  const res = await fetch(`${apiBase}/v1/separate`, {
    method: "POST",
    body: form,
  });

  const text = await res.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }

  if (!res.ok) {
    const code = payload?.error?.code || `HTTP_${res.status}`;
    const message = payload?.error?.message || "BiRefNet API failed";
    throw new Error(`${code}: ${message}`);
  }

  return payload;
}
```

### 7.3 下载透明 PNG 结果

```js
async function downloadResultPngs(objects) {
  const results = [];

  for (const obj of objects) {
    const res = await fetch(obj.imageUrl);
    if (!res.ok) {
      throw new Error(`RESULT_DOWNLOAD_FAILED ${res.status}`);
    }
    const blob = await res.blob();
    results.push({
      object: obj,
      blob,
      objectUrl: URL.createObjectURL(blob),
    });
  }

  return results;
}
```

使用完 `objectUrl` 后要释放：

```js
URL.revokeObjectURL(result.objectUrl);
```

---

## 8. 完整推荐伪代码

```js
async function cutoutImageFromPageImageUrl(imageUrl) {
  const apiBase = "http://127.0.0.1:8765";

  await checkBiRefNetHealth(apiBase);

  const originalBlob = await fetchImageBlob(imageUrl);

  let uploadBlob;
  if (canUploadDirectly(originalBlob)) {
    uploadBlob = originalBlob;
  } else {
    uploadBlob = await blobToPngBlob(originalBlob);
  }

  // 更稳的选择：无论原始格式是什么，都转 PNG。
  // uploadBlob = await blobToPngBlob(originalBlob);

  const separateResult = await separateImageBlob(apiBase, uploadBlob, {
    filename: "source.png",
    minArea: 0,
  });

  if (!separateResult.objects.length) {
    return {
      requestId: separateResult.requestId,
      objects: [],
      message: "NO_FOREGROUND_FOUND",
    };
  }

  const pngResults = await downloadResultPngs(separateResult.objects);

  return {
    requestId: separateResult.requestId,
    source: separateResult.source,
    objects: pngResults,
  };
}
```

---

## 9. Manifest 权限建议

示例 `manifest.json` 片段：

```json
{
  "manifest_version": 3,
  "name": "BiRefNet Cutout",
  "version": "0.1.0",
  "permissions": [
    "activeTab",
    "contextMenus",
    "storage",
    "scripting"
  ],
  "host_permissions": [
    "http://127.0.0.1:8765/*",
    "http://localhost:8765/*",
    "http://10.240.129.15:8765/*",
    "https://*/*",
    "http://*/*"
  ],
  "background": {
    "service_worker": "background.js",
    "type": "module"
  },
  "content_scripts": [
    {
      "matches": ["https://*/*", "http://*/*"],
      "js": ["content.js"],
      "run_at": "document_idle"
    }
  ]
}
```

说明：

- `http://127.0.0.1:8765/*`：调用本机 API。
- `http://10.240.129.15:8765/*`：如果插件跑在别的电脑上，需要访问局域网 API。
- `https://*/*`、`http://*/*`：用于抓取页面图片。正式发布时应尽量收紧权限。
- `contextMenus`：推荐做右键“抠出此图片”。
- `storage`：保存 API 地址配置。

---

## 10. 用户交互建议

建议插件至少支持这几种入口：

| 入口 | 说明 |
|---|---|
| 右键图片菜单 | 用户右键商品图，点击“BiRefNet 抠图” |
| 悬浮按钮 | 鼠标悬停在商品图上时显示按钮 |
| popup 上传/粘贴 URL | 用户手动选择当前页面图片 |
| 快捷键 | 可选 |

推荐最先实现：

```text
右键图片菜单 → 抠图 → 在 popup/侧边面板显示透明 PNG → 提供下载按钮
```

这样最容易测试，也不容易误操作网页 DOM。

---

## 11. 结果展示与替换页面图片

### 11.1 显示结果

API 可能返回多个对象：

```text
objects[0]
objects[1]
...
```

插件 UI 应该展示多个透明 PNG，而不是只取第一个。

每个结果建议显示：

- 透明 PNG 预览
- `name`
- bbox：`left/top/width/height`
- `area`
- 下载按钮

### 11.2 替换页面图片

如果要把网页里的原图替换成抠图 PNG：

```js
img.src = result.objectUrl;
```

注意：

- 替换后可能改变页面布局。
- 如果有多个 objects，要让用户选择一个。
- 不要默认覆盖原图，建议先预览。

---

## 12. 错误处理文案建议

| 错误 | 插件提示 |
|---|---|
| API 连接失败 | 本地 BiRefNet API 未启动，请先启动 `E:\fastAPI\BiRefNet\scripts\start.ps1` |
| `MODEL_NOT_READY` | 模型还没加载完成或加载失败，请稍后重试或查看日志 |
| `UNSUPPORTED_IMAGE` | 图片格式无法处理，插件会尝试转 PNG；如果仍失败，请换图 |
| `IMAGE_TOO_LARGE` | 图片太大，请换小图或压缩后重试 |
| `GPU_OUT_OF_MEMORY` | 显存不足，请关闭其他占用 GPU 的程序后重试 |
| `PROCESSING_TIMEOUT` | 处理超时，请尝试较小图片 |
| `objects.length === 0` | 没有检测到明显前景商品 |
| canvas tainted | 当前图片跨域限制无法导出，请尝试用 background fetch 或截图方案 |

---

## 13. API 地址配置

插件不要把 API 地址写死。

建议默认：

```text
http://127.0.0.1:8765
```

但允许用户在 options 里改成：

```text
http://10.240.129.15:8765
```

保存到 `chrome.storage.sync` 或 `chrome.storage.local`。

示例：

```js
async function getApiBase() {
  const data = await chrome.storage.local.get({ apiBase: "http://127.0.0.1:8765" });
  return data.apiBase.replace(/\/$/, "");
}
```

---

## 14. 安全注意事项

当前 BiRefNet API：

- 无 API Key。
- CORS 全开。
- 适合可信局域网使用。

插件开发时要注意：

- 不要把用户图片上传到第三方服务器。
- 只上传到用户配置的本地 / 局域网 API。
- 如果插件要发布给别人用，不要默认使用固定内网 IP。
- 不要在日志里打印完整图片二进制或 base64。
- 如果支持批量处理，要限制并发，避免 GPU OOM。

建议插件侧并发：

```text
一次只处理 1 张图
```

---

## 15. 与现有测试页的关系

现有测试页：

```text
E:\fastAPI\BiRefNet\demopage\birefnet-test.html
```

它已经验证过一种可行流程：

```text
URL 图片 / 本地图片
  ↓
浏览器 canvas 转 PNG
  ↓
上传 /v1/separate
  ↓
下载透明 PNG
  ↓
页面预览
```

插件可以复用这个思路，但要额外处理：

- MV3 service worker 没有普通 DOM。
- 跨域图片可能导致 canvas tainted。
- 插件权限和页面权限不同。
- 右键菜单、popup、content script 之间需要消息通信。

---

## 16. 最小可行版本 MVP

建议第一版只做：

1. 右键图片菜单：`BiRefNet 抠图`
2. background 拿到 `info.srcUrl`
3. fetch 图片 Blob
4. 用 `createImageBitmap + OffscreenCanvas` 转 PNG
5. 上传到 `http://127.0.0.1:8765/v1/separate`
6. 下载所有 `objects[].imageUrl`
7. 打开插件结果页显示透明 PNG
8. 每张结果提供下载按钮

先不要做：

- 自动替换网页图片
- 批量处理整页图片
- 多模型选择
- 后端拉 URL
- 高并发

---

## 17. 最小背景脚本示例

下面是说明级代码，开发者应按实际插件结构拆分。

```js
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "birefnet-cutout-image",
    title: "BiRefNet 抠出此图片",
    contexts: ["image"],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "birefnet-cutout-image") return;
  if (!info.srcUrl) return;

  try {
    const apiBase = await getApiBase();
    await checkBiRefNetHealth(apiBase);

    const originalBlob = await fetchImageBlob(info.srcUrl);
    const pngBlob = await blobToPngBlob(originalBlob);
    const data = await separateImageBlob(apiBase, pngBlob, {
      filename: "source.png",
      minArea: 0,
    });

    const results = await downloadResultPngs(data.objects);

    // TODO: 保存 results 到 chrome.storage.session，或发给 popup/结果页展示。
    console.log("BiRefNet results", {
      requestId: data.requestId,
      objects: data.objects,
      resultCount: results.length,
    });
  } catch (error) {
    console.error("BiRefNet cutout failed", error);
    // TODO: 用 chrome.notifications 或 popup 显示错误。
  }
});
```

---

## 18. 验收标准

插件接入完成后，至少验证：

| 测试项 | 预期 |
|---|---|
| `/health` 检测 | API 正常时显示可用 |
| JPG 商品图 | 可以输出透明 PNG |
| PNG 商品图 | 可以输出透明 PNG |
| WebP 商品图 | 可以输出透明 PNG |
| `.jpg.avif` URL | 浏览器/插件转 PNG 后可以输出透明 PNG |
| API 未启动 | 插件给出明确提示 |
| 多商品图片 | 插件展示多个结果 |
| 无前景图片 | 插件提示没有检测到商品 |
| 大图或显存不足 | 插件显示错误，不崩溃 |

---

## 19. 给接手 AI 的一句话说明

这个插件不要把图片 URL 直接交给后端。请在浏览器插件端获取页面图片，优先用 background fetch 获取 Blob，再用浏览器解码能力转成 PNG Blob，通过 `multipart/form-data` 上传到 `POST /v1/separate`。API 返回的 `objects[].imageUrl` 是透明 PNG 下载地址，需要再次 fetch 后展示或下载。API 输入直接支持 PNG/JPEG/WebP，输出固定透明 PNG；AVIF 依赖插件端转 PNG。
