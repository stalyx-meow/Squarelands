# Squarelands 兼容 TCP 接口 / TCP protocol v1

浏览器和 Electron 桌面窗口都使用 HTTP 或 HTTPS，默认网页地址为 `http://127.0.0.1:3210`。本文供需要兼容 TCP 协议的客户端开发者参考。网页玩家无需访问 TCP 接口。

## 启动 / Configuration

```sh
HOST=127.0.0.1 PORT=3210 TCP_HOST=127.0.0.1 TCP_PORT=3211 npm start
```

`TCP_HOST` 默认跟随 `HOST`，`TCP_PORT` 默认取网页端口加一。图形服务端可单独设置 TCP 端口。`PORT=0` 且不指定 `TCP_PORT` 时，两者分别使用临时端口。需要远程接入此接口时，单独配置监听地址、防火墙和四层 TCP 转发。网页的 HTTP 反向代理不转发此协议。

公网可使用 TLS：

```sh
TCP_HOST=0.0.0.0 TCP_TLS_CERT=/absolute/fullchain.pem TCP_TLS_KEY=/absolute/privkey.pem TCP_PORT=3211 npm start
```

TCP 客户端应校验证书和域名。普通 TCP 不加密，公网部署请使用 TLS。TCP TLS 配置与网页 HTTPS 反向代理配置互相独立。

## 分帧 / Framing

每条消息为 **4 字节无符号大端长度 + 对应字节数的 UTF-8 JSON**。长度不包括消息头。服务端请求上限 32768 字节，客户端响应上限 64 MiB。必须处理分包、粘包及部分写入，不能把一次 socket read 当作完整消息。

连接后服务端发送：

```json
{"event":"hello","data":{"service":"squarelands","transport":"tcp","protocol":1,"version":"2.3.0","tls":false}}
```

客户端消息示例（展示 JSON，不含二进制长度头）：

```json
{"id":1,"op":"login","data":{"username":"player","password":"your-password"}}
{"id":2,"op":"subscribe","data":{}}
{"id":3,"op":"action","data":{"action":"build","cityId":"city-id","type":"station","x":8,"y":5}}
{"id":4,"op":"state","world":"seed:revision","data":{}}
```

响应与请求 id 对应：

```json
{"id":1,"ok":true,"data":{"user":{"id":"user-id","username":"player","role":"player"}}}
{"id":3,"ok":false,"status":400,"error":"资源不足","shortage":{"cityId":"city-id","cost":{"money":400}}}
```

`id` 是正的安全整数，`data` 如有提供必须是对象。服务端将认证令牌绑定到当前 TCP 连接，不在响应中返回令牌。断线后需重新登录。

| op | 用途 |
| --- | --- |
| hello | 健康检查/心跳，无需登录 |
| login / register | 登录 / 注册，凭据校验和速率限制与 HTTP 接口一致 |
| subscribe | 登录后订阅，每 2 秒推送状态；响应先返回完整视图 |
| unsubscribe | 停止推送，不注销 |
| state | 立即读取当前用户视图，可带地图缓存标识 world |
| action | 执行现有游戏 action，参数/权限/事务与原服务端一致 |
| adminState | 读取 root 管理参数、用户和统计信息 |
| admin | root 管理操作 |
| logout | 注销当前会话并停止推送 |

推送格式为 `{"event":"state","data":{...}}`。地图在首次订阅或 seed/revision 改变时带 tiles，否则客户端保留上次 tiles；其他字段为完整用户视图。`sessionExpired` 事件表示会话已失效，客户端应回到登录界面。封禁、密码重置及账号变更会使 TCP 会话同步失效。

运输、私信、联盟频道和联盟邀请/申请沿用服务端用户视图过滤，root 不会因此看到无关货运。TCP 和网页入口共享 SQLite、世界模拟、身份校验与事务处理。服务端限制连接数、每 IP 连接、消息队列和慢接收端积压，异常长度或 JSON 会关闭连接。连续 90 秒无数据传输会断开，空闲客户端可定期发送 `hello`。

## Verification

`npm test` includes a TCP integration test covering fragmented requests, authentication, access control, actions, pushed state, world cache, logout and invalid frames. Run `node --test test/tcp.test.js` to check only this interface.
