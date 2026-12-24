# 开发、部署与发布

日常游玩和快速开服见 [README](readme.md)，经济参数与公式见 [GAMEPLAY](GAMEPLAY.md)。本文件面向开发者与命令行服主。

## 本地运行网页版

安装 Node.js 24+ 后，在仓库根目录执行 `node server/index.js` 或 `npm start`，然后手动打开 [http://127.0.0.1:3210](http://127.0.0.1:3210)。同一进程提供网页、HTTP API、世界模拟和 SQLite 存档，无需额外构建前端或运行 `npm ci`。修改 `client/` 下的网页代码后刷新浏览器即可查看效果。

## 技术结构

| 模块 | 职责 |
| --- | --- |
| `client/` | 浏览器入口、地图与地块交互、游戏面板和手册 |
| `server/index.js` | HTTP、scrypt 登录、Cookie 会话、SQLite、root 管理、健康检查 |
| `server/tcp.js` | [兼容 TCP 接口](docs/TCP_PROTOCOL.md)，与 HTTP 共用游戏逻辑和存档 |
| `server/game.js` | 权威模拟、建设、生产、人口、合约、运输、寻路与领地 |
| `server/world.js`、`server/landscape.js`、`server/world-classic.js` | 地图生成版本、32×32 山河区块与旧世界经典生成 |
| `shared/geography.js` | 地貌目录及生产吞吐倍率 |
| `server/features.js` | 统一补货、阈值出售、城市收购与消息 |
| `shared/planning.js`、`server/planning.js`、`server/plan-supply.js` | 施工草稿预览、整批复核、缺料报价、跨城调拨和商城采购 |
| `server/bots.js`、`server/bot-*.js` | 独立势力与托管调度、逐城预算、订单、扩张、工业和铁路决策 |
| `server/settings.js` | 世界参数的默认值、范围与关联校验 |
| `server/rail.js`、`rail-route.js`、`bot-rail.js` | 轨道等级、班次、通行许可、运输报价、独立人机线路规划 |
| `server/military*.js`、`shared/military.js` | 合作世界、任务结算、军需运单、征兵和补充公式 |
| `server/league*.js`、`server/relations.js` | 金库、投票、奇观、联合研究、协议、竞标与伙伴记录 |
| `server/war*.js`、`shared/war.js` | 双方签署、单独授权、战斗、撤军、冷却与据点收益 |
| `server/living.js`、`server/seasons.js`、`server/finance.js` | 人口普查、季节事件、荣誉、世界历史、贷款与投资 |
| `client/world.js`、`client/bank.js` | 世界纪事、地标回看、银行与投资界面 |
| `server/state.js` | 存档版本、迁移与库存校验 |
| `server/save-slots.js` | 世界存档、自动备份、文件校验和账号归属核对 |
| `server/routing.js` | 最小堆寻路与玩家通行覆盖 |
| `shared/money.js` | 整数分计价与锁定结算金额 |
| `shared/i18n.js` | 游戏中英文目录 |
| `shared/config.js` | 地形、建筑、价格与数值 |
| `scripts/` | 语法检查、浏览器测试、网页版打包与验证 |
| `test/` | 规则、HTTP、TCP 和子进程测试 |

地图由 Canvas 绘制，网页每 2 秒向服务端请求最新状态。数据库默认每 2 秒落盘。管理操作和世界保存使用同一个 SQLite 事务，保存失败时同时回滚 SQL 与内存。结算保存失败也恢复内存快照。

## 3.1 地图生成与兼容

- 新世界写入 `world.generatorVersion: 2`。种子必须是 `0–4294967295` 的安全整数，默认值由 `randomBytes(4).readUInt32LE()` 生成。`GET /api/saves/preview?seed=…` 仅供 `root` 使用，按当前世界规则生成初始地图预览。`POST /api/saves` 的 `op: new` 用同一种子走正式创建路径，切换前仍创建保护存档。
- `server/landscape.js` 以绝对坐标生成 32×32 格区块。区块模板和开局坐标偏移量使用有界内存缓存，不进入模拟状态或 SQLite 快照。返回地块前会复制模板，因此管理员编辑、勘探发现和不同世界互不污染。
- v2 使用多尺度单纯形噪声、坐标扭曲和山脊塑造地势。每块向外采样 20 格，按四邻域的下降方向累计上游汇水量，达到 17 格形成河道。闭合洼地以入湖水位限制淹没范围。矿脉方向、长度和矿种根据地形及独立随机序列确定。
- 开局在相同种子的地形上以 96 格为步长平移，最多筛选 128 次。最小 16×16 区域需有至少 115 格可建城土地、4 格淡水、铁和煤。至少两处互不重叠的初始领地须各有 5 格可建设用地，其中至少一格紧邻淡水。所有初始尺寸都从同一坐标开始。更改筛选或采样规则时需保留 v2 算法并引入新的生成版本。
- 区块缓存仅用于地图生成。`world.tiles` 仍保存完整已探索矩形，`/api/state` 在修订号变化时返回完整地块数组。客户端以 `种子:修订号` 复用未变化的地图快照。
- `generatorOf()` 将缺少 `generatorVersion` 的存档解释为经典 v1。`migrateState()` 固化该值，`expandWorld()` 继续调用同一版本，所以旧世界现有地图和未来扩图都保持经典算法。不要批量为旧地块补写海拔、气候、肥力或地貌。
- v2 地块记录海拔、气温、降水，陆地另有地貌、参考肥力和可选矿藏。肥力与气候目前不进入生产。`biomeMultiplier()` 只对指定设施生效。`terrainFactor()` 合并地形、群系和临水倍率，同时缩放投入、用电与产出。服务端结算、共享规划、客户端预览和 AI 选址共用该函数。

## 世界存档与施工报价

- SQLite 的 `saves` 表保留当前世界。`world_slots` 分别保存预览信息和 gzip 压缩的世界数据，`backup_schedule` 保存定时设置。切换时在同一事务内创建保护存档、更新当前世界和下一次备份时间。定时清理仅处理 `auto` 类型。备份和世界在同一数据库内，仍需单独做异地备份。
- 仅 `root` 可调用 `GET /api/saves` 和 `POST /api/saves`。后者的 `op` 支持 `save`、`settings`、`load`、`new`、`delete`。`GET /api/saves/export?id=…` 返回方域 JSON，`POST /api/saves/import` 接受最大 64 MiB 的 JSON 文件正文。反向代理如设置了更小的请求体限制，需为导入路径单独调整。导入成功只创建记录。
- 网页读取 `/api/state` 的 `worldEpoch` 并在写请求中携带 `X-Squarelands-World`。载入或新建世界后，服务端拒绝旧页面的写入并返回 409。前端重新读取状态，清空原世界的草稿和地图缓存。
- `POST /api/plan-supply` 按 `cityId`、`items`、`expectedCost` 返回当前缺口及两种补料报价。提交 `plan` 时发送 `shortageMode` 和选中报价 `expectedSupply`。商城补购与施工共用事务。跨城调拨记录所需运单 ID，到齐后只复核一次。

## 命令行服务端配置

以下示例对局域网开放网页，兼容 TCP 接口仅监听本机。

```sh
HOST=0.0.0.0 PORT=3210 TCP_HOST=127.0.0.1 npm start
```

PowerShell：

```powershell
$env:HOST="0.0.0.0"
$env:PORT="3210"
$env:TCP_HOST="127.0.0.1"
npm start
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

从 3.0 首次升级至 3.1 时，服务端在迁移前使用 SQLite 的 `VACUUM INTO` 生成 `backup-before-v310-时间.sqlite`，随后写入地图生成版本。再次启动不会重复备份。

从 2.4 首次升级至 3.0 时，以 SQLite 的 `VACUUM INTO` 创建 `backup-before-v300-时间.sqlite`，保留 schema 2 并设置 `livingVersion: 1`。仅初始化缺少的模块。季节与赛季基于已结算的模拟时间，战争准备、交战窗口和冷却使用现实时间。回退时先停服，恢复升级前的完整数据库。

从 2.3 升级至 2.4 时，首次启动会在存档目录自动生成 `backup-before-v240-时间.sqlite`，保留 schema 2，新增 `continentVersion: 1`。仅第一次迁移生成备份。回退版本需停服并恢复配套的旧数据库。

升级时先停服并备份整个存档目录。旧图形服务端可在停服后从控制台打开存档目录，将其内容复制到新版 `data/`，或用 `DATA_DIR` 指向包含 `game.sqlite` 的目录。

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

在浏览器打开 `https://game.example.com`。使用 HTTPS 时设置 `COOKIE_SECURE=1`。必须保留 Host，才能通过同源写请求检查。当前不支持部署在 URL 子路径下，请为游戏分配独立域名或根路径。代理、防火墙、证书与公网路由需由服主配置。

## 构建网页版发行包

在源码根目录安装 Playwright 等测试和打包依赖，然后构建并验证发行包。

```sh
npm ci
npm run pack
npm run check:pack
```

`dist/web/` 下生成 `Squarelands-Web.zip` 和 `SHA256SUMS.txt`。ZIP 内含 `client/`、`server/`、`shared/`、精简的 `package.json`、`LICENSE`、`QUICKSTART.txt` 和三个启动脚本。服主安装 Node.js 24+ 即可运行。Windows 用 `start.bat`，macOS 用 `start.command`，Linux 用 `sh start.sh`，脚本会自动打开默认浏览器。

`npm run check:pack` 将 ZIP 解压到临时目录，启动服务、请求 `/api/health`，再检查停服和重启。各系统的脚本启动与浏览器唤起仍需在对应系统上验证。

图标的像素稿保存在 `scripts/icons.mjs`。修改后运行 `npm run icons` 重新导出标签页图标、主屏幕图标和登录页徽章。16 和 32 像素版本有各自的像素稿。

## GitHub Actions

[检查、打包与发布](.github/workflows/release.yml)在 Ubuntu 上使用 Node.js 24，每次构建只打包一次。发布附件为跨平台 ZIP 和 SHA-256 校验清单。

| 触发方式 | 产物与发布位置 |
| --- | --- |
| PR | 运行检查，不发布。 |
| 普通分支推送、手动运行 | 工作流附件保留 7 天，不改动 Releases。 |
| 推送到 `main` | 检查通过后更新 [continuous 预发布版](https://github.com/stalyx-meow/Squarelands/releases/tag/continuous)，[下载链接](readme.md#下载完整包)不变。 |
| 推送新的 `v*` 标签 | 检查通过后发布对应版本。打标签前请同步 `package.json` 和锁文件中的版本号。 |

历史发行版保留。新构建不再打包或上传 Electron 桌面应用和专用更新包。

## 验证

```sh
npm ci
npm run check
npm test
# 检查种子 0 至 499 的开局、水系、矿脉分布和地图复现结果
node scripts/survey-worlds.mjs
# 运行网页测试需要 Google Chrome
npm run test:web
```

`npm run review` 启动一个独立的 3.0 演示世界。`npm run test:web` 会再运行 `scripts/review30.mjs --check`，在临时库验证 2.5 与 3.0 的中英文桌面和手机界面。可设置 `SQUARELANDS_WEB_ROOT` 指向解压后的网页包，设置 `REVIEW_SHOTS` 指向已存在的截图目录。`test/migration30.test.js` 可通过 `SQUARELANDS_LEGACY_24_ROOT` 指定真实 2.4.0 源码目录。未指定时，在独立数据库中构造旧格式。

`test/migration24.test.js` 默认从临时库模拟 2.3 数据，也可用 `SQUARELANDS_LEGACY_ROOT` 指向含 server、client、shared 和 package.json 的 2.3 源码目录，实际启动旧版创建测试世界。测试只使用新建的临时存档。网页联测包含双账号跨境换乘、撤销通行、合作护送与恢复和平。

测试覆盖地图生成、领地、建设、生产、人口、贸易、运输、登录与权限、HTTP / TCP 通信、存档恢复和失败回滚。3.1 还应验证 uint32 边界种子、预览与正式新世界一致、跨区块水系、旧档经典扩图、地貌投入与产出倍率、地图快照复用以及 AI 匹配选址。发布前还应在临时世界中检查注册、登录、新建世界预览、建城、切换城池、地块建造和贸易，分别验证电脑和手机尺寸下的网页。

## v1.2 开发说明

- `/api/state?world=种子:修订号` 在地图未变化时省略 tiles，客户端复用已有地图，扩图时重新获取。坐标通过 minX/minY 支持负数。
- root 参数通过 `/api/admin` 的 `settings` 操作原子保存，只接受登记的数值字段，禁止新增键及原型链键。
- 存档 schemaVersion=2；旧合约保留旧每期金额、托管和赔付，不按新规则重算。迁移前自动备份原始 JSON。
- 中英文目录为 `shared/i18n.js`，用户生成内容原文保留；中英文内置手册分别在 `client/guide.js`、`client/guide-en.js`，读取实时参数。
- 回归测试覆盖审查报告 B01–B10。Windows 路径使用 path.win32 做逻辑验证，不等于在 Windows 实机运行。
- 性能仍受单进程与 SQLite 同步存档限制，大地图和大量玩家需按实际负载测试。

## 1.3 扩展

`server/politics.js` 管理联盟权限，`shared/politics.js` 提供政策与成交优惠；`server/infrastructure.js` 计算铁路/航空候选路线，`server/territory.js` 校验地块转让与放弃，`server/admin-tools.js` 校验地块和单体设施编辑。账号编辑与世界保存共用 SQLite 事务。`featureVersion: 3` 标记扩展存档，首次加载更早版本自动执行参数化 VACUUM INTO，保留完整 SQLite 迁移前备份。回退旧代码需恢复升级前数据库。
