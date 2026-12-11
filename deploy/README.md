# 宝塔面板部署步骤（把游戏搬到云服务器）

> 架构不变：Cloudflare 域名隧道 -> 服务器上的 `node server.js`。
> **域名 / DNS / GitHub Pages 全部不用动**，防火墙也不用开任何入站端口（隧道是服务器主动向外连的）。

## 一、准备部署包（在你 Windows 本机）

把仓库（去掉 `.git`、`.npm-cache`、`logs`、`tools/cloudflared.exe`）连同 `E:\办公\AI产物\.secrets\tunnel-token.txt` 一起压成 `xiabaiwang-deploy.zip`，**必须包含根目录的 `tunnel-token.txt`**（安装脚本靠它连 Cloudflare）。

## 二、宝塔面板操作

1. **软件商店** -> 安装 **Node.js 版本管理器** -> 装 **Node 18 或 20**（脚本也会自动装，装过就跳过）
2. **文件** -> 上传 `xiabaiwang-deploy.zip` 到 `/www/wwwroot/` -> 右键 **解压**
3. **终端**（root）执行：

```bash
cd /www/wwwroot/xiabaiwang   # 以实际解压目录为准
bash install.sh
```

脚本自动完成：检查/安装 Node -> 下载 cloudflared（GitHub+镜像轮询）-> 安装隧道 token（600 权限）-> 注册 systemd 服务 `xiabaiwang`（游戏）与 `xiabaiwang-tunnel`（隧道）-> **开机自启 + 崩溃自动拉起** -> 自检输出两个 ping。

## 三、验证

- 脚本末尾 `domain ping` 返回 `{"ok":true,...}` 即成功
- 手机打开 <https://xiabaiwang.dpdns.org> 建房测试
- `systemctl status xiabaiwang xiabaiwang-tunnel` 看状态；日志：`journalctl -u xiabaiwang -f`

## 四、日常维护

| 操作 | 命令 |
| --- | --- |
| 重启游戏 | `systemctl restart xiabaiwang` |
| 重启隧道 | `systemctl restart xiabaiwang-tunnel` |
| 看游戏日志 | `journalctl -u xiabaiwang -f` |
| 更新版本 | 上传新代码覆盖 -> `systemctl restart xiabaiwang` |

## 五、安全说明

- `tunnel-token.txt` 只进部署包/服务器，**永远不进 git**
- 云安全组/宝塔防火墙**无需**放行 8080 入站（外网只能通过 Cloudflare 隧道进来）
- 服务器上 `node` 监听 8080 仅本机与隧道使用，不要在安全组开放它