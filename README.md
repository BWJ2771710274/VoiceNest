<div align="center">

# 🎙️ VoiceNest

**局域网多人语音对讲系统 — 开箱即用，不依赖公网，不依赖任何云服务**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-green.svg)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)]()
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)]()

</div>

---

## 项目说明

> 本项目基于 [FeiDEV007/LAN-Voice-Server](https://github.com/FeiDEV007/LAN-Voice-Server) 修改而来。感谢原作者 FeiDEV007 提供的优秀开源基础。
>
> 在原项目的基础上，本项目新增了以下功能：
>
> - **图形化管理后台** — 独立 `/admin` 页面，账号密码存于 `admin.json`，改文件即时生效、无需重启
> - **多房间可视化管理** — 后台一键创建 / 删除房间，数据持久化到 `rooms.json`；删房会自动把室内成员请回大厅
> - **IP 命名与拉黑** — 自动记录访问者的真实局域网 IP，可为其命名（如「七1班讲台」）并强制覆盖其显示昵称；支持拉黑，被拉黑设备一连上即被拦截，无法进入任何界面
> - **免点击自动进房** — 把某个 IP 绑定到房间后，该设备打开网页就自动进入指定房间，适合教室一体机、值班室等开机自启场景
> - **按住说话（PTT）** — 进房默认静音，按住才发声；持有状态通过 WebSocket 信令广播，所有人在同一帧看到「正在说话」，不靠音频音量猜测
> - **班级选择大厅** — 打开网页先进大厅浏览房间列表，点击后才申请麦克风权限，不再强制进房、不再一进来就要权限
> - **完整的移动端适配与中文界面**

---

## ✨ 为什么选择 VoiceNest

| 优点 | 说明 |
|---|---|
| **一条命令起步** | `npm install && npm start`，没有数据库、没有账号体系、没有外部依赖 |
| **真正零外网** | 音频走 WebRTC 点对点直连，同一局域网内不经过服务器中转，断网也能对讲 |
| **HTTPS 自动就绪** | 启动时自动生成自签名证书，浏览器麦克风权限所需的 HTTPS 环境无需手工配置 |
| **一个 exe 就跑起来** | 用 [pkg](https://github.com/vercel/pkg) 打包成单文件 Windows 程序，接收端不需要装 Node.js |
| **说话状态零延迟** | `ptt_start` / `ptt_end` 走信令通道即时广播，不像音量检测那样有一两秒延迟或误判 |
| **数据全在本地** | 房间、管理员、IP 配置均为同目录下的 JSON 文件，拷走文件夹即完成迁移与备份 |
| **后台无需重启** | 改密码、建房间、拉黑 IP 全部热生效，服务可以长期挂着不动 |

---

## 🚀 快速开始

### 方式一：从源码运行（推荐）

```bash
# 1. 进入项目目录后安装依赖
npm install

# 2. 启动服务
npm start
```

启动后浏览器会自动打开管理后台。若没有自动打开，手动访问：

- 用户端：`https://localhost:3443`
- 管理后台：`https://localhost:3443/admin`

把 `https://<本机局域网IP>:3443` 发给同一网络内的其他人即可。

> **首次访问提示「连接不安全」是正常的** — 这是自签名证书。
> Chrome / Edge 点「高级」→「继续前往」，Firefox 点「高级」→「接受风险并继续」。

### 方式二：Windows 单文件 exe

```bash
npm install
npm run build
```

产物在 `dist/VoiceNest.exe`。**把 `public/` 文件夹和 exe 放在同一目录**，双击 exe 即可。

### 上手三步

1. 打开 `https://<IP>:3443/admin`，用默认账号 **admin / admin123** 登录
2. 在「班级房间」新建一个房间，例如「七1班」
3. 回到 `https://<IP>:3443`，大厅里就会出现这个房间，点进去即可按住说话

> ⚠️ **第一件事：改掉默认密码。** 编辑 exe / server.js 同目录下的 `admin.json`，保存即生效，不用重启。

---

## 🖥️ 管理后台

访问 `https://<IP>:3443/admin`（无需 `.html` 后缀）。

### 班级房间

- 输入名称创建房间，房间号由服务器随机生成（6 位十六进制）
- 删除房间时，房间内所有成员会收到提示并被送回大厅
- 所有变更实时推送到已打开大厅的客户端，无需刷新

### IP 管理

所有访问过系统的设备会自动出现在列表中，并标注在线 / 离线。

| 操作 | 效果 |
|---|---|
| **命名** | 该 IP 进入系统后强制显示此名称，忽略用户自己填写的昵称 |
| **绑定班级** | 该 IP 打开网页即自动进入指定房间，无需任何点击 |
| **拉黑** | 该 IP 立即断开且无法再连接；已在线者会被即时踢出 |

> 命名、绑定、拉黑三项互相独立，可只设其中一项。

---

## 📖 使用说明

### 按住说话（PTT）

- 进入房间后麦克风默认关闭
- **按住**底部大按钮说话，**松开**立即回到静音
- 说话期间，自己和其他成员的界面上都会实时高亮「正在说话」
- 支持键盘：焦点不在输入框时，按住空格同样可以发言

### 免点击自动进房

适合教室电脑、值班室等「开机就该在房间里」的场景，有两种方式：

**方式 A：后台绑定（推荐）**

给该 IP 绑定一个房间即可。之后这台设备打开网址就直接落在房间里，不需要点任何按钮。

**方式 B：URL 参数**

```
https://<IP>:3443/?auto=1&room=<房间号>&name=<昵称>
```

| 参数 | 说明 |
|---|---|
| `auto=1` | 开启自动进房 |
| `room` | 指定房间号（省略则使用后台为该 IP 绑定的房间） |
| `name` | 指定昵称（该 IP 已被命名时此参数无效） |

> 如果浏览器仍然拦截了麦克风，页面会显示一个「点击开始对讲」按钮，点一次即可，不会白屏卡住。

---

## ⚙️ 配置项

全部通过环境变量控制，无需修改代码：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `3443` | HTTPS / WSS 监听端口 |
| `ADMIN_USER` | — | 管理员账号，设置后**优先于** `admin.json` |
| `ADMIN_PASSWORD` | — | 管理员密码，设置后**优先于** `admin.json` |
| `NO_OPEN` | — | 设为任意值可禁止启动时自动打开浏览器（适合服务器 / 后台运行） |

```bash
# macOS / Linux
PORT=8443 ADMIN_USER=boss ADMIN_PASSWORD='a-strong-password' npm start

# Windows PowerShell
$env:PORT=8443; $env:ADMIN_PASSWORD="a-strong-password"; npm start
```

未设置 `ADMIN_USER` / `ADMIN_PASSWORD` 时，账号密码来自 `admin.json`（首次启动自动生成 `admin / admin123`）。

---

## 🏗️ 工作原理

```
浏览器 A ──WebSocket──▶  Node.js 信令服务  ◀──WebSocket── 浏览器 B
        └──────────── WebRTC 点对点音频 ────────────┘
                   （音频不经过服务器）
```

1. 客户端通过 WebSocket 连接信令服务器，服务器从 `remoteAddress` 解析真实 IP 并下发房间列表
2. 加入房间后，新成员主动向已有成员发起 `offer`，服务器只负责转发 `offer` / `answer` / `ice_candidate`
3. 连接建立后，音频在浏览器之间直连传输，服务器不参与媒体流
4. `ptt_start` / `ptt_end` 仅用于状态同步，与音频通路相互独立

---

## 📁 项目结构

```
VoiceNest/
├── server.js              # 信令服务：Express + ws + 自动 HTTPS
├── public/
│   ├── index.html         # 用户端：班级大厅 + 语音房间
│   ├── app.js             # WebRTC / PTT / 聊天逻辑
│   ├── style.css          # 用户端样式
│   ├── admin.html         # 管理后台页面
│   ├── admin.js           # 后台交互逻辑
│   └── admin.css          # 后台样式
├── admin.json             # 管理员账号（运行时生成，已 gitignore）
├── rooms.json             # 房间数据（运行时生成，已 gitignore）
├── ip_config.json         # IP 配置（运行时生成，已 gitignore）
├── package.json
└── LICENSE
```

> 三个 JSON 数据文件不会提交到仓库，首次启动时自动生成。

---

## 🔐 安全提示

- 默认密码 `admin / admin123` 仅用于首次体验，**部署后请立即修改**
- 生产环境建议通过 `ADMIN_PASSWORD` 环境变量注入密码，避免明文落在磁盘
- 服务默认监听 `0.0.0.0`，请只在可信的局域网内使用，不要直接暴露到公网
- 自签名证书仅用于满足浏览器对麦克风的 HTTPS 要求，不具备公信力，请勿用于其他用途

---

## ❓ 常见问题

**Q：浏览器提示「连接不安全」/ 证书无效？**
自签名证书的正常表现。Chrome / Edge 选「高级 → 继续前往」，或点地址栏的「不安全」手动放行。

**Q：点了「按住说话」，别人听不到？**
按顺序排查：① 两端都刷新一次页面；② 确认浏览器已允许麦克风；③ 确认两台设备在同一网段、能互相访问；④ 查看页面顶部是否提示「与对方的音频连接失败」。

**Q：别人听得到我，我听不到别人？**
大概率是浏览器拦截了自动播放。点一下页面任意位置即可恢复；或在浏览器设置中允许该站点自动播放。

**Q：局域网没有外网，能正常说话吗？**
可以。WebRTC 会优先使用局域网直连地址；默认配置里的公共 STUN 只在外网可用时起作用，缺失不影响内网通信。

**Q：改完 `admin.json` 需要重启吗？**
不需要。每次登录都会重新读取该文件，保存新密码后下一个登录请求立即采用。

**Q：房间数据存在哪？怎么备份？**
存在程序同目录的 `rooms.json` / `admin.json` / `ip_config.json`，直接复制这三个文件即可完成备份。

---

## 🛠️ 构建 Windows 单文件程序

```bash
npm install
npm run build
# 产物：dist/VoiceNest.exe
```

分发时请把 `public/` 目录放在 exe 同级，程序启动时从磁盘读取前端文件——因此**修改前端无需重新打包**，刷新浏览器即可生效。

---

## 🤝 贡献

欢迎提交 Issue 和 Pull Request。

1. Fork 本仓库
2. 新建分支：`git checkout -b feature/your-feature`
3. 提交改动：`git commit -m "feat: 你的改动"`
4. 推送分支：`git push origin feature/your-feature`
5. 发起 Pull Request

---

## 📄 许可证与致谢

本项目采用 [MIT License](LICENSE)。

- 原始项目：[FeiDEV007/LAN-Voice-Server](https://github.com/FeiDEV007/LAN-Voice-Server)
- 本项目在其基础上扩展了管理后台、房间管理、IP 管理与 PTT 等功能

感谢所有为局域网语音通信开源生态做出贡献的开发者。
