# PRD：Image Background Remover（英文站 · Cloudflare Workers）

> 版本：v0.2 ｜ 日期：2026-12-27 ｜ 状态：待评审，未写代码
> 变更说明：相对 v0.1 全面改版。面向海外英文用户；Cloudflare Workers 单项目同时承载网页与接口；去背景调用第三方 API；第一版只做核心链路。

---

## 0. 先说清三个偏差与阻塞项

**A. 目标 API 缺少可核对的公开文档（阻塞开发）。**
本次核对了 `https://background-remover.org` 首页与 `/api` 路径：`/api` 返回 404，首页没有 API 文档、定价、鉴权说明或 API Key 申请入口。它目前呈现的是一个成品免费去背景网站（上传 JPG/PNG/WebP、Ctrl/⌘+V 粘贴、示例图、对比滑块、批量队列、内置编辑器、导出 PNG/WebP/JPG）。

因此本 PRD 绝不编造上游端点、鉴权头名、请求体结构与响应格式。开发启动前需要你提供以下任一项：该 API 的官方文档链接，或实际端点 + 鉴权方式 + 请求/响应样例。若 Key 实际属于另一家服务商，一并纠正目标域名。同时需要确认对方服务条款是否允许第三方站点这样调用。

**B. 差异化要诚实定位。**
调用现成 API 意味着抠图质量由上游决定。我们相对对标站的优势集中在信息架构与流程：单页、单任务、无登录、无订阅弹窗、无编辑器噪音，以及自有域名可承接你自己的内容流量。`background-remover.org` 本身的功能比第一版更全（批量、编辑器、多格式导出），PRD 里如实承认。

**C. 密钥存放方式有一处平台事实要纠正。**
Wrangler 本地运行时给 Worker 注入 secrets 读的是 `.dev.vars`，`.env` 主要供本地 CLI 凭据使用（例如 `CLOUDFLARE_API_TOKEN`），Worker 代码直接读不到 `.env`。按你的约束落地为：API Key 只放本地 `.dev.vars` 与 Cloudflare 环境变量/Secret（控制台或 `npx wrangler secret put`）。Key 全程不写进源码、配置文件明文、对话、前端响应与日志。

---

## 1. 目标用户与使用场景

### 目标用户
- 海外普通互联网用户，英语阅读无障碍，以桌面浏览器为主，移动端可用。
- 典型心态：手上有张图要抠掉背景，希望上传后立刻拿到透明 PNG；抗拒注册账号、订阅引导、复杂编辑器和广告弹窗。

### 使用场景
| 场景 | 具体需求 | 输出 |
| --- | --- | --- |
| 电商商品图 | 去掉杂乱背景，用于店铺 listing、独立站 | 透明 PNG |
| 头像 / 个人照 | 抠出人物用于社媒、简历、演示稿 | 透明 PNG |
| Logo / 贴纸 / 设计素材 | 去掉底色后叠到别的版面上 | 透明 PNG |
| 临时单次需求 | 偶尔用一次，不愿为单次任务付费或注册 | 透明 PNG |

### 第一版明确不做
账号登录、付费订阅、积分、批量处理、换背景、笔刷修边、裁剪缩放、WebP/JPG 导出、用户作品库、管理后台。这些统一放进第 8 节「以后再做」。

---

## 2. 核心功能（第一版）

| 编号 | 功能 | 行为与验收要点 | 优先级 |
| --- | --- | --- | --- |
| F1 | 图片上传 | 点击选择 + 拖放；支持 JPG、PNG、WebP；前端校验 MIME 与文件大小，超限给英文提示 | P0 |
| F2 | 处理状态反馈 | 明确四态：`Uploading` / `Removing background` / `Ready` / `Error`；处理中锁定重复提交，显示进度提示 | P0 |
| F3 | Worker 代理接口 | `POST /api/remove-background` 接收图片，服务端读取 `env.BACKGROUND_REMOVER_API_KEY` 调用上游，返回透明 PNG；Key 绝不出现在响应与日志 | P0 |
| F4 | 原图 / 结果对比 | 左右拖拽滑块（支持触摸），叠放原图与去背结果，透明区用棋盘格呈现 | P0 |
| F5 | 下载透明 PNG | 一键下载透明背景 PNG，保留上游返回尺寸，文件名体现原文件名与 `-no-bg.png` | P0 |
| F6 | 错误与重试 | 格式错误、文件过大、上游失败、超时分别给出英文文案；保留原图与重试按钮，页面不白屏 | P0 |
| F7 | 基础护栏 | 服务端再次校验 Content-Type 与大小；单请求防滥用限制；上游超时控制，保护 API Key 额度 | P0 |

前端大小上限暂定 **10 MB**，待拿到上游 API 文档后按对方真实上限校准。Workers 请求体上限取决于 Cloudflare 套餐（Free / Pro 为 100 MB），前端限制必须更严格。

---

## 3. 页面结构（从上到下）

第一版为单页英文站，模块顺序固定如下：

1. **Header**：品牌名 + 一句价值主张（Free online background remover, no sign-up）+ 两个锚点导航 `How it works`、`FAQ`。
2. **Hero + 上传区**：英文 `<h1>`、一句副标题、虚线上传框（唯一主 CTA：`Choose an image` 或拖放）、支持的格式与大小说明、一句处理说明（图片会发送给第三方处理服务，详见隐私说明）。
3. **卖点条**：三条短句，对应真实体验：`No account needed` / `Before-and-after preview` / `Download transparent PNG`。
4. **Before / After 示例**：可拖拽的对比滑块，展示 1–2 组真实示例（人像、商品），替代抽象承诺。
5. **How it works**：三步说明 `1. Upload your image` → `2. We remove the background` → `3. Compare and download`。
6. **Use cases**：三张场景卡片（Product photos / Profile pictures / Logos & stickers），配前后对比示例图，作为长尾语义补充。
7. **FAQ**：8 条英文问答（内容见第 4 节），默认全部折叠，可点开。
8. **Footer**：简短声明、Privacy / Terms 锚点、回到顶部。不放登录、定价、促销横幅、社交分享按钮、应用下载入口。

处理完成后，**上传区原地切换为结果区**：对比滑块 + `Download transparent PNG` + `Try another image`；不新增页面跳转。

---

## 4. SEO 方案

### 4.1 关键词与元信息

- 主关键词：`image background remover`
- 辅关键词：`remove background from image`、`free background remover online`、`transparent PNG maker`、`photo background remover`
- `<html lang="en">`
- `<title>`：`Free Image Background Remover Online — Transparent PNG in Seconds`
- `<meta name="description">`：`Remove image backgrounds online in seconds. Upload a JPG, PNG or WebP, preview the before-and-after result, and download a transparent PNG. No sign-up required.`
- `<meta property="og:title">`、`og:description`、`og:type=website`、`twitter:card=summary_large_image` 与首页示例图
- `<link rel="canonical">` 指向正式域名根路径；`robots: index, follow`
- 结构化数据：`FAQPage` JSON-LD（与页面可见 FAQ 文案逐字一致），可选 `HowTo`
- 语义化标签：单个 `<h1>`、`<section aria-labelledby>`、图片 `alt` 写明场景、按钮带明确可读文本

### 4.2 英文 FAQ（8 条，页面与 JSON-LD 共用）

1. **How do I remove a background from an image?**
   Upload a JPG, PNG or WebP image, wait a few seconds for processing, compare the original with the result, and download the transparent PNG. No account or software installation is needed.
2. **Is this background remover really free?**
   The first version has no sign-up, subscription or paywall. Usage limits may apply to protect the service; any limit will be stated on the page.
3. **Do I need to create an account?**
   No. You can upload an image and download the result without registering or logging in.
4. **What image formats are supported?**
   JPG, PNG and WebP for upload. The download is a transparent PNG. Check the upload box for the current file size limit.
5. **Will the downloaded PNG have a transparent background?**
   Yes. The result is exported as a PNG with an alpha channel, so you can place the subject over any color or design.
6. **Can I compare the original and the result before downloading?**
   Yes. Drag the slider left and right to inspect the cutout against the original image before you download.
7. **What happens to my image?**
   Your image is sent to our processing service to remove the background and returned to your browser. We do not keep a public gallery of uploaded images. Avoid uploading sensitive photos you are not comfortable sending to a third-party service.
8. **What kinds of photos work best?**
   Clear subjects with good contrast against the background work best, such as product photos, portraits, logos and stickers. Fine hair, fur, transparent objects and subjects that blend into the background may need manual cleanup in an editor.

> 第 7 条的措辞经过控制：图片确实经第三方 API 处理，页面不承诺「图片绝不离开设备」或「绝不留存」，具体留存口径待上游 API 文档确认后补准。

---

## 5. 技术方案（按指定架构）

### 5.1 单项目结构

一个 Cloudflare Workers 项目同时提供网页与接口，无需 Next.js、自有服务器、GitHub。

- 静态网页：`assets.directory` 指向前端静态目录（HTML / CSS / JS / 示例图），`assets.binding = "ASSETS"`。
- Worker 脚本：`main` 指向接口入口；`run_worker_first: ["/api/*"]` 保证接口请求先进入 Worker，其余路径由静态资源直接服务，未命中时回退到 `env.ASSETS.fetch(request)`。
- 路由约定：`GET /` 及静态文件由 Assets 处理；`POST /api/remove-background` 由 Worker 处理。
- 部署命令：`npx wrangler deploy`，由你在浏览器完成 Cloudflare 授权登录。本地调试用 `npx wrangler dev`。

### 5.2 密钥管理

- 本地开发：项目根 `.dev.vars` 写入 `BACKGROUND_REMOVER_API_KEY`。
- 生产环境：Cloudflare 控制台环境变量/Secret，或 `npx wrangler secret put BACKGROUND_REMOVER_API_KEY`。
- Worker 中统一通过 `env.BACKGROUND_REMOVER_API_KEY` 读取；`wrangler.jsonc` 可用 `secrets.required` 声明必需项，绝不写明文值。
- `.env` 仅存放 Wrangler CLI 相关凭据，供本地部署命令使用。
- 禁止行为：Key 写进源码、提交到仓库、输出到对话、回传前端、打印到日志或错误信息。

### 5.3 上游 API 契约（待文档确认后填入）

| 项目 | 状态 |
| --- | --- |
| 上游端点 URL | 待确认 |
| 鉴权方式与请求头名 | 待确认 |
| 请求格式（multipart / base64 JSON） | 待确认 |
| 响应格式（PNG 二进制 / base64 / 临时 URL） | 待确认 |
| 支持格式、大小与像素上限 | 待确认 |
| 超时、错误码与免费额度 | 待确认 |

Worker 只做透传、校验与错误归一化；拿到文档后再锁定超时时间与大小上限。

### 5.4 平台约束与影响（已核对官方文档）

| 限制 | Workers Free | 对本项目的影响 |
| --- | --- | --- |
| 请求数 | 100,000 次/天 | 无登录公开接口存在被刷风险，需前端大小校验 + 服务端基础限流 |
| CPU 时间 | 10 ms/请求 | 等待上游响应的网络时间不计入 CPU；透传逻辑可满足 |
| 内存 | 128 MB | 不做大图本地解码，避免内存超限 |
| 单个静态资源 | 25 MiB | 示例图需压缩 |
| 请求体上限 | 100 MB（Cloudflare Free/Pro 套餐） | 前端设更严格上限，暂定 10 MB |

来源：`https://developers.cloudflare.com/workers/static-assets/` 与 `https://developers.cloudflare.com/workers/platform/limits/`。

---

## 6. 与对标站相比我们好在哪

对标事实来自各站页面与 2026-10 至 2026-12 的公开资料核对。

| 站点 | 已核实特点 | 我们的差异 |
| --- | --- | --- |
| Canva（已承接 remove.bg） | remove.bg 独立站与自助 API 于 2026-12-01 停服并迁入 Canva；抠图常需注册/登录并进入设计编辑器，免费额度受限（中文帮助页口径：注册后一周 25 次） | 单页直达，上传即可处理，无账号、无设计编辑器、无 Pro 升级墙打断 |
| Photoroom | 主打电商与批量（最多 250 张），API $0.02/张，Pro 订阅 $7.50/月起 | 第一版只做单张核心链路，页面无批量参数、订阅套餐与应用下载干扰 |
| Adobe Firefly / Express | Firefly 需 Adobe 账号且有每日额度；Express 去背景属 Premium 功能（$9.99/月） | 无账号体系与会员层级；核心流程只有上传、对比、下载 |
| `background-remover.org` | 同为免费英文站，已具备上传/粘贴、示例图、对比滑块、批量、编辑器、PNG/WebP/JPG 导出，功能比我们第一版更全 | 路径更短：首屏只保留上传，结果区只保留对比与透明 PNG 下载；自有域名可承接你的短视频与个人主页流量 |

**核心优势一句话**：用最少的界面元素把「上传 → 去背 → 对比 → 下载透明 PNG」这条单任务走通，不塞登录、促销和编辑器。

**诚实边界**：抠图质量取决于上游 API，第一版在算法层面没有超越对标站的主张；优势体现在流程长度、页面噪音与自有流量承接上。

---

## 7. 以后再做（明确 backlog）

- 用户账号与登录、付费订阅 / 按次额度 / 积分体系
- 批量抠图与队列
- 换背景颜色、图片背景、文字与设计元素（轻量编辑器）
- 边缘擦除 / 恢复笔刷、羽化微调
- WebP / JPG 等多格式导出与尺寸预设
- Cloudflare Turnstile 人机校验与基于 KV/D1 的配额、限流、使用统计
- 自有域名绑定、更多长尾场景页与深度 SEO 内容

---

## 8. 验收标准（逐条可验证）

- **A1** 上传一张 JPG/PNG/WebP，点击与拖放两条入口都能走通，最终下载到透明背景 PNG，透明区域在本地图片查看器中可见棋盘格/透明。
- **A2** 对比滑块可拖拽（含触摸），左右移动能完整查看原图与结果。
- **A3** 浏览器 Network 与 Worker 返回体中均查不到 API Key；页面源码不出现 Key 或上游鉴权头。
- **A4** 非图片、超限文件、上游报错、上游超时均有明确英文错误提示，保留原图与重试入口，重复点击不会并发提交。
- **A5** `npx wrangler deploy` 后，`/api/remove-background` 与首页在同一域名下工作，静态页面命中 Assets 缓存。
- **A6** 375px 宽移动端：上传区、状态提示、对比滑块、下载按钮均可用，无横向溢出。
- **A7** SEO 核对：`lang="en"`、标题与描述、单个 `<h1>`、8 条可见 FAQ 与 `FAQPage` JSON-LD 文案一致，页面可被搜索引擎抓取。

---

## 9. 风险清单

| 编号 | 内容 | 处理方向 |
| --- | --- | --- |
| R1 | `background-remover.org` 未查到公开 API 文档与授权条款 | 阻塞开发；先拿到文档与授权确认，再写接口代码 |
| R2 | 无登录公开代理可能被刷，消耗 Key 额度与 Workers 每日请求额度 | 前端 + 服务端双重大小校验、基础限流；Turnstile 与账号配额放以后做 |
| R3 | 上游服务抖动或超时会直接导致整站不可用 | 明确超时与英文错误文案；未来引入备用上游 |
| R4 | 与 `background-remover.org` 等产品同质化 | 靠极简单任务流程与自有内容流量切入，不宣称算法优势 |
| R5 | 隐私与留存表述必须与实际链路一致 | FAQ 第 7 条按第三方处理如实描述，待上游条款明确后补准 |

---

> 下一步：评审本 PRD。开发启动前需要你补齐第 0 节 A 项的上游 API 文档，并确认第 2 节 10 MB 上限与第 3、4 节的英文文案口径。
