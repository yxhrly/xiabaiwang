// 下载 cloudflared（Windows amd64）到 tools/cloudflared.exe
// 用 Node 的 fetch 下载：本机沙箱禁用了 schannel，curl/PowerShell 的 HTTPS 会失败，Node 自带 OpenSSL 不受影响。
// GitHub 直连不稳时自动轮询国内镜像。
"use strict";
const fs = require("fs");
const path = require("path");

const URLS = [
  "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe",
  "https://ghfast.top/https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe",
  "https://gh-proxy.com/https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe",
  "https://mirror.ghproxy.com/https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe",
];
const DST = path.join(__dirname, "..", "tools", "cloudflared.exe");

async function attempt(url, tag) {
  console.log("[download] fetching", url, tag);
  const t0 = Date.now();
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(600000) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let n = 0;
  let last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.length;
    if (n - last >= 8 * 1024 * 1024) {
      last = n;
      console.log(
        `[download] ${(n / 1048576).toFixed(0)}/${(total / 1048576).toFixed(0)} MB, ` +
          `${((Date.now() - t0) / 1000).toFixed(0)}s`
      );
    }
  }
  if (n < 10 * 1024 * 1024) throw new Error("file too small: " + n);
  fs.writeFileSync(DST, Buffer.concat(chunks));
  console.log(`[download] ok: ${(n / 1048576).toFixed(1)} MB in ${((Date.now() - t0) / 1000).toFixed(0)}s ->`, DST);
}

async function main() {
  fs.mkdirSync(path.dirname(DST), { recursive: true });
  let lastErr = null;
  for (let round = 1; round <= 3; round++) {
    for (let i = 0; i < URLS.length; i++) {
      try {
        await attempt(URLS[i], `(round ${round}, source ${i + 1}/${URLS.length})`);
        return;
      } catch (e) {
        lastErr = e;
        console.error(`[download] source ${i + 1} failed: ${e.message}; next in 3s...`);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }
  throw lastErr;
}

main().catch((e) => {
  console.error("[download] failed:", e.message);
  process.exit(1);
});
