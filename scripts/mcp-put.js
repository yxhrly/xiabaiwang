// 按面板 Upload 工具返回的命令等价执行：Node TLS PUT（校验服务器 SPKI pin + 本地文件 sha256）
// 用法：node scripts/mcp-put.js <本地文件绝对路径> <上传会话命令文件>
"use strict";
const fs = require("fs");
const tls = require("tls");
const crypto = require("crypto");

const local = process.argv[2];
const cmdFile = process.argv[3] || "_up_cmd.txt";
if (!local) {
  console.error("usage: node mcp-put.js <localfile> [cmdfile]");
  process.exit(2);
}
const cmd = fs.readFileSync(cmdFile, "utf8").trim();

// 从官方命令中提取 URL、Bearer、pin
const urlM = cmd.match(/https:\/\/[^\s"']+\/upload\/[A-Za-z0-9_\-]+/);
const tokM = cmd.match(/Bearer\s+([A-Za-z0-9_\-]+)/);
const pinM = cmd.match(/pinnedpubkey\s+sha256\/\/([A-Za-z0-9+/=]+)/);
if (!urlM || !tokM) {
  console.error("cannot parse upload command");
  process.exit(1);
}
const url = new URL(urlM[0]);
const expectedPin = pinM ? pinM[1] : null;
const body = fs.readFileSync(local);
const bodySha = crypto.createHash("sha256").update(body).digest("hex");

const sock = tls.connect(
  {
    host: url.hostname,
    port: Number(url.port) || 443,
    rejectUnauthorized: false, // 面板自签证书，下面用文档给的 SPKI pin 校验
  },
  () => {
    try {
      const x = sock.getPeerX509Certificate();
      const spki = x.publicKey.export({ type: "spki", format: "der" });
      const pin = crypto.createHash("sha256").update(spki).digest("base64");
      if (expectedPin && pin !== expectedPin) {
        console.error("PIN MISMATCH: got " + pin);
        sock.destroy();
        process.exit(1);
      }
      console.log("tls ok, pin " + (expectedPin ? "matched" : "absent"));
    } catch (e) {
      console.error("pin check error: " + e.message);
      sock.destroy();
      process.exit(1);
    }
    const req =
      "PUT " + url.pathname + " HTTP/1.1\r\n" +
      "Host: " + url.hostname + ":" + url.port + "\r\n" +
      "Authorization: Bearer " + tokM[1] + "\r\n" +
      "Content-Type: application/octet-stream\r\n" +
      "Content-Length: " + body.length + "\r\n" +
      "Connection: close\r\n\r\n";
    sock.write(req);
    sock.write(body);
  }
);
let buf = "";
sock.on("data", (d) => { buf += d.toString("utf8"); });
sock.on("error", (e) => { console.error("tls error: " + e.message); process.exit(1); });
sock.on("close", () => {
  const head = buf.split("\r\n\r\n")[0];
  const code = (head.match(/^HTTP\/1\.1 (\d+)/) || [])[1];
  const payload = buf.slice(buf.indexOf("\r\n\r\n") + 4);
  console.log("HTTP " + code);
  console.log("body: " + payload.slice(0, 500));
  console.log("local sha256: " + bodySha);
  process.exit(code === "200" || code === "201" ? 0 : 1);
});
