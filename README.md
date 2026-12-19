# 𝙈𝙖𝙠𝙠𝙖𝙋𝙖𝙠𝙠𝙖 Emby 反代面板

<p align="center">
  <img src="https://img.shields.io/badge/version-v5.0.0-32ade6" alt="version">
  <img src="https://img.shields.io/badge/platform-Cloudflare%20Workers-32ade6" alt="platform">
  <img src="https://img.shields.io/badge/storage-D1%20%28SQLite%29-32ade6" alt="storage">
  <img src="https://img.shields.io/badge/panel-%E5%8F%AF%E8%A7%86%E5%8C%96%E9%9D%A2%E6%9D%BF-32ade6" alt="panel">
  <img src="https://img.shields.io/badge/license-AGPL--3.0-32ade6" alt="license">
</p>

部署在 Cloudflare Workers 上的 Emby 反代节点管理面板：单文件 `worker.js`，登录页 + 管理面板全在里面，复制粘贴即可部署，无需构建。支持 Global Key 自动部署向导、全量变量与最小变量部署、多节点管理、多线路容灾、测速与 DNS、流量统计、保号提醒、订阅者只读模式、节点申请审核和三级权限。

- **频道**：[𝙈𝙖𝙠𝙠𝙖𝙋𝙖𝙠𝙠𝙖’𝙨 𝘾𝙝𝙖𝙣𝙣𝙚𝙡](https://t.me/MakkaPakkaOvO)　**群组**：[𝙈𝙖𝙠𝙠𝙖𝙋𝙖𝙠𝙠𝙖’𝙨 𝙂𝙧𝙤𝙪𝙥](https://t.me/MakkaPakkaGroupO_O)
- 不懂的进群问，群内回复关键词「教程」看图文教程。
- 不允许反代的服务器就不要反代了，影响他人体验。

---

## 部署（5.0.0 推荐）

> **5.0.0 起主推 Global API Key 自动部署向导**：不用手动建 D1、不用手动申请 `CF_API_TOKEN`、不用逐项配置 Worker 变量。填入 Cloudflare 邮箱、Global API Key 和面板密码，向导会自动完成资源创建、绑定、重新部署、路由与 DNS。

**准备**

- Cloudflare 账号；
- 一个已接入 Cloudflare 的域名（可用 [DNSHE](https://my.dnshe.com/register.php) 免费域名）；
- 公开仓库根目录的发布文件 [worker.js](worker.js)（混淆版）。完整可读明源在同仓库 [`明文/worker.js`](明文/worker.js)，并同步保存在备份库 [`EMBY-PROXY-BACKUP`](https://github.com/MakkaPakka518/EMBY-PROXY-BACKUP) 的 `CF/正常/worker.js`（混淆只允许覆盖 `//网页区域` 以下，上方补丁与更新地址必须保持明文，否则在线更新会失效）。

### 1. 创建 Worker 并粘贴最新代码

1. 控制台 → **Workers & Pages** → **Create** → **Create Worker** → 起名 → **Deploy**。不需要提前创建 D1 或配置变量。
2. 进入 Worker → **Edit code** → 清空默认代码 → 粘贴根目录 [worker.js](worker.js) → **Deploy**。

### 2. 打开自动部署向导

访问 `https://<你的 Worker 域名>`，缺少关键配置时会自动进入 `/__setup`；也可以手动打开：

```text
https://<你的 Worker 域名>/__setup
```

### 3. 填写部署信息并自动完成

1. 填写 Cloudflare 账号邮箱和 **Global API Key**，点击读取域名列表并选择域名 Zone；Global API Key 仅用于部署期，不会保存到 Worker 变量、D1 或响应中。
2. 填写想要的访问前缀（例如 `mlf`，最终域名为 `mlf.你的域名`）、面板访问密码并确认；Worker 名称会自动识别。
3. 点击 **开始自动创建并绑定**，向导会依次完成：
   - 创建或复用 D1 数据库，并绑定为 `DB`；
   - 生成并校验限定权限的 `CF_API_TOKEN`；
   - 合并写入 Worker 绑定与变量（包括 `ADMIN_TOKEN` 等）并重新部署 Worker；
   - 绑定 `前缀.域名/*` 的 Worker 路由；
   - 创建 `前缀.域名 -> saas.sin.fan` 的代理 CNAME（开启小黄云）。
4. 任务在 Cloudflare 后台执行，刷新页面、锁屏或短暂断网后重新打开 `/__setup` 会自动恢复进度。完成后访问 `https://前缀.域名` 或用 `workers.dev` 地址，输入刚才设置的面板密码登录。

> 如果中途失败，重新打开 `/__setup` 再执行一次即可：已创建的 D1、`CF_API_TOKEN`、路由会被复用；重新填写密码会覆盖面板密码，留空则保留原密码。

<details>
<summary><strong>旧版手动部署、部署要求与环境变量（4.1.17 及更早，兼容保留，点击展开）</strong></summary>

### 1. 创建 Worker 与 D1

1. 控制台 → **Workers & Pages** → **Create** → **Create Worker** → 起名 → **Deploy**。
2. 左侧 **D1** → **Create database** → 建好后进数据库 → **Bindings** → **Add binding**，变量名必须填 **`DB`**；表会在首次访问时自动创建。

### 2. 配置变量（Settings → Variables / 登录面板）

支持两种变量部署方式，任选其一；也可以混用。CF 参数以 Worker 环境变量优先于面板 D1 配置。

#### 方式一：最小变量部署（推荐，4.1.17+）

Worker 变量最少只需配置下面两项，并绑定 D1 数据库 `DB`：

| 变量 | 必填 | 说明 |
|---|---|---|
| `ADMIN_TOKEN` | ✅ | 管理员密码（最高权限，永远有效，固定只读） |
| `CF_API_TOKEN` | ✅ | 流量统计 / DNS / 区域调度 / 手动覆盖更新，权限见下 |

其余 CF 参数不需要写在 Worker 变量里：登录面板后到 **账户设置 → 功能检测与 Worker 变量** 填写 `CF_ZONE_ID`、`CF_DOMAIN`、`CF_ACCOUNT_ID`、`CF_WORKER_NAME`，点击「保存面板配置」即可保存到 D1。该区域还会检测当前环境支持哪些功能、缺少哪个变量或权限，并支持「自动发现 CF 信息」。保号通知（Bark / Telegram / Server酱 / 钉钉）也直接在 **账户设置 → 保号通知** 或 **TG 群机器人日报** 中配置，无需额外环境变量。

#### 方式二：全量变量部署（兼容旧部署）

把所需参数全部写进 Cloudflare Worker 环境变量：

| 变量 | 必填 | 说明 |
|---|---|---|
| `ADMIN_TOKEN` | ✅ | 管理员密码（最高权限，永远有效） |
| `CF_API_TOKEN` | 选填 | 流量统计 / DNS / 区域调度 / 手动覆盖更新，权限见下 |
| `CF_ZONE_ID` | 选填 | 你的域名 Zone ID |
| `CF_DOMAIN` | 选填 | 反代域名 |
| `CF_ACCOUNT_ID` / `CF_WORKER_NAME` | 选填 | 手动覆盖/在线更新 Worker 代码时用 |
| `TG_BOT_TOKEN` / `TG_CHAT_ID` | 选填 | 保号提醒与 TG 统计推送（旧部署兜底；也可在面板配置） |
| `SERVERCHAN_KEY` / `DINGTALK_WEBHOOK` | 选填 | Server酱 / 钉钉通知（旧部署兜底；也可在面板配置） |

> **混用与优先级**：已经在 Worker 环境变量里设置的 CF 参数，会在面板「功能检测与 Worker 变量」中显示来源并锁定为灰色只读，面板配置不会覆盖环境变量；未设置的项目可用面板保存到 D1。旧的全量变量部署不需要改配置即可继续使用。

**`CF_API_TOKEN` 权限**：账户 `Workers Scripts: Edit`；区域 `Zone Settings: Read`、`Cache Purge: Purge`、`DNS: Edit`、`Analytics: Read`。账户资源与区域资源都选 Include 对应账号 / 反代域名。

> 不配 `CF_API_TOKEN` 时，流量统计、DNS、区域调度用不了，节点反代、登录、订阅者模式照常。

### 3. 粘贴代码、绑定域名、登录

1. Worker → **Edit code** → 清空默认代码 → 粘贴本仓库 [worker.js](worker.js) → **Deploy**。
2. **Settings → Domains & Routes** 添加反代域名路由（域名需已接入 CF）；再到域名 DNS 添加 CNAME，关小黄云，目标 `saas.sin.fan`。
3. 访问 `workers.dev` 子域或自定义域名，用 `ADMIN_TOKEN` 登录；点头像 → **账户设置** 可改网页密码、添加订阅者。

</details>

---

## 功能

- **节点管理**：增删改、拖拽排序、批量应用模式、主线路 + 多条备用线路、按备注/后缀搜索、一键导入（SenPlayer / Rex / Hills）。
- **反代模式**：`保守(抹除IP)` / `严格` / `兼容` / `强力` / `EMOS(专用头)`；EMOS 模式自动带 `EMOS-PROXY-ID` 与称号、透传真实 IP 与 Range/206。
- **测速与 DNS**：全局测速、单节点延迟、动态 DNS（自定义 API IP）、内置 30 个预设优选源（按家族分组，选中显示 API 地址可复制）。
- **安全**：IP 白/黑名单、CIDR 与国家码封锁，被拦可 302 跳转；管理员逃生入口 `/entry`（只认 `ADMIN_TOKEN`，登录即进最高白名单，无 cookie 逃生）；账户设置可关闭「裸域名直连代理」；反代 Token 门禁（`/密钥/节点前缀` 才可访问，不带前缀 302 到 `/catch`，来访记录存 D1）。
- **权限**：管理员（`ADMIN_TOKEN` 或网页密码）、子管理员（审核节点申请，不能增删改节点）、订阅者（只读、源站地址完全隐藏）。
- **节点申请与审核**：订阅者提交节点申请按域名去重；管理员在顶部「节点申请」审核，同意后自动跳添加节点页并预填线路。
- **统计**：24h / 7 天 / 30 天流量（CF GraphQL）、访客日志、数据大屏与近 7×24 小时播放热力图；真实观看按播放会话心跳链判定（`Sessions/Playing` + 非暂停 `Progress`），不再把详情页预加载的 `PlaybackInfo` 算进去。
- **保号**：节点卡片显示观看下限进度与临期/超限状态，顶部汇总提醒；到期前 3 天起每档提醒一次，播放即停；支持 Bark 铃声选择（32 种）、TG Bot 打卡入口；另有配套安卓 App（CF 普通版专用，见 `release/EmbyProxyApp_cf-normal_v1.0.3.apk`）。
- **其他**：手动覆盖/更新 Worker 代码、一键导出/导入配置、调度与区域设置、深色/浅色模式、版本自动检测。

**三级权限一览**

| 角色 | 登录方式 | 权限 |
|---|---|---|
| 管理员 | `ADMIN_TOKEN` | 最高权限，永不失效 |
| 管理员 | 网页密码 | 与 `ADMIN_TOKEN` 同级，可管理订阅者与子管理员 |
| 子管理员 | 子管理员密码 | 查看节点、审核节点申请 |
| 订阅者 | 订阅者密码 | 只读，只能看节点和直达链接，源站链接前后端双重隐藏 |

> 忘记网页密码时用 `ADMIN_TOKEN` 登录重设。系统保留后缀 `entry` / `api` / `catch` / `speedtest` / `__client_rtt__` / `favicon.ico` 不能用作反代密钥。

**D1 表**：`routes`（节点）、`request_stats`（每日播放请求）、`visitor_logs`（访客日志，自动清理 7 天前）、`app_config`（面板配置）、`node_requests`（节点申请）、`play_hits`（热力图）、`proxy_hits`（Token 门禁来访）。绑定名必须为 `DB`。

---

## 本地验证

Node.js 22.17+，无需安装依赖：

```bash
node --check worker.js
node --experimental-vm-modules --test test/retention.test.mjs
```

测试用内存 SQLite 模拟 D1，覆盖铃声、观看边界、旧库升级、节点编辑与权限等；重新生成混淆版 `worker.js` 后需重跑。

---

## 常见问题

- **提示「请在 Worker 变量中配置 ADMIN_TOKEN」**：没配该变量，去 Settings → Variables 加完重新部署。
- **订阅者登录后「读取失败」**：确认 D1 绑定名是 `DB`，且使用的是最新版 `worker.js`。
- **流量统计「获取异常」**：检查 `CF_API_TOKEN` / `CF_ZONE_ID`，Token 需带 `Analytics: Read`。
- **裸访问 `/https://` 全 403**：账户设置 → 安全 里打开「允许裸域名直连代理」。
- **节点访问不了**：确认源站可达、DNS 已解析到 Worker，可先用 `workers.dev` 地址测试。
- **忘记网页密码**：用 `ADMIN_TOKEN` 登录后到账户设置修改。

---

## License

本项目采用 **GNU Affero General Public License v3.0（AGPL-3.0）** 发布，Copyright (C) 2026 MakkaPakka518。

- 许可证全文：[LICENSE](LICENSE)
- 官方仓库：<https://github.com/MakkaPakka518/ProxyHub_Emby>

AGPL-3.0 允许商业使用、修改和分发，但部署者修改本项目并作为网络服务对外提供时，必须向这些网络用户提供修改后的完整对应源码。未修改的官方版本可直接部署，保留本仓库源码链接即可；闭源修改版不在授权范围内，第三方依赖仍遵循各自许可证。

## 免责声明

本项目仅供学习与技术测试使用。请遵守当地法律法规与各平台服务条款，开发者不对任何信息造成的后果承担责任。请勿将本项目用于侵犯他人版权或未经授权的访问行为。
