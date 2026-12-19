# 开发、部署与发布

日常游玩和图形控制台操作见 [README](readme.md)，经济参数与公式见 [GAMEPLAY](GAMEPLAY.md)。本文件面向开发者与命令行服主。

## 本地运行网页版

安装 Node.js 24+ 后，在仓库根目录执行 `npm start`，浏览器打开 [http://127.0.0.1:3210](http://127.0.0.1:3210)。同一进程提供网页、HTTP API、世界模拟和 SQLite 存档，无需额外构建前端或安装桌面依赖。修改 `client/` 下的网页代码后刷新浏览器即可查看效果。

## 技术结构

| 模块 | 职责 |
| --- | --- |
| `client/` | 浏览器入口、地图与地块交互、游戏面板和手册 |
| `electron/main.cjs` | 可选桌面窗口、服务器地址校验、健康检查、最近连接 |
| `electron/server-main.cjs` | 本地图形服务端控制台、配置、存档位置、备份、退出管理 |
| `electron/server-controller.cjs` | 后台服务进程、IPC 初始密码、状态、日志、安全停止 |
| `electron/ui/` | 两种桌面应用的本地页面；不依赖外部网络资源 |
| `server/index.js` | HTTP、scrypt 登录、Cookie 会话、SQLite、root 管理、健康检查 |
| `server/tcp.js` | [兼容 TCP 接口](docs/TCP_PROTOCOL.md)，与 HTTP 共用游戏逻辑和存档 |
| `server/game.js` | 权威模拟、建设、生产、人口、合约、运输、寻路与领地 |
| `server/features.js` | 统一补货、阈值出售、城市收购与消息 |
| `server/settings.js` | 439 项数值的默认值、范围与关联校验 |
| `server/state.js` | 存档版本、迁移与库存校验 |
| `server/routing.js` | 最小堆寻路与玩家通行覆盖 |
| `shared/money.js` | 整数分计价与锁定结算金额 |
| `shared/i18n.js` | 游戏和桌面页面共用中英文目录 |
| `server/world.js` | 带种子的世界生成 |
| `shared/config.js` | 地形、建筑、价格与数值 |
| `build/electron-builder.cjs` | 两种角色的打包白名单、图标、产物格式与命名 |
| `scripts/` | 全文件语法检查、图标生成、跨平台构建、SHA-256 清单 |
| `test/` | 规则、HTTP、TCP 和子进程测试 |

地图由 Canvas 绘制，网页每 2 秒向服务端请求最新状态。数据库默认每 2 秒落盘。管理操作和世界保存使用同一个 SQLite 事务，保存失败时同时回滚 SQL 与内存。结算保存失败也恢复内存快照。

## 可选的 Electron 应用

如需图形服务端控制台，先安装开发依赖。启动前请确保网页和 TCP 端口空闲。

```sh
npm ci
npm run server:app
```

可以直接在浏览器打开控制台列出的网址。若希望使用独立的桌面窗口，在另一个终端运行以下命令。

```sh
npm run desktop
```

桌面窗口加载与浏览器相同的网页。`GAME_SERVER_URL` 可预填连接地址，已成功保存过的最近地址优先，不会自动连接。

## 命令行服务端配置

以下示例对局域网开放网页，兼容 TCP 接口仅监听本机。

```sh
HOST=0.0.0.0 PORT=3210 TCP_HOST=127.0.0.1 npm run server
```

PowerShell：

```powershell
$env:HOST="0.0.0.0"
$env:PORT="3210"
$env:TCP_HOST="127.0.0.1"
npm run server
```

| 环境变量 | 命令行服务端默认 | 含义 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址；外部连接可用 `0.0.0.0` |
| `PORT` | `3210` | HTTP 端口 |
| `TCP_HOST` | 同 `HOST` | 兼容 TCP 接口的监听地址 |
| `TCP_PORT` | 网页端口 + 1 | 兼容 TCP 接口的端口，网页无需访问 |
| `DATA_DIR` | 项目 `data/` | SQLite 所在目录，建议绝对路径 |
| `ROOT_PASSWORD` | 首次随机生成 | 仅首次创建 root 生效，随机密码打印在终端 |
| `TRUSTED_PROXIES` | 空 | 逗号分隔的可信代理 IP/CIDR；仅信任这些来源转发的客户端 IP |
| `COOKIE_SECURE` | 未开启 | 设置 `1` 后 Cookie 标为 Secure，供 HTTPS 反代使用 |

图形服务端自己管理 `HOST`、`PORT`、`TCP_PORT` 和 Cookie 配置，固定使用随机 root 初始密码，不会继承 shell 中的 `ROOT_PASSWORD`。控制台通过本机 IPC 显示初始密码，日志中不记录密码。

图形应用使用独立的用户数据目录。开发/测试可通过 `SQUARELANDS_USER_DATA` 指定用户数据位置，或通过 `DATA_DIR` 指定图形服务端的世界目录。发布包无需设置环境变量。

使用 systemd、容器或其他进程管理器部署时，应给服务独立的可写数据目录，并正常发送 SIGTERM 停止。不要同时对同一份世界数据库运行多个实例。

## HTTPS 反向代理示例

服务端监听 `127.0.0.1:3210`，HTTPS 由 Nginx 终止。已有 TLS 配置的 `server` 块内：

```nginx
location / {
    proxy_pass http://127.0.0.1:3210;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

仅代理在本机时可设置 `TRUSTED_PROXIES=127.0.0.1,::1`。有多级代理时列出实际受控的代理地址/CIDR，不要把任意公网地址设为可信。从右向左剥离可信代理链，遇到非可信地址停止。无此配置时不采信 X-Forwarded-For。

在浏览器打开 `https://game.example.com`。使用 HTTPS 时打开 GUI 的 Secure Cookie，或命令行设置 `COOKIE_SECURE=1`。必须保留 Host，才能通过同源写请求检查。当前不支持部署在 URL 子路径下，请为游戏分配独立域名或根路径。代理、防火墙、证书与公网路由需由服主配置。

不要在客户端输入框中附加路径、查询参数、账号密码，也不要为连接而关闭证书校验。客户端和浏览器在同一地址使用一致的 Cookie 登录体系。

## 构建便携发行包

```sh
npm run pack              # 当前平台，两种应用；macOS 默认 arm64 与 x64
npm run pack:client       # 当前平台，只有客户端
npm run pack:server       # 当前平台，只有服务端
npm run pack:all           # macOS 主机构建默认全部 8 个发行包
```

也可以明确指定角色、系统和架构：

```sh
node scripts/package.mjs client win x64
node scripts/package.mjs server linux x64
node scripts/package.mjs all mac arm64
```

参数为 `[client|server|all] [mac|win|linux|all] [x64|arm64]`。没有指定架构时，macOS 为 arm64/x64，Windows/Linux 为 x64。Windows 与 Linux arm64 可以显式构建，但不属于本次默认发行矩阵。

- macOS 必须在 macOS 构建。Windows ZIP 与 Linux tar.gz 不需要安装器工具链，可在本次 macOS 环境交叉生成。
- 本次产物是便携应用，不包含 NSIS、DMG 或 DEB 安装向导。
- 本地构建不签名、不公证，也不会自动上传。
- 客户端包仅带连接页及桌面逻辑，游戏 UI 由目标服务端提供。服务端包带控制台、后端、共享规则和游戏网页。
- 文件白名单排除开发依赖、测试、构建缓存、世界数据库、账号与本机配置。
- 每个包内附 `QUICKSTART.txt`（macOS 位于 `.app/Contents` 内）。
- `dist/client`、`dist/server` 分开输出。`npm run checksums` 可重新生成各目录的 SHA-256 清单。
- `build/icons` 图标由 `npm run icons` 以程序生成，无远程贴图依赖。

### 下载代理

构建脚本在 macOS 上只读读取已启用的系统 HTTPS 代理，传给 Electron 下载进程；不修改系统设置。显式配置优先：

```sh
SQUARELANDS_BUILD_PROXY=http://127.0.0.1:7892 npm run pack:all
```

也支持已设置的 `HTTP_PROXY`、`HTTPS_PROXY`。`NO_PROXY` 应包含 localhost 与本机回环地址。

如果使用 Electron 下载镜像，仍会用固定 Electron npm 包中附带的官方 SHA-256 校验值验证文件；构建没有关闭 TLS 或校验和检查。

## GitHub Actions

[检查、打包与发布](.github/workflows/release.yml)使用 Node.js 24。检查和打包任务仅有仓库读取权限，只有推送到 `main` 或新建 `v*` 标签时的发布任务可以写入 Releases。工作流使用 GitHub 自动提供的令牌。

| 触发方式 | 产物与发布位置 |
| --- | --- |
| PR、普通分支推送 | 语法、游戏规则、Chrome 网页测试和轻量打包检查。分支推送另保留轻量包。 |
| 推送到 `main` | 检查通过后并行构建四个平台，在 [continuous 预发布版](https://github.com/stalyx-meow/Squarelands/releases/tag/continuous) 更新附件。[下载表](readme.md#下载完整包)的链接固定。 |
| 推送新的 `v*` 标签 | 同样的检查和完整构建，在该标签下单独创建版本发行页。请先同步 `package.json` 和锁文件中的版本号。已有正式版不会被覆盖。 |
| 在 Actions 手动运行 | 可选 `all`、`server`、`client` 或仅 `update`。只生成工作流附件，不改动 Releases。 |

Windows x64、Linux x64、macOS arm64 和 macOS x64 分别生成 Server 和 Client。`scripts/check-portable.mjs` 检查可执行文件和应用内资源。主机系统与目标架构相同时，还使用包内运行时在临时目录启动世界、请求健康检查和首页，再安全停服。Intel Mac 包在 Apple 芯片主机交叉构建，仍需实机验证。

`scripts/publish-release.sh` 检查八份压缩包，合并轻量包并为九份文件生成 `SHA256SUMS.txt`。同一分支的发布任务串行执行，发布前核对 `main` 最新提交，避免较早的构建覆盖新版。`continuous` 是保留给自动构建的可移动标签。下载正式版时请使用相应的版本标签。Actions 临时附件保留 7 天，Releases 上的下载不受此限制。升级前停服并备份整个世界目录，已有轻量更新会优先于包内代码加载。

## 验证

```sh
npm run check
npm test
# 安装开发依赖并确保本机已有 Google Chrome 后运行
npm run test:web
```

测试创建临时存档与随机本地监听端口，结束后清理。范围包括：确定性地图、地形与矿藏约束、领地先占、建设/升级、人口与住房、生产投入、库存、现货托管与交付、合约退款赔付、关税/禁运、暂停计时、登录与角色权限、存档恢复、失败回滚、地址规范化，以及 GUI 后台进程启停与端口冲突。

网页发布前，在临时世界中用浏览器检查注册、登录、建城、切换城池、地块建造和贸易，同时验证桌面和手机窗口尺寸。发布桌面应用前还要验证打包结果。

1. Client 包进入连接页，填写地址并打开远程登录页。
2. 关闭游戏返回连接页，并保存最近地址。
3. Server 包从 asar 内启动 HTTP 与 SQLite，返回 `/api/health`。
4. 控制台安全停止、重新启动，并恢复已有世界。

其他系统的交互行为仍需在目标系统上验证；交叉打包成功不等于已经完成目标平台实机验证。

## v1.2 开发说明

- `/api/state?world=种子:修订号` 在地图未变化时省略 tiles，客户端复用已有地图，扩图时重新获取。坐标通过 minX/minY 支持负数。
- root 参数通过 `/api/admin` 的 `settings` 操作原子保存，只接受登记的数值字段，禁止新增键及原型链键。
- 存档 schemaVersion=2；旧合约保留旧每期金额、托管和赔付，不按新规则重算。迁移前自动备份原始 JSON。
- 中英文目录为 `shared/i18n.js`，用户生成内容原文保留；中英文内置手册分别在 `client/guide.js`、`client/guide-en.js`，读取实时参数。
- 回归测试覆盖审查报告 B01–B10。Windows 路径使用 path.win32 做逻辑验证，不等于在 Windows 实机运行。
- 性能仍受单进程与 SQLite 同步存档限制，大地图和大量玩家需按实际负载测试。

## 轻量代码包

`npm run pack:update` 生成 `dist/update/*.squarelands-update.gz` 与 SHA256SUMS。包包含 server/client/shared，使用 gzip 压缩的 JSON 清单、逐文件 SHA-256，最多 32 MiB 解压数据；不包含存档、依赖和 Electron。服务端安装到 userData/code-updates，原子切换 active.json；停止服务端后安装/回退。修改原生控制台或运行时仍须构建完整服务端。轻量包和完整包会随主分支和版本标签一起发布。

## 1.3 扩展

`server/politics.js` 管理联盟权限，`shared/politics.js` 提供政策与成交优惠；`server/infrastructure.js` 计算铁路/航空候选路线，`server/territory.js` 校验地块转让与放弃，`server/admin-tools.js` 校验地块和单体设施编辑。账号编辑与世界保存共用 SQLite 事务。`featureVersion: 3` 标记扩展存档，首次加载更早版本自动执行参数化 VACUUM INTO，保留完整 SQLite 迁移前备份。回退旧代码需恢复升级前数据库。
