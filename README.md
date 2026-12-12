# 瞎掰王 · CPP + HTML + JAVA/Node 混合联机版

> 规则提取自视频 [《你在瞎说什么东西啊……》（BV1ZVxf6ZENs，小潮院长）](https://www.bilibili.com/video/BV1ZVxf6ZENs/)，
> 并与官方桌游《瞎掰王》（9upper）规则交叉校对，详见 [RULES.md](RULES.md)。
> 半成品（`xiabaiwang.html` / `xiabaiwang-online`）中「每人一个词、全场投票、没有大聪明」等错误规则已修正。
>
> **不依赖 GitHub**：游戏本体在本机跑（Node 或 Java 二选一），配内网穿透即可联机；GitHub 仅作为可选的源码托管/入口页（见第六节）。

## 一、这是什么（各语言各干啥）

| 语言 | 位置 | 作用 |
| --- | --- | --- |
| **Node.js** | `server.js` | 游戏服务器（**推荐，免编译**）：`node server.js` 直接跑，零第三方依赖 |
| **Java 21** | `server/src/xiabaiwang/` | 同一套协议的 Java 版服务端（标准库实现，零第三方依赖），二选一启动 |
| **HTML/CSS/JS** | `public/` | 游戏前端：`index.html` 同时包含「主设备（平板游戏桌）」与「玩家」两套视图，`rules.html` 是规则页；仓库根 `index.html` 是可选的配置入口页 |
| **C++17** | `tools/wordpack/` | 词库编译器 `wordpack`：把 `词\|拼音\|释义` 文本编译成服务端读取的 `wordpacks/words.json`（带查重与格式校验） |

```
xiabaiwang/
├── index.html              ← 可选配置入口页（GitHub Pages 或双击本地当启动器）
├── package.json            ← npm scripts（start / test 等）
├── README.md  RULES.md     ← 本文件 + 规则说明
├── server.js               ← Node 服务端（推荐，免编译）
├── public/                 ← 游戏前端（Node / Java 服务器托管，通用）
│   ├── index.html          ← 主设备 + 玩家双视图
│   └── rules.html          ← 完整规则页
├── server/src/xiabaiwang/  ← Java 服务端（Json / WordBook / Room / GameServer）
├── tools/wordpack/         ← C++ 词库编译器（main.cpp + CMakeLists.txt）
├── wordpacks/              ← default.txt（主词库 **1845 词**）+ batch1..4.txt（分批素材）+ words.json（编译产物）
└── scripts/                ← build / run / wordpack / merge-words / e2e-test / autotest / tunnel
```

## 二、快速开始（本机跑起来）

### 方式 A：Node.js（推荐，免编译）

前置：Node.js 18+（本机在 `D:\node.exe`）。

```powershell
cd E:\办公\AI产物\xiabaiwang
node server.js          # 或 npm start
```

### 方式 B：Java（原混合方案）

前置：**JDK 21+**（本机已内置 `E:\办公\AI产物\ACgame\AssettoJava\jdk-21.0.2+13`，脚本会自动探测；也可设 `JAVA_HOME`）。不需要 Maven / Gradle。

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build.ps1   # 编译（一次即可）
powershell -ExecutionPolicy Bypass -File scripts/run.ps1    # 启动
```

两种方式都监听 **8080**，浏览器打开 <http://localhost:8080> 即可。换端口：`$env:PORT=9000` 后再启动（Node 直接生效；Java 走 run.ps1 同样生效）。

## 三、对局操作流程（平板 + 手机）

1. **平板**打开 `http://localhost:8080` → 「创建房间」→ 屏幕上出现 **6 位房间号**。
2. **其它设备**（手机/平板）打开同一个地址 → 输入房间号 + 昵称 → 加入。人数 **3～9 人**。
3. 平板上可先改**自定义方案**（总轮数、指认得分、黄牌开关、大聪明随机/轮换）→ 「保存设置」→ 「开始游戏」。
4. 每轮流程（服务器自动推进，平板负责点按钮）：
   - **发牌看词**：每人手机显示同一个词 + 自己的身份；🔑 老实人多显示真实词义；🧠 大聪明公开。平板可「换一题并重抽身份」。所有人点「看好了」。
   - **写解释**：非大聪明每人提交一句话（老实人照词义说，瞎掰人现场编）。平板实时看到全部解释。
   - **指认**：解释公开（顺序打乱）。**大聪明**在自己手机上可先出一次 🟨 黄牌「净他喵扯淡」，再指认老实人。
   - **揭晓**：公开身份与词义 → 计分（指认对：大聪明+老实人各 +2；指认错：被指认的瞎掰人 +2；黄牌：瞎掰人 -1/大聪明 +1，冤枉老实人 大聪明 -3）。
   - 平板点「下一轮」；打完设定轮数 → 最终战绩 → 「再来一局」或「关闭房间」。

## 四、自定义词库（C++ 工具）

词条格式（UTF-8，一行一个，`#` 为注释）：

```
打牙祭|dǎ yá jì|原指每逢初一十五吃肉，现泛指偶尔吃一顿好的
崴泥||比喻事情办砸了、搞糟了        ← 拼音可留空
```

编译：

```powershell
# 合并分批素材 → 去重 → 校验 ≥1000 词（当前 1845）
powershell -ExecutionPolicy Bypass -File scripts/merge-words.ps1

# 优先用 C++ 工具（cmake 或 g++，任一可用即可）；没有 C++ 工具链时脚本自动用 PowerShell 回退生成同样格式的 JSON
powershell -ExecutionPolicy Bypass -File scripts/wordpack.ps1
# 自定义输入/输出：
powershell -ExecutionPolicy Bypass -File scripts/wordpack.ps1 -InputFile wordpacks\party.txt -Out wordpacks\words.json
```

> **局内词语不重复**：服务端按「牌库制」抽词（`server.js` 的 `deck/usedWords`、`Room.java` 同款实现）——
> 一局之内（含中途换题）绝不出现重复词，牌库抽空自动回洗。已由 e2e 测试用「连续换题 13 次、14 词零重复」断言覆盖。

纯 C++ 工具的编译方式：

```powershell
cmake -S tools/wordpack -B tools/wordpack/build
cmake --build tools/wordpack/build --config Release
tools\wordpack\build\Release\wordpack.exe wordpacks\default.txt -o wordpacks\words.json
```

> 换词库后重启服务器（Node 或 Java）生效；也可用环境变量 `WORDS_FILE=wordpacks\party.json` 指定别的文件。
> 本机当前**未安装 C++ 工具链**，所以仓库里已放好预生成的 `wordpacks/words.json`；C++ 源码可先在装了 VS / MinGW / CMake 的机器上编译。
> 注意：Windows 下该工具使用窄字符文件路径，**输入/输出请用相对路径或纯英文路径**（脚本已自动转成工程内相对路径，正常用法不受影响）。

## 五、公网访问（自有域名 + Cloudflare 隧道）

**正式地址（已上线）：<https://xiabaiwang.dpdns.org>** —— Cloudflare Named Tunnel 直连本机 8080，自动 HTTPS、地址永久不变。

```powershell
# 日常启动就两步：
node server.js                                             # 1) 游戏服务器
powershell -ExecutionPolicy Bypass -File scripts/run-tunnel.ps1   # 2) 正式隧道（读 .secrets 的运行 token）
```

> 隧道首次配置见第六节（`scripts/cloudflare-deploy.js` 一次性完成建隧道+DNS+Pages 绑定）；
> `scripts/tunnel.ps1` 的快速隧道降级为**应急备用**（域名隧道挂了时临时顶一下，地址会变）。

### 应急/备用方案

| 方案 | 命令 | 说明 |
| --- | --- | --- |
| **Cloudflare 快速隧道** | `powershell -ExecutionPolicy Bypass -File scripts/tunnel.ps1` | 自动选 cloudflared/localtunnel，输出临时 `https://xxx` 地址 |
| **localtunnel** | `$env:npm_config_cache="$PWD\.npm-cache"; npx --yes localtunnel --port 8080` | `https://xxx.loca.lt`；首次访问要输访客自己公网 IP 当密码 |
| **ngrok / frp / 花生壳** | 各自客户端映射 8080 | 视需要选用 |

注意：
- Windows 防火墙需放行 8080 端口（首次启动弹窗选「允许」；Node 与 Java 都一样）。
- 局域网同 WiFi 玩不需要穿透，直接用 `http://<平板局域网IP>:8080`（如 `http://192.168.1.5:8080`）。

## 六、GitHub + Cloudflare 部署（已完成）

| 资产 | 地址 |
| --- | --- |
| **游戏（自有域名，正式）** | https://xiabaiwang.dpdns.org |
| **配置入口站（自有域名）** | https://www.xiabaiwang.dpdns.org |
| 源码仓库 | https://github.com/yxhrly/xiabaiwang （main 分支） |
| 备用 Pages 地址 | https://yxhrly.github.io/xiabaiwang/ |

### Cloudflare 部署组件（幂等，可重跑）

- `scripts/cloudflare-deploy.js`：用 API Token 一次完成 建 Named Tunnel → 配 ingress → 写 DNS → 绑 Pages 域名
- `scripts/run-tunnel.ps1`：日常启动正式隧道（token 读自 `.secrets/tunnel-token.txt`，不进命令行、不进 git）
- 凭据都在 `E:\办公\AI产物\.secrets\`（仓库之外）：`cloudflare-token.txt`（权限：帐户/Cloudflare Tunnel/编辑 + 区域/DNS/编辑）、`tunnel-token.txt`（脚本生成）、`github-token.txt`
- 仓库根 `CNAME` 文件 = Pages 自定义域名（GitHub Token 对 Pages 子资源无写权限，故走 git 推送生效）
- **面板 MCP 一键部署**：`node scripts/mcp-deploy.js` —— 通过宝塔面板 MCP（Upload → 本地 TLS PUT（SPKI pin + sha256 校验）→ mv 到位 → `systemctl restart xiabaiwang` → 域名自检）把变更推上服务器；依赖 `%APPDATA%\btmcp\config.json`（`btmcp add` 生成）与面板「MCP 服务」的 IP 白名单/读写权限

日常更新就是标准 git 流程（远端已配好）：

```powershell
cd E:\办公\AI产物\xiabaiwang
git add .
git commit -m "your change"
git push
```

推完 Pages 会自动重建（1 分钟内生效），配置站打开后填内网穿透地址 → 测试连接 → 进游戏。

> 说明：仓库原为私有，私有仓库开 Pages 需付费计划，故已按部署需要**设为公开**（内容仅为游戏代码，随时可在
> 仓库 Settings → General → Danger Zone 改回 Private，改回后 Pages 会停止）。
> 游戏本体（Node/Java 服务器）始终跑在你的电脑上，Pages 只负责公网入口页。

## 七、测试

```powershell
# 后端端到端：房间/身份/隐私隔离/黄牌/计分/终局/重开（需先启动服务器）
powershell -ExecutionPolicy Bypass -File scripts/e2e-test.ps1

# 前端冒烟：用 Node 跑遍 主设备/玩家/测试台 × 全部阶段 的渲染路径（需 Node.js）
node scripts/frontend-smoke.js

# 无头自动测试：让页面内置机器人对真实服务器自动打满 3 轮，校验计分总和=7
node scripts/autotest.js
```

当前状态：**三套测试全部通过**（后端 55 项断言 × Node/Java 双后端，含「14 次抽词零重复」；前端 27 个视图；自动测试 14 项断言，总分和=7）。

### 🧪 测试模式（页面内，密码 000000）

1. 打开游戏首页 → 底部「🧪 测试模式（密码保护）」→ 输入密码 **`000000`**。
2. 进入后**自动开房**，一屏显示 **主桌 + 6 名玩家**共 7 个独立面板（走 `/?room=&token=` 深链自动登录，互不干扰）。
3. 机器人自动打满 **3 轮**，固定覆盖四条计分路径：
   - 第 1 轮：黄牌打瞎掰人（-1/+1）+ 指认真人（猜对 +2/+2）
   - 第 2 轮：黄牌冤枉老实人（-3）+ 指认瞎掰人（猜错 +2）
   - 第 3 轮：不出黄牌 + 指认真人 → **终局总分和必须 = 7**
4. 面板可滚动操作（等同真人），顶栏可 **暂停/继续/再来一局**，日志实时显示每步动作与被拒原因。
5. 密码是前端入口闸（防误触），测试模式不改变任何服务端逻辑，跑的就是正式规则代码。

```powershell
# 指定后端地址测试（默认 http://localhost:8080）
powershell -ExecutionPolicy Bypass -File scripts/e2e-test.ps1 -Base http://localhost:8081
```

## 八、常见问题

| 问题 | 处理 |
| --- | --- |
| 用 Java 还是 Node？ | **都行，二选一**：Node 免编译（`node server.js`），Java 是原混合方案；两者协议、前端、词库完全通用，测试均通过 |
| `找不到 JDK` | 用 Node 方式可忽略；走 Java 则安装 JDK 21 或设置 `JAVA_HOME`，脚本已内置探测路径 |
| 端口被占用 | `$env:PORT=9000` 换端口；穿透命令里的端口也要同步换 |
| 玩家打不开页面 | 确认穿透地址与本机地址一致、服务器在运行、防火墙已放行 |
| 想改默认计分/轮数 | 平板开局前的「自定义方案」里改，或改 `server.js` / `Room.java` 里的默认值 |
| 房间多久过期 | 闲置 3 小时自动回收；平板「关闭房间」立即解散 |

## 九、规则出处

- 视频：[你在瞎说什么东西啊…… BV1ZVxf6ZENs](https://www.bilibili.com/video/BV1ZVxf6ZENs/)
- 官方规则整理：[桌游《瞎掰王》中文规则](https://186996.com/Rule/9upper.html)
- 计分/黄牌口径：[《瞎掰王》桌游规则（公众号）](http://mp.weixin.qq.com/s?__biz=MzYzMjg1NTA3Mw==&mid=2247483715&idx=1&sn=22442d5068b06833f7f6f8492707a777)
- 完整对照（含半成品错误修正表）：[RULES.md](RULES.md)
