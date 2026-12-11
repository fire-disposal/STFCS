# STFCS

《远行星号》风格的俯视舰船对战推演，房主兼主持人，几个人连一台权威服务器；原型阶段，能打完一局，外围还糙。

**状态**：多人联机原型；**入口**：[在线推演](https://stfcs.205716.xyz/)；**仓库**：[fire-disposal/STFCS](https://github.com/fire-disposal/STFCS)

## 本质

基于《远行星号》世界观的同人桌游推演工具。

## 选型

基于 pnpm workspace 的多包单仓，前端 React + PixiJS，后端 Node + Socket.IO，共享 zod schema，部署单容器。

- 运行时
  - Node 24
- 前端
  - React 19
    - React Router
    - Zustand
    - TanStack Query
    - Radix Themes
    - i18next
  - PixiJS 8
    - @pixi/react
    - pixi-filters
- 后端
  - Socket.IO 4
  - Node http
- 共享
  - @vt/data
    - zod 4
    - mutative
- 资产
  - sharp
- 桌面
  - Electron
    - electron-builder
- 工程
  - pnpm
  - turbo
  - tsup
  - vitest
  - Biome
- 部署
  - Docker Compose
  - GHCR
  - Caddy

## 功能

- 命中：基础 0.8，按距离比例最多减 0.4，PD 标签加 0.2，夹在 0.1–0.95；超射程或低于最小射程直接不中
- 伤害：射程修正 `1 - 0.5×比例`（下限 0.1）；被护盾拦下则转成硬辐能
- 装甲：六象限、每格 60°，按受击相对角取象限，穿透按 `D = X·Z/(Z+C)` 并受最小/最大减伤夹住
- 辐能：软硬分离（开火加软、护盾吃击加硬、EMP 加硬），到顶过载、护盾强制关、武器 `DISABLED` 一回合
- 机动：A 平移（选定前后或左右后锁方向）→ B 旋转 → C 平移，距离与角度必须是整数，A/C 共用预算，移动与旋转都做 OBB 碰撞
- 回合：`TurnFlowController` 按派系轮转，推进由房主用 `force_end_turn` 触发（就绪人数只是 UI 信号）；最后派系后进 `SETTLEMENT`，再 `turnCount+1` 回到首位
- 房间：内存 Map 管房（上限 100，空房 30 秒清、闲置 300 秒删），每房最多 8 人，房主断线自动转移；房间删除时若已有布局，快照写进房主存档
- 主持面：DM 侧栏改阶段/回合/派系、强制推进、直接编辑任意 token；overlay 支持画笔、便签、ping、视口同步
- 界面：画布上叠本机战斗 HUD 与单列全高右侧栏。Auth / Lobby / Game 三页；舰船武器工坊与派系工坊是大厅内的整页工作区，各列独立滚动；中文文案硬编码（`locales/` 的 en-US 资源未接入）；玩家档案落在 `storage/players/*.json`
- 战斗 HUD：没有底部战斗栏。每个面板按舰船固定绑定，可同时打开多艘船、每船多块面板；面板落在画布上舰船附近，可拖动，SVG 连线从舰船指向面板边缘。整层只在本机，不广播，其他玩家看不到。右侧栏单列全高，切换 Tab 与折叠为图标轨都在本地保存
- 交互：邀请链接 `/join/<roomId>` 登录后自动进房；顶栏玩家名单支持房主移人；`?` 打开快捷键表；断线顶部横幅提示并可重载
- 账号：密码可选。未设密码的账号只凭代号登录；登录时首次填写密码即设置为该账号的密码；已设密码必须验证，连续 5 次错误锁定 60 秒。登录后可在「玩家档案」或游戏「设置」里修改或移除密码，密码用 scrypt 加盐存储
- 歼灭战：至少两个派系有舰船在场。只剩一个派系有存活舰时，房主可确认该方获胜；全部被击毁则可确认平局。残骸参与判定，删船不算击毁。

## 启动流程

```bash
pnpm install
pnpm dev            # 先构建 @vt/data，再起 server(:3001) + client(:5173)
pnpm build
pnpm typecheck && pnpm lint && pnpm test
```

client 的 vite 只把 `/api` 代理到 3001，WebSocket 直连 server 地址；`pnpm --filter @vt/server dev` 可只起服务端。

### 跑一局双人推演

1. 房主建房，从顶栏「玩家」复制邀请链接。两人用不同代号入房，确认所属派系不同。
2. 双方从机库部署带武器的舰船。选中己舰，查看移动预算和武器的有效目标；进入射界后分配射击。
3. 当前派系完成行动后点「就绪」。房主在「DM控制」推进先攻；最后一个派系结束后结算，再开始下一回合。
4. 保留被击毁的舰船。达到歼灭条件后，房主在「DM控制」确认战果，所有人都能在顶栏看到结果。想保留对局就用「存档」；想重打就载入结案前的存档。

## 部署

gouyun 在域名根路径提供前端、`/api/assets/` 和 `/socket.io/`。Caddy 终止 TLS，将请求原样转给 `127.0.0.1:3001`，同一入口支持 HTTP 长轮询和 WebSocket 升级。`/health` 是服务端健康端点。

Caddy 主配置通过 `import /etc/caddy/stfcs.caddy` 引用[站点配置](deploy/stfcs.caddy)。

生产机使用 Docker Compose。管理员安装以下文件，`storage` 由容器用户 UID 1000 写入：

```bash
install -d /srv/stfcs
install -d -o 1000 -g 1000 -m 0750 /srv/stfcs/storage
install -m 0644 docker-compose.yml /srv/stfcs/docker-compose.yml
install -m 0755 deploy/activate-image /usr/local/sbin/stfcs-activate
```

push 到 `main` 构建并发布镜像。上线时在 Actions 手动运行 `CI/CD Pipeline`，选择 `main` 并勾选 `deploy`，或执行 `gh workflow run ci-cd.yml --ref main -f deploy=true`。发布会重启容器，中断当前对局。

仓库 secrets：`SERVER_HOST`、`SERVER_USER`、`SSH_PRIVATE_KEY`、`SSH_KNOWN_HOSTS`。部署公钥在生产机 `authorized_keys` 中必须带 `restrict,command="/usr/local/sbin/stfcs-activate"`。入口只接受 STFCS 公共镜像的 SHA-256 摘要，不开放 shell 或文件上传。Compose 配置变更由管理员同步。工作流在 runner 验证镜像，上线后从公网检查静态资源、长轮询和 WebSocket 连接。

## 边界与已知问题

- 房间和战局在内存里，重启服务不会恢复进行中的对局。手动存档和正常清房时的快照落盘。
- 密码是可选的账号门禁，不是完整身份体系：未设密码的账号仍只凭代号识别，也没有设备凭证或自助找回。忘记密码只能由管理员删除该玩家文件里的 `auth` 字段。
- 没有 AI 对手或逐步回放。结案只判定歼灭，不计算占点和护送目标。
- 引擎入口大量参数仍是 `any`，类型边界靠 `@vt/data` 的 schema 约定，写错字段只会在运行时炸。
- `sharp` 是原生依赖（资产缓存用），换平台或换 Node 大版本时它最先出问题。
- 没有对局数据的迁移机制：改状态结构就等于旧存档作废。

## 文档索引

- [docs/design/flux-balance.md](docs/design/flux-balance.md) — 通量平衡
- [docs/mount-coordinate-system.md](docs/mount-coordinate-system.md) — 挂载坐标
- [todo.md](todo.md) — 待办
- [AGENTS.md](AGENTS.md) — 开发约定
