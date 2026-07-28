/* 이미지 처리, 저장소, 해시 등 공통 기능을 제공한다. */
"use strict";

globalThis.TBIS = globalThis.TBIS || {};

{
  const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;

  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function normalizeImageUrl(value) {
    if (!value) return "";
    let url = String(value).trim();
    if (url.startsWith("//")) url = `https:${url}`;
    if (/^(?:jfs|pop)\//i.test(url)) {
      url = `https://img10.360buyimg.com/n1/${url}`;
    }

    try {
      const parsed = new URL(url);
      if (/360buyimg\.com$/i.test(parsed.hostname)) {
        parsed.pathname = parsed.pathname
          .replace(/\/n\d+\//i, "/n1/")
          .replace(/\/s\d+x\d+_jfs\//i, "/jfs/")
          .replace(/\.avif$/i, "");
      }
      if (/alicdn\.com$/i.test(parsed.hostname)) {
        parsed.pathname = parsed.pathname.replace(
          /_(\d+x\d+|q\d+|sum)\.[a-z0-9]+(?:_[a-z0-9]+)?$/i,
          ""
        );
      }
      url = parsed.toString();
    } catch (_) {
      // 주소를 해석하지 못하면 입력값을 그대로 사용한다.
    }
    return url;
  }

  function bytesToBase64(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(binary);
  }

  async function blobToDataUrl(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return `data:${blob.type || "application/octet-stream"};base64,${bytesToBase64(bytes)}`;
  }

  function guessMimeType(url, responseType) {
    if (responseType && responseType.startsWith("image/")) return responseType;
    const path = String(url).split("?")[0].toLowerCase();
    if (path.endsWith(".png")) return "image/png";
    if (path.endsWith(".webp")) return "image/webp";
    if (path.endsWith(".gif")) return "image/gif";
    if (path.endsWith(".avif")) return "image/avif";
    return "image/jpeg";
  }

  function makeFileName(url, mimeType) {
    if (String(url).startsWith("data:")) return `capture.${mimeType.split("/")[1] || "png"}`;
    let name = "product-image";
    try {
      name = new URL(url).pathname.split("/").filter(Boolean).pop() || name;
    } catch (_) {
      // 기본 파일명을 사용한다.
    }
    name = name.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80);
    if (/\.(jpe?g|png|webp|gif|avif)$/i.test(name)) return name;
    const extension = mimeType.replace("image/", "").replace("jpeg", "jpg") || "jpg";
    return `${name}.${extension}`;
  }

  async function prepareImage(imageUrl, maxBytes = DEFAULT_MAX_BYTES) {
    const candidates = [...new Set([normalizeImageUrl(imageUrl), imageUrl].filter(Boolean))];
    let lastError = new Error("이미지 주소가 없습니다.");

    for (const url of candidates) {
      try {
        const response = await fetch(url, {
          credentials: "include",
          cache: "no-store"
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const contentLength = Number(response.headers.get("content-length") || 0);
        if (contentLength > maxBytes) throw new Error("이미지 크기가 제한을 초과했습니다.");

        const blob = await response.blob();
        if (!blob.size) throw new Error("이미지가 비어 있습니다.");
        if (blob.size > maxBytes) throw new Error("이미지 크기가 제한을 초과했습니다.");
        if (blob.type && !blob.type.startsWith("image/") && blob.type !== "application/octet-stream") {
          throw new Error(`이미지가 아닌 응답입니다: ${blob.type}`);
        }

        const mimeType = guessMimeType(url, blob.type);
        return {
          dataUrl: await blobToDataUrl(blob),
          mimeType,
          fileName: makeFileName(url, mimeType)
        };
      } catch (error) {
        lastError = error;
        console.warn("[tbis] 이미지 다운로드 실패", url, error);
      }
    }

    throw new Error(`이미지 다운로드에 실패했습니다: ${lastError.message}`);
  }

  async function resizeForMapi(dataUrl) {
    let bitmap;
    try {
      const blob = await (await fetch(dataUrl)).blob();
      bitmap = await createImageBitmap(blob);
      const ratio = Math.min(1, 300 / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * ratio));
      const height = Math.max(1, Math.round(bitmap.height * ratio));
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, width, height);
      context.drawImage(bitmap, 0, 0, width, height);
      return blobToDataUrl(await canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 }));
    } catch (error) {
      console.warn("[tbis] mapi 이미지 변환 실패, 원본 사용", error);
      return dataUrl;
    } finally {
      bitmap?.close?.();
    }
  }

  function randomBase64(length) {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return bytesToBase64(bytes);
  }

  async function sha256Base64(text) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return bytesToBase64(new Uint8Array(digest));
  }

  function md5(value) {
    const rotate = (number, bits) => (number << bits) | (number >>> (32 - bits));
    const add = (left, right) => {
      const low = (left & 0xffff) + (right & 0xffff);
      const high = (left >>> 16) + (right >>> 16) + (low >>> 16);
      return (high << 16) | (low & 0xffff);
    };
    const round = (fn, a, b, c, d, word, bits, constant) =>
      add(rotate(add(add(a, fn(b, c, d)), add(word, constant)), bits), b);
    const ff = (a, b, c, d, x, s, t) => round((u, v, w) => (u & v) | (~u & w), a, b, c, d, x, s, t);
    const gg = (a, b, c, d, x, s, t) => round((u, v, w) => (u & w) | (v & ~w), a, b, c, d, x, s, t);
    const hh = (a, b, c, d, x, s, t) => round((u, v, w) => u ^ v ^ w, a, b, c, d, x, s, t);
    const ii = (a, b, c, d, x, s, t) => round((u, v, w) => v ^ (u | ~w), a, b, c, d, x, s, t);

    const bytes = new TextEncoder().encode(String(value));
    const words = new Array((((bytes.length + 8) >>> 6) + 1) * 16).fill(0);
    bytes.forEach((byte, index) => {
      words[index >> 2] |= byte << ((index % 4) * 8);
    });
    words[bytes.length >> 2] |= 0x80 << ((bytes.length % 4) * 8);
    words[words.length - 2] = bytes.length << 3;
    words[words.length - 1] = bytes.length >>> 29;

    let a = 0x67452301;
    let b = 0xefcdab89;
    let c = 0x98badcfe;
    let d = 0x10325476;
    const shifts = [
      [7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]
    ];
    const constants = Array.from({ length: 64 }, (_, index) =>
      Math.floor(Math.abs(Math.sin(index + 1)) * 0x100000000) | 0
    );

    for (let offset = 0; offset < words.length; offset += 16) {
      const original = [a, b, c, d];
      for (let index = 0; index < 64; index += 1) {
        const phase = Math.floor(index / 16);
        const wordIndex = phase === 0
          ? index
          : phase === 1
            ? (5 * index + 1) % 16
            : phase === 2
              ? (3 * index + 5) % 16
              : (7 * index) % 16;
        const fn = [ff, gg, hh, ii][phase];
        const next = fn(
          a,
          b,
          c,
          d,
          words[offset + wordIndex],
          shifts[phase][index % 4],
          constants[index]
        );
        [a, b, c, d] = [d, next, b, c];
      }
      [a, b, c, d] = [add(a, original[0]), add(b, original[1]), add(c, original[2]), add(d, original[3])];
    }

    return [a, b, c, d]
      .map((word) => [0, 8, 16, 24].map((shift) => ((word >>> shift) & 0xff).toString(16).padStart(2, "0")).join(""))
      .join("");
  }

  TBIS.core = {
    delay,
    normalizeImageUrl,
    blobToDataUrl,
    prepareImage,
    resizeForMapi,
    randomBase64,
    sha256Base64,
    md5
  };
}
