const http = require("http");
const net = require("net");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { spawn } = require("child_process");

const PORT = parseInt(process.env.PORT || "3000", 10);
const XPORT = 10086;
const UUID = process.env.UUID || "";
const WS_PATH = process.env.WS_PATH || "/ws";
const BIN = path.join(__dirname, "xray");
const XRAY_URL = "https://github.com/XTLS/Xray-core/releases/download/v25.8.3/Xray-linux-64.zip";

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("ok\n");
});
server.on("upgrade", (req, socket, head) => {
  if (!req.url.startsWith(WS_PATH)) { socket.destroy(); return; }
  const upstream = net.connect(XPORT, "127.0.0.1", () => {
    let raw = req.method + " " + req.url + " HTTP/" + req.httpVersion + "\r\n";
    for (let i = 0; i < req.rawHeaders.length; i += 2) raw += req.rawHeaders[i] + ": " + req.rawHeaders[i + 1] + "\r\n";
    raw += "\r\n";
    upstream.write(raw);
    if (head && head.length) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});
server.listen(PORT, () => console.log("listening", PORT));

function extractEntry(buf, name) {
  let off = 0;
  while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
    const method = buf.readUInt16LE(off + 8);
    const compSize = buf.readUInt32LE(off + 18);
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const fname = buf.toString("utf8", off + 30, off + 30 + nameLen);
    const start = off + 30 + nameLen + extraLen;
    if (fname === name) {
      const comp = buf.subarray(start, start + compSize);
      return method === 0 ? Buffer.from(comp) : zlib.inflateRawSync(comp);
    }
    off = start + compSize;
  }
  throw new Error("entry not found");
}

async function main() {
  if (!UUID) throw new Error("UUID env missing");
  if (!fs.existsSync(BIN)) {
    const resp = await fetch(XRAY_URL, { redirect: "follow" });
    if (!resp.ok) throw new Error("download " + resp.status);
    fs.writeFileSync(BIN, extractEntry(Buffer.from(await resp.arrayBuffer()), "xray"), { mode: 0o755 });
  }
  const cfg = {
    log: { loglevel: "warning" },
    inbounds: [{ port: XPORT, listen: "127.0.0.1", protocol: "vless",
      settings: { clients: [{ id: UUID }], decryption: "none" },
      streamSettings: { network: "ws", wsSettings: { path: WS_PATH } } }],
    outbounds: [{ protocol: "freedom" }]
  };
  const cfgPath = path.join(__dirname, "config.run.json");
  fs.writeFileSync(cfgPath, JSON.stringify(cfg));
  const child = spawn(BIN, ["run", "-config", cfgPath], { stdio: "inherit" });
  child.on("exit", () => setTimeout(() => main().catch(() => {}), 3000));
}
main().catch((e) => { console.error(e.message); setTimeout(() => main().catch(() => {}), 10000); });
