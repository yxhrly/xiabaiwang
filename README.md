# 瞎掰王 · CPP + HTML + JAVA 混合联机版

> 规则提取自视频 [《你在瞎说什么东西啊……》（BV1ZVxf6ZENs，小潮院长）](https://www.bilibili.com/video/BV1ZVxf6ZENs/)，
> 并与官方桌游《瞎掰王》（9upper）规则交叉校对，详见 [RULES.md](RULES.md)。
> 半成品（`xiabaiwang.html` / `xiabaiwang-online`）中「每人一个词、全场投票、没有大聪明」等错误规则已修正。

## 一、这是什么（三种语言各干啥）

| 语言 | 位置 | 作用 |
| --- | --- | --- |
| **Java 21** | `server/src/xiabaiwang/` | 游戏服务器：房间、身份发放、发言/指认/黄牌状态机、计分、静态托管（标准库实现，**零第三方依赖**） |
| **HTML/CSS/JS** | `public/` | 游戏前端：`index.html` 同时包含「主设备（平板游戏桌）」与「玩家」两套视图，`rules.html` 是规则页；仓库根 `index.html` 是 GitHub Pages 配置台 |
| **C++17** | `tools/wordpack/` | 词库编译器 `wordpack`：把 `词\|拼音\|释义` 文本编译成服务端读取的 `wordpacks/words.json`（带查重与格式校验） |

```
xiabaiwang/
├── index.html              ← GitHub Pages 配置台（连接服务器 / 打开游戏）
├── README.md  RULES.md     ← 本文件 + 规则说明
├── public/                 ← 游戏前端（Java 服务器托管）
│   ├── index.html          ← 主设备 + 玩家双视图
│   └── rules.html          ← 完整规则页
├── server/src/xiabaiwang/  ← Java 服务端（Json / WordBook / Room / GameServer）
├── tools/wordpack/         ← C++ 词库编译器（main.cpp + CMakeLists.txt）
├── wordpacks/              ← default.txt（人写的词库）+ words.json（编译产物）
└── scripts/                ← build.ps1 / run.ps1 / wordpack.ps1
```

## 二、快速开始（本机跑起来）

前置：**JDK 21+**（本机已内置 `E:\办公\AI产物\ACgame\AssettoJava\jdk-21.0.2+13`，脚本会自动探测；也可设 `JAVA_HOME`）。不需要 Maven / Node / Gradle。

```powershell
# 1) 编译 Java 服务端
powershell -ExecutionPolicy Bypass -File scripts/build.ps1

# 2) 启动（默认 8080 端口）
powershell -ExecutionPolicy Bypass -File scripts/run.ps1
```

浏览器打开 <http://localhost:8080> 即可。换端口：`$env:PORT=9000` 后再执行 run.ps1。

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
# 优先用 C++ 工具（cmake 或 g++，任一可用即可）；没有 C++ 工具链时脚本自动用 PowerShell 回退生成同样格式的 JSON
powershell -ExecutionPolicy Bypass -File scripts/wordpack.ps1
# 自定义输入/输出：
powershell -ExecutionPolicy Bypass -File scripts/wordpack.ps1 -InputFile wordpacks\party.txt -Out wordpacks\words.json
```

纯 C++ 工具的编译方式：

```powershell
cmake -S tools/wordpack -B tools/wordpack/build
cmake --build tools/wordpack/build --config Release
tools\wordpack\build\Release\wordpack.exe wordpacks\default.txt -o wordpacks\words.json
```

> 换词库后重启 Java 服务器生效；也可用环境变量 `WORDS_FILE=wordpacks\party.json` 指定别的文件。
> 本机当前**未安装 C++ 工具链**，所以仓库里已放好预生成的 `wordpacks/words.json`；C++ 源码可先在装了 VS / MinGW / CMake 的机器上编译。
> 注意：Windows 下该工具使用窄字符文件路径，**输入/输出请用相对路径或纯英文路径**（脚本已自动转成工程内相对路径，正常用法不受影响）。

## 五、内网穿透（让朋友从公网加入）

先在本机跑起服务器（第二步），再任选一种穿透：

| 方案 | 命令 | 说明 |
| --- | --- | --- |
| **Cloudflare 快速隧道**（推荐，免费免注册） | `cloudflared tunnel --url http://localhost:8080` | 输出 `https://xxx.trycloudflare.com`，填进配置台即可 |
| **ngrok** | `ngrok http 8080` | 免费版地址每次重启会变 |
| **frp** | 需自备一台有公网 IP 的服务器，配置 `frps`/`frpc` | 地址固定，适合长期开黑 |
| **花生壳 / 贝锐** | 客户端映射本机 8080 端口 | 国内直连，无需命令行 |

注意：
- Windows 防火墙需放行 Java 的 8080 端口（首次启动弹窗选「允许」）。
- 局域网同 WiFi 玩不需要穿透，直接用 `http://<平板局域网IP>:8080`（如 `http://192.168.1.5:8080`）。

## 六、GitHub 配置（配置台网站 + 源码托管）

本机没有你的 GitHub 凭据，所以**仓库文件已全部准备好**，你只需要执行下面的命令（需要先 `git config` 好用户名邮箱，并安装 Git）：

```powershell
cd E:\办公\AI产物\xiabaiwang
git init
git add .
git commit -m "xiabaiwang: CPP+HTML+JAVA mixed online party game"
# 在 github.com 新建一个空仓库（不要勾选 README），然后：
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git branch -M main
git push -u origin main
```

开启 **GitHub Pages 配置台**（仓库根目录的 `index.html` 会自动成为站点首页）：

1. 仓库 → `Settings` → `Pages`
2. `Source` 选 **Deploy from a branch**，分支选 `main`，目录选 `/ (root)` → Save
3. 等 1 分钟，访问 `https://<你的用户名>.github.io/<仓库名>/`
4. 在配置台填入你的内网穿透地址 → 「测试连接」→ 「进入游戏」

> 说明：GitHub Pages 只能托管静态页，**游戏本体（Java 服务器）必须在你的电脑上运行**，配置台负责把玩家引导到你开的穿透地址。这就是「GitHub 配置网站 + 内网穿透」的组合方式。
> 如果你想直接把仓库开源共享，把 `README.md` 里的占位链接改成你自己的仓库地址即可。

## 七、测试

```powershell
# 后端端到端：房间/身份/隐私隔离/黄牌/计分/终局/重开（需先启动服务器）
powershell -ExecutionPolicy Bypass -File scripts/e2e-test.ps1

# 前端冒烟：用 Node 跑遍 主设备/玩家 × 全部阶段 的渲染路径（需 Node.js）
node scripts/frontend-smoke.js
```

当前状态：**两套测试全部通过**（后端 50+ 断言，前端 23 个视图）。

## 八、常见问题

| 问题 | 处理 |
| --- | --- |
| `找不到 JDK` | 安装 JDK 21，或设置 `JAVA_HOME` 指向 JDK 目录；本机脚本已内置探测路径 |
| 端口被占用 | `$env:PORT=9000` 换端口；穿透命令里的端口也要同步换 |
| 玩家打不开页面 | 确认穿透地址与本机地址一致、服务器在运行、防火墙已放行 |
| 想改默认计分/轮数 | 平板开局前的「自定义方案」里改，或改 `server/src/xiabaiwang/Room.java` 里的默认值 |
| 房间多久过期 | 闲置 3 小时自动回收；平板「关闭房间」立即解散 |

## 九、规则出处

- 视频：[你在瞎说什么东西啊…… BV1ZVxf6ZENs](https://www.bilibili.com/video/BV1ZVxf6ZENs/)
- 官方规则整理：[桌游《瞎掰王》中文规则](https://186996.com/Rule/9upper.html)
- 计分/黄牌口径：[《瞎掰王》桌游规则（公众号）](http://mp.weixin.qq.com/s?__biz=MzYzMjg1NTA3Mw==&mid=2247483715&idx=1&sn=22442d5068b06833f7f6f8492707a777)
- 完整对照（含半成品错误修正表）：[RULES.md](RULES.md)
