#!/usr/bin/env bash
# 瞎掰王云服务器一键部署（宝塔面板终端以 root 执行）
# 前置：本目录已解压部署包（含 server.js / public/ / wordpacks/ / tunnel-token.txt）
# 用法：bash install.sh
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$APP_DIR"
echo "== xiabaiwang deploy: $APP_DIR =="

# ---------- 1. Node.js >= 18 ----------
NODE_BIN="$(command -v node || true)"
NODE_MAJOR=0
if [ -n "$NODE_BIN" ]; then NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0); fi
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "[node] 未找到 >=18 的 Node（当前 $NODE_MAJOR），尝试安装 Node20..."
  if command -v apt-get >/dev/null 2>&1; then
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && apt-get install -y nodejs
  elif command -v dnf >/dev/null 2>&1; then
    curl -fsSL https://rpm.nodesource.com/setup_20.x | bash - && dnf install -y nodejs
  elif command -v yum >/dev/null 2>&1; then
    curl -fsSL https://rpm.nodesource.com/setup_20.x | bash - && yum install -y nodejs
  fi
  NODE_BIN="$(command -v node || true)"
fi
[ -n "$NODE_BIN" ] || { echo "!! Node 安装失败：请在宝塔【软件商店】装 Node.js 版本管理器 -> Node18/20 后重跑本脚本"; exit 1; }
echo "[node] $($NODE_BIN -v)"

# ---------- 2. cloudflared ----------
CF_BIN="/usr/local/bin/cloudflared"
if [ ! -x "$CF_BIN" ]; then
  echo "[cloudflared] 下载中（GitHub + 国内镜像轮询）..."
  URLS=(
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64"
    "https://ghfast.top/https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64"
    "https://gh-proxy.com/https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64"
    "https://mirror.ghproxy.com/https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64"
  )
  OK=0
  for u in "${URLS[@]}"; do
    echo "  try $u"
    if curl -fL --connect-timeout 15 --max-time 300 -o "$CF_BIN.tmp" "$u"; then OK=1; break; fi
  done
  [ "$OK" = "1" ] || { echo "!! cloudflared 下载失败"; exit 1; }
  mv "$CF_BIN.tmp" "$CF_BIN" && chmod +x "$CF_BIN"
fi
echo "[cloudflared] $($CF_BIN --version | head -1)"

# ---------- 3. 隧道 token（部署包里的 tunnel-token.txt -> 系统级 env，600 权限）----------
[ -f "$APP_DIR/tunnel-token.txt" ] || { echo "!! 缺少 tunnel-token.txt（部署包不完整）"; exit 1; }
echo "TUNNEL_TOKEN=$(tr -d '[:space:]' < "$APP_DIR/tunnel-token.txt")" > /etc/xiabaiwang-tunnel.env
chmod 600 /etc/xiabaiwang-tunnel.env

# ---------- 4. systemd 服务（开机自启 + 崩溃自动拉起）----------
cat > /etc/systemd/system/xiabaiwang.service <<EOF
[Unit]
Description=Xiabaiwang game server (node)
After=network.target

[Service]
WorkingDirectory=$APP_DIR
ExecStart=$NODE_BIN server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

cat > /etc/systemd/system/xiabaiwang-tunnel.service <<EOF
[Unit]
Description=Xiabaiwang cloudflare named tunnel
After=network-online.target xiabaiwang.service
Wants=network-online.target

[Service]
EnvironmentFile=/etc/xiabaiwang-tunnel.env
ExecStart=$CF_BIN tunnel run
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now xiabaiwang xiabaiwang-tunnel
sleep 4

# ---------- 5. 自检 ----------
echo "== 自检 =="
echo -n "local ping : "; curl -s --max-time 5 http://localhost:8080/api/ping || echo FAIL
echo
echo -n "domain ping: "; curl -s --max-time 15 https://xiabaiwang.dpdns.org/api/ping || echo FAIL
echo
systemctl is-enabled xiabaiwang xiabaiwang-tunnel
echo "== 完成：https://xiabaiwang.dpdns.org =="
