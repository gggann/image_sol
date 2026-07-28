# BiRefNet 商品抠图 API — 接口文档（面向 AI / 开发者）

> 本文档供其他 AI 或开发者直接阅读与调用。所有字段、状态码、调用示例均与实际服务行为一致。
>
> **服务定位**：局域网商品抠图服务。唯一分割模型是 **BiRefNet**（固定 revision，离线本地加载，
> CUDA + float16）。已关闭鉴权、CORS 全开，任何前端/脚本/AI 均可直接调用，无需 API Key。
>
> 把图片 POST 到 `/v1/separate`，BiRefNet 输出软 alpha，按连接组件拆分互不接触的商品，
> 返回每个商品的透明 PNG 下载地址。

---

## 0. 快速摘要（TL;DR）

| 项 | 值 |
|---|---|
| Base URL | `http://<host>:8765` |
| 鉴权 | **无**（已关闭，直接调） |
| CORS | **全开** `Access-Control-Allow-Origin: *`（浏览器/扩展可直连） |
| 输入格式 | `multipart/form-data` 上传图片二进制（**不要用 Base64**） |
| 输出格式 | JSON 元数据 + 透明 PNG 下载 URL |
| 支持格式 | PNG / JPEG / WebP（**不支持 AVIF**，前端请先转 PNG） |
| 分割模型 | BiRefNet（唯一），固定 revision `e2bf8e4…`，软 alpha |
| 核心接口 | `POST /v1/separate`、`GET /v1/results/{id}/{n}.png`、`GET /health` |
| 交互文档 | `http://<host>:8765/docs` |

**最小调用示例（前端 JS）：**
```js
const form = new FormData();
form.append("image", imageBlob, "source.png");   // 必填：图片二进制
const res = await fetch("http://<host>:8765/v1/separate", { method: "POST", body: form });
const data = await res.json();
// data.objects[*].imageUrl 即可直接 fetch 的透明 PNG 地址（软 alpha）
```

---

## 1. 分割模型与行为

本服务**只有 BiRefNet 一个分割模型**：

- BiRefNet 判断每个像素属于商品前景的概率，输出**软 alpha**（0..255，非二值）。
- 阈值（`BIREFNET_MASK_THRESHOLD=0.5`）**只用于**连接组件分析（把软 alpha 二值化后找互不
  相连的商品块），**不用于**最终 PNG 的 alpha —— 最终 PNG 保留软边缘。
- 每个商品组件的 alpha 只取自它自己的 label（label-isolated），不会和同 bbox 内的邻居串图。
- bbox 按比例 padding 后裁剪，保留软边缘；`area` 仍是二值前景面积，不是 padded bbox 面积。

**已知边界**：BiRefNet 是前景/背景模型，不是实例检测器。互不接触的多个商品可按连接组件拆开；
相互接触/遮挡/由阴影连在一起的商品可能输出为一个 PNG（不引入第二个模型解决）。

`engine` 字段：当前只支持 `birefnet`（或省略）。`sam2` / `birefnet-sam2` / `opencv-legacy` /
`opencv` / `fake` 已移除，传这些值返回 `400 INVALID_PARAMETER`。

`mode` 字段：接受 `product`（默认）并忽略，仅为旧客户端兼容。

---

## 2. 接口详情

### 2.1 `GET /health` — 健康检查

检测服务是否在线、模型是否加载/warmed。**不需要任何请求头**。

模型在启动时立即加载并 warmup，所以 `modelLoaded=true` 意味着一次真实前向传播已成功；若启动
加载失败，进程不会 ready。

**响应** `200`：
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

---

### 2.2 `POST /v1/separate` — 商品抠图（核心接口）

上传图片，返回每个商品的元数据 + 透明 PNG 下载地址。

**Content-Type**：`multipart/form-data`（由客户端/浏览器自动附加 boundary，**不要手动设**）

#### 请求字段

| 字段 | 类型 | 必填 | 默认 | 约束 / 说明 |
|---|---|---|---|---|
| `image` | file | ✅ 是 | — | PNG/JPEG/WebP 二进制（**不支持 AVIF**）；建议 ≤ 20 MiB；像素 ≤ 5000 万 |
| `min_area` | int | 否 | `0`（自动） | `0` = 自动（解析为 `max(256, W*H*0.001)`）；正数 = 用户指定过滤面积 |
| `engine` | string | 否 | `birefnet` | 只接受 `birefnet`（或省略）；已移除的引擎返回 400 |
| `mode` | string | 否 | `product` | 接受并忽略（旧客户端兼容） |

> 旧 OpenCV 参数 `auto_bg_tolerance` / `bg_tolerance` / `bg_sample_size` /
> `max_analysis_side` 仍被接受（为兼容旧页面），但**已忽略**，不影响 BiRefNet 推理。

#### 成功响应 `200`

```json
{
  "requestId": "6bb1987a90db4ae09f11ccf3404a17bb",
  "processingMs": 118,
  "expiresAt": "2026-07-16T12:30:00Z",
  "source": { "width": 1440, "height": 1440, "contentType": "image/jpeg" },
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
      "left": 122, "top": 164, "width": 486, "height": 602,
      "area": 218430,
      "imageUrl": "http://<host>:8765/v1/results/6bb1987a90db4ae09f11ccf3404a17bb/1.png",
      "maskScore": null
    }
  ]
}
```

**字段说明：**

| 字段 | 含义 |
|---|---|
| `requestId` | 本次请求唯一 ID（32 位 hex），用于定位 PNG |
| `processingMs` | 处理耗时（毫秒） |
| `expiresAt` | 结果过期时间（UTC，默认 30 分钟后删除） |
| `source` | 原图宽高 + 实际识别出的 contentType |
| `parameters` | 实际生效的参数回显（model/device/maskThreshold/minArea） |
| `objects` | 对象数组，**按从左到右排序，最多 `BIREFNET_MAX_OBJECTS`（默认 6）**；可为空数组 |
| `objects[].left/top/width/height` | 对象在**原图坐标系**下的（已 padding 的）边界框 |
| `objects[].area` | 二值前景面积（原图像素），**不是** padded bbox 面积 |
| `objects[].maskScore` | 恒为 `null`（BiRefNet 无对象级分数，不伪造） |
| `objects[].imageUrl` | **可直接 GET 下载的透明 PNG 地址**（软 alpha，无需鉴权头） |

---

### 2.3 `GET /v1/results/{request_id}/{object_id}.png` — 下载透明 PNG

- 路径参数：`request_id` = 32 位 hex；`object_id` = 1, 2, 3 …（即 `labelNum`）
- 成功：`200`，`Content-Type: image/png`，`Cache-Control: private, max-age=300`
- PNG 为 4 通道 BGRA，alpha 是软值（0..255，非二值），四角透明
- 结果默认 30 分钟后自动删除，过期返回 `404`/`410`

---

## 3. 错误响应（统一格式）

```json
{
  "error": {
    "code": "INVALID_PARAMETER",
    "message": "当前服务只支持 BiRefNet，不再支持 engine='sam2'",
    "requestId": "6bb1987a90db4ae09f11ccf3404a17bb"
  }
}
```

| HTTP | code | 触发条件 |
|---:|---|---|
| 400 | `INVALID_PARAMETER` | 已移除的 engine（sam2/opencv-legacy 等）或参数越界 |
| 400 | `INVALID_ENGINE` | 未知 engine 名 |
| 413 | `IMAGE_TOO_LARGE` | 文件 > 20 MiB 或像素 > 5000 万 |
| 415 | `UNSUPPORTED_IMAGE` | 格式不支持（如 AVIF）/ 无法解码 / 空文件 |
| 404 | `RESULT_NOT_FOUND` | 结果不存在或路径非法 |
| 410 | `RESULT_EXPIRED` | 结果已过期 |
| 429 | `SERVER_BUSY` | 并发任务过多 |
| 500 | `PROCESSING_FAILED` | 内部处理失败 |
| 503 | `MODEL_NOT_READY` | 模型未就绪 |
| 504 | `PROCESSING_TIMEOUT` | 单次处理超时（默认 30 秒） |
| 507 | `GPU_OUT_OF_MEMORY` | 显存不足 |

> 本服务已关闭鉴权，不再返回 401。

---

## 4. 调用示例

### 4.1 curl
```bash
curl -X POST http://<host>:8765/v1/separate \
  -F "image=@sample.jpg" \
  -F "min_area=0"
```

### 4.2 前端 JS（浏览器 / Chrome 扩展）
```js
const form = new FormData();
form.append("image", imageBlob, "source.png");

const res = await fetch("http://<host>:8765/v1/separate", {
  method: "POST",
  body: form,            // 不要手动设 Content-Type
});
if (!res.ok) {
  const err = await res.json();
  throw new Error(err.error.code);
}
const data = await res.json();

for (const obj of data.objects) {
  const imgRes = await fetch(obj.imageUrl);
  const blob = await imgRes.blob();
  const url = URL.createObjectURL(blob);
  // 渲染 <img>；替换时 URL.revokeObjectURL(url)
}
```

### 4.3 Python
```python
import requests

with open("sample.jpg", "rb") as f:
    resp = requests.post(
        "http://<host>:8765/v1/separate",
        files={"image": ("sample.jpg", f, "image/jpeg")},
        data={"min_area": "0"},
    )
data = resp.json()
for obj in data["objects"]:
    png = requests.get(obj["imageUrl"]).content   # 透明 PNG（软 alpha）
    with open(f"obj_{obj['labelNum']}.png", "wb") as out:
        out.write(png)
```

---

## 5. 典型调用流程

```
1. GET  /health                            → 确认服务在线 + 模型已加载（可选）
2. POST /v1/separate  (image + min_area)   → 拿到 objects[] 元数据
3. GET  /v1/results/{requestId}/{n}.png    → 下载每个透明 PNG（软 alpha）
4. 30 分钟内有效，过期自动删除
```

---

## 6. 环境与限制

| 限制项 | 默认值 |
|---|---|
| 单文件大小 | 20 MiB |
| 解码后像素 | 5000 万 |
| 并发处理 | 1 个任务（`OPENCV_MAX_CONCURRENT_JOBS`） |
| GPU 推理并发 | 1（信号量串行，防 OOM） |
| 单次超时 | 30 秒 |
| 结果保留 | 30 分钟 |
| 计算后端 | BiRefNet / CUDA + float16 |
| 模型 | ZhengPeng7/BiRefNet @ e2bf8e4…（固定，离线本地加载） |

---

## 7. 给 AI 的调用要点（一句话版）

> 这是一个跑在 `http://<host>:8765` 的局域网商品抠图服务，唯一分割模型是 BiRefNet，
> 无需鉴权、CORS 全开。用 `multipart/form-data` 把图片二进制 POST 到 `/v1/separate`，
> 响应 `objects[].imageUrl` 即可直接 GET 下载每个商品的透明 PNG（软 alpha），30 分钟内有效。
> 格式限 PNG/JPEG/WebP，最大 20 MiB。`engine` 只支持 `birefnet`（或不传）。
