# 第一轮 Debug 计划（2026-12-11）

1. [A1] server.js：离线判定（6s 无心跳=离线）；离线者不参与角色分配；chief/honest 掉线 → 自动重抽身份（回 read，清解释，notice 提示）；read/explain 完成条件只统计在线玩家；在线<2 时暂停等待
2. [A2] server.js：host(游戏桌)状态去身份化 —— 不下发 honestId、players.role 仅 reveal/final、word 不带 m；新增 notice 字段
3. [A3] server.js：新增 GET /api/offline-draw?players=N → {word:{w,p,m}, chiefId, honestId}（线下模式用，无房间）
4. [A4] 前端：输入保护（input 聚焦时不渲染，blur 后补渲染，杜绝中文输入被打断）
5. [A5] 前端：host 视图删词义/身份展示（statusList 仅 chief 公开标签）
6. [A6] 前端：线下模式（入口卡片 → 抽身份逐人查看 / 看解释 / 15秒+自定义计时）
7. [A7] 前端：演示模式（?demo=1：六人自动、3轮一局无限循环、宣传横幅+解说文案+域名露出）
8. [A8] Java 同步 A1-A3（Room/GameServer）
9. [B] 词库：删 default.txt/batch*.txt，写 wordpacks/v2/part*.txt 共1000词（词更冷僻，释义150字±15），merge≥1000 校验，C++ 工具释义上限 300→700 字节
10. [C] 测试：e2e（host 不暴露身份断言、掉线重抽用例、offline-draw）、autotest（改用玩家 state 的 roles 指认）、smoke（线下/演示视图）
11. [D] git 提交 → 面板 MCP（HTTP JSON-RPC 直连 https://152.175.227.100:8765/.../mcp，token 在 %APPDATA%\btmcp\config.json）tools/list 找上传工具 → 推送变更 → systemctl restart xiabaiwang → 域名验证

关键决策：
- 离线重抽只在「离线者占 chief/honest」时触发（防循环重抽）
- 完成条件（看词/解释）只算在线玩家，离线者不阻塞
- autotest 指认目标改从玩家 state 的 me.role 取（host 不再有 honestId）
- 词库释义 150 字 = 本义+出处/用法+引申，写实不注水
