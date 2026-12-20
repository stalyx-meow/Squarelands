# 方域 · Squarelands

**在浏览器里和朋友一起建城、生产和贸易。**

从一座城起步，开采矿产、发展农业和工业，再用铁路和航空连接各城。所有玩家共享一个持续运行的世界，账号和进度保存在服主的服务器上。

[English](README.en.md) · [玩法手册](GAMEPLAY.md) · [更新计划](docs/NEXT_STEPS.md) · [开发与部署](DEVELOPMENT.md) · [发行版](https://github.com/stalyx-meow/Squarelands/releases)

## 2.3.0 工业发展

在同一座城建好学校和实验室，供电后进入「城市 → 科研」，从冶炼开始解锁炼钢厂、机械厂和芯片厂。缺原料时到「仓储 → 生产关系图」查配方，也可以向其他玩家采购成品、购买技术授权或互换自研成果。

城池升到 3 级后，在「城市 → 城市专业化」选择七种方向之一。把高炉建在铁矿旁可增产 15%，工业设施集中还会增加排放。建造前可查看受益建筑和排放变化。独立 AI 也会按发展偏好安排产业和科研。详见[工业发展手册](GAMEPLAY.md#工业发展)和[版本计划](docs/NEXT_STEPS.md#23-工业发展)。

## 下载完整包

**自己玩或开服只需下载 Server。** 包内已有游戏网页、服务端控制台和运行环境，无需另装 Node.js。解压后运行 Squarelands Server，启动世界，点击「打开游戏 / 管理页面」。其他玩家用浏览器打开你分享的网址即可。

| 系统 | 开服和单人游玩 | 桌面窗口（可选） |
| --- | --- | --- |
| Windows x64 | [Server ZIP](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Server-win-x64.zip) | [Client ZIP](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Client-win-x64.zip) |
| macOS（Apple 芯片） | [Server ZIP](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Server-mac-arm64.zip) | [Client ZIP](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Client-mac-arm64.zip) |
| macOS（Intel） | [Server ZIP](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Server-mac-x64.zip) | [Client ZIP](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Client-mac-x64.zip) |
| Linux x64（需图形桌面） | [Server tar.gz](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Server-linux-x64.tar.gz) | [Client tar.gz](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Client-linux-x64.tar.gz) |

每次推送到 `main`，全部检查和构建成功后，上面的链接就会指向新的[预发布版](https://github.com/stalyx-meow/Squarelands/releases/tag/continuous)。可下载 [SHA-256 校验清单](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/SHA256SUMS.txt)核对文件。`v*` 标签对应的[正式版](https://github.com/stalyx-meow/Squarelands/releases)单独保留。

**升级前请停服并备份世界。** 已安装的轻量更新会优先于完整包内的代码。要使用新包内置代码，请在停服时点击「回退代码」直至按钮变灰，再启动世界。

![方域网页版世界地图](docs/preview.png)

[登录界面预览](docs/web-login.png)

## 加入游戏

直接在浏览器打开服主提供的网址，例如 `http://192.168.1.10:3210` 或 `https://game.example.com`，注册或登录即可。已有玩家使用原服务器的账号即可继续游戏。

- **第一座城免费。** 在地图上选一块无主的平原、丘陵或高原建城，先保证粮食、供水和住房。
- 拖动地图探索，用滚轮或双指缩放。点选地块可查看地形、矿藏、归属和可用操作。
- 从顶部切换城池、查看资源，从底部导航进入仓储、贸易、运输、联盟和消息等功能。

## 从源码开服

安装 **Node.js 24+**，在项目根目录运行以下命令。网页和服务端都使用项目自带的代码，无需安装桌面依赖。

```sh
npm start
```

打开 [http://127.0.0.1:3210](http://127.0.0.1:3210)。首次启动时终端会显示管理账号 `root` 的初始密码，请保存并及时修改。日常游玩可以注册普通账号。

局域网联机时，让网页监听所有网卡。下面的示例把兼容 TCP 接口限制在本机。

```sh
HOST=0.0.0.0 TCP_HOST=127.0.0.1 npm start
```

Windows PowerShell 可先执行 `$env:HOST="0.0.0.0"` 和 `$env:TCP_HOST="127.0.0.1"`，再运行 `npm start`。把网址中的 `127.0.0.1` 换成服主电脑的局域网 IP，分享给同一网络的玩家。公网部署请参考 [HTTPS 反向代理](DEVELOPMENT.md#https-反向代理示例)。网页默认使用端口 **3210**，无需转发 [兼容 TCP 接口](docs/TCP_PROTOCOL.md) 的端口 3211。

## 主要规则

- 城市默认最高 5 级。升级提高领地容量，仍需自行解锁相邻地块；临近地图边缘自动扩图。同一玩家两城边界可转让地块，空地可以放弃，须维持领地连通。
- 每城默认各预留 4 名建筑工人和运输工人。缺工、缺电或原料不足影响生产；建筑升级提升对应产量与加成。
- 矿石需要精炼成锭，原油需要炼成燃油。粮田/蔬菜田可转换，居民需要主食、衣物、蔬菜、肉制品、水和电力。
- 生鲜共享冷藏容量，其余物资分别计算仓储容量。资金不限容量。默认库存低于容量 5% 自动调入，超过 95% 自动出售，可逐项调整或关闭；支持固定每周期城际调拨。
- 铁路每人运 250 单位，航空 500，普通 50。默认优先可用铁路/航空，约 50 格为同距离交叉点：短途铁路、长途航空占优。铁路允许自有水域铺设，为独立图层。车站/机场直连本城统一库存；两端需运营设施，铁路须连续、航空需燃油。普通运输可显示回退原因。
- 玩家可发布现货、求购和未来产能合约，允许出售/收购城池。联盟支持邀请、申请审批、移出成员、主动退出、管理员、内部优惠及对外关税/禁运。
- 广播全服可见，私信仅双方可见，联盟频道仅当前成员可见；货运记录仅参与者可见，包括 root。玩家可自选领土颜色。
- root 可以管理账号密码、封禁、发放资源、编辑地块/建筑及单体属性，并调整世界参数。重置世界保留账号，但清空游戏世界。

完整规则及公式见 [GAMEPLAY.md](GAMEPLAY.md)。

## 开发与可选桌面应用

- `npm run check` 检查 JavaScript 语法，`npm test` 测试游戏规则、HTTP / TCP 通信与持久化。
- 如需 Electron 桌面应用，先运行 `npm ci` 安装开发依赖。用 `npm run server:app` 启动图形服务端控制台，或用 `npm run desktop` 打开加载同一网页的桌面窗口。
- `npm run pack:client` 和 `npm run pack:server` 分别打包桌面窗口和图形服务端。构建细节见 [开发文档](DEVELOPMENT.md)。
- `npm run pack:update` 生成包含网页、共享规则和服务端代码的跨平台更新包。图形服务端停服、备份后可安装可信的 `.squarelands-update.gz`，重新启动后玩家刷新网页即可。

## 存档与兼容

世界和账号保存在服务端数据目录的 `game.sqlite` 中。命令行默认使用项目的 `data/`，图形服务端使用独立的世界目录，可在控制台打开。使用原存档时请确认路径正确，避免两个服务进程同时访问同一份数据库。

当前版本沿用存档 schema 2。首次加载 2.2 世界时，服务端自动生成 `backup-before-v230-*.sqlite`。旧建筑可继续运行，新增工业品库存从零开始。备份前请安全停服并复制整个世界目录，保留已有的 `backup-before-v130-*.sqlite`。若需降级，请配套恢复升级前的数据库。停服期间世界冻结，重启后不补发离线生产收益。

## 许可证

源码采用 [MIT](LICENSE) 许可证。
