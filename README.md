# 造物 FRAME · 商品图 Agent

本地运行的商品图工作台，使用自建的 React 对话界面和服务端 API 代理，接入 Dify Chatflow。没有 iframe，也没有浏览器端 Dify Key。

## 启动

要求 Node.js 22.13+。

```bash
npm install
npm run setup:secret
npm run dev
```

打开 http://127.0.0.1:5173/ 。当前机器已经配置了加密密钥，无需再次输入。`setup:secret` 仅在更换密钥时运行，输入不会回显。

从 GitHub 新克隆时，需要运行 `npm run setup:secret` 配置自己的 Dify 应用密钥。仓库不包含本机的 `.dev.vars`、商品原图、生成结果或依赖目录；本机已有文件不受影响。

## 使用与验收

1. 上传商品照（可使用根目录 `1erji.png`）。支持 JPG、PNG、WebP、HEIC/HEIF；压缩和 EXIF 方向处理均在浏览器内完成，上传前检查文件不超过 3,000,000 字节。
2. 选择比例：1:1、3:4、4:3、2:3、3:2、16:9、9:16。
3. 选择场景：两种都要 / 纯商品展示场景 / 人机交互场景。数量默认为 2，可选 1–4 张。
4. 可在唯一的文本输入框中补充描述，然后点击“生成”。观察上传、创作、交付阶段，展开“实时步骤”查看 Dify 实际执行节点。无模拟百分比。
5. 完成后图片以图片墙呈现，可放大查看，每张都能“下载原图”。下载经同源服务端代理，不依赖第三方图片站的 CORS。
6. 继续输入描述可延续当前 Dify 对话；更换商品建议“新建对话”。对话记录只保存在当前浏览器，最多恢复最近 12 次生成；刷新后需要重新选择照片才能再次生成。生成中请保持页面打开。
7. 失败、无图片、断流、超时、返回数量不一致会明确提示，不会冒充成功。停止按钮调用 Dify 的停止接口。
8. 手机窄屏会将设置和生成按钮换行，结果图改为单列。图片链接有效期最多 24 小时，也受 Dify 上游链接时效影响，请及时下载。

## 服务端与密钥

- `.dev.vars`：Git 忽略、文件权限 `0600`。保存 AES-256-GCM 密文和服务端解密主密钥，不保存明文 Dify Key。
- 解密只发生在 `lib/dify-server.ts`。浏览器只请求 `/api/generate`、`/api/stop`、`/api/media`，Dify Authorization 请求头由服务端添加。
- Vite 明确禁止通过 HTTP 读取 `.dev.vars*`、`.env*` 等敏感文件。
- 本地仅监听 `127.0.0.1`。生成和停止要求同源 Origin；服务端验证类型、尺寸、数量、文件签名和大小。
- 会话使用加密的 HttpOnly Cookie；停止及下载凭证分别使用不同用途的 AES-GCM 附加认证数据，绑定用户并限制有效期。下载代理不接受任意未签发 URL、不携带 Dify Key 到图片站。
- 此处的“二次加密”是服务端静态加密。安全边界是 Key 不下发浏览器；如果攻击者同时读取密文与主密钥，仍然能解密。上线时应把主密钥放入部署平台的独立 Secret，并配置用户鉴权和持久化限流。本项目按要求仅在本地运行，未部署。

## Dify 接口与字段

已通过 `/info` 确认应用名称为“商品场景图”，模式为 `advanced-chat`；通过 `/parameters` 确认实际变量：

| 网页选项 | Dify inputs 字段 | 传值 |
| --- | --- | --- |
| 商品图 | `product_image` | `type: image, transfer_method: local_file, upload_file_id` |
| 比例 | `ratio` | 上述七个比例之一 |
| 场景 | `scene` | 上述三个中文值之一 |
| 数量 | `count` | 1–4 的数字，默认 2 |

调用顺序：`POST /files/upload` → `POST /chat-messages`，`response_mode: streaming`。两次调用使用同一个服务端用户 ID。此应用通过 `inputs.product_image` 读取图片，未使用关闭的通用附件功能。文本通过 `query` 传入，后续请求保留 `conversation_id`。

处理 `workflow_started`、`node_started`、`node_finished`、`message`、`message_replace`、`message_file`、`message_end`、`workflow_finished`、`error`。收到 `workflow_finished` 且有图片输出才交付：`succeeded` 为成功，`partial-succeeded` 明确提示部分节点失败并保留成功图片。兼容结构化图片输出、图片文件事件、Markdown 图片及图片 URL。错误不向前端透传密钥或完整内部节点数据。

官方文档：
- [Chatflow API](https://docs.dify.ai/en/api-reference/guides/chatflow)
- [发送消息](https://docs.dify.ai/en/api-reference/chat-messages/send-chat-message)
- [上传文件](https://docs.dify.ai/en/api-reference/files/upload-file)
- [应用参数](https://docs.dify.ai/en/api-reference/applications/get-app-parameters)
- [SSE 流式响应](https://docs.dify.ai/en/api-reference/guides/streaming)

## 项目命令

- `npm run dev`：本地工作台，端口 5173。
- `npm run check:types`：TypeScript 静态检查。
- `npm run build`：构建客户端与服务端。
- `npm run setup:secret`：以隐藏输入重新加密配置密钥。
- `node scripts/inspect-dify.mjs`：检查 Dify 应用类型及字段；读取本地密文，不输出 Key。

使用 Sites 的 Vinext / Vite 模板；本地服务端运行于 Cloudflare Worker 模拟环境。HEIC 解码器仅在浏览器原生解码失败时动态加载。按需求未编写自动化测试。

## 本次手动验收记录（2026-12-02）

- 使用用户提供的 `1erji.png` 从真实页面上传，浏览器显示约 174 KB → 43 KB。
- 1:1 / 两种都要 / 2 张：Dify `succeeded`，0 个异常，页面总用时约 28 秒；两张不同的 1024×1024 图片分别为商品特写与真人佩戴场景。
- 已在浏览器放大检查两张成图，并通过“下载原图”成功下载实际 PNG。
- 3:4 / 纯商品展示场景 / 1 张：约 20.69 秒完成。首个上传事件在 0.06 秒到达，4.68 秒开始工作流，随后逐节点到达；下载接口返回 200、image/png 和 attachment。Dify 返回的原图为 896×1200，接近 3:4（按模型原始尺寸保存，不裁切商品）。
- 390 px 手机视口：文档宽度与可视宽度均为 390，没有水平溢出；尺寸和长场景选项可以选择。
- `.dev.vars` 及其 `/@fs/` 地址均返回 403；跨源生成请求被拒绝；无效图片凭证不能下载。
- 应用源码、公开目录、客户端和服务端构建产物中，明文 Dify Key 匹配数均为 0；密钥配置文件权限为 600。
- `npm run check:types` 和 `npm run build` 通过；没有创建自动化测试套件。未在实体手机上测试 HEIC 文件。
- 验收原图保存于 `outputs/耳机场景-1.png`、`outputs/耳机场景-2.png`、`outputs/耳机场景-竖版.png`。
