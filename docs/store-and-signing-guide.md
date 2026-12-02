# DeskAuth 零成本代码签名、Microsoft Store 上架与赞助开通实操指南

本指南帮助你以 **\$0 成本** 解决 Windows SmartScreen 拦截警告、开通 Microsoft Store 免费自然流量分发，并配置 GitHub 开源赞助通道。

---

## 一、 免费上架 Microsoft Store（彻底消除 SmartScreen 警告）

Microsoft Store 商店分发的 MSIX / AppX 包会由 **Microsoft 官方证书自动重签**，用户从微软商店点击「获取」安装时 **0% 触发 SmartScreen 蓝屏警告**，同时能吃到商店内搜索 `Google Authenticator`、`2FA`、`TOTP`、`验证码` 的长期自然流量。

### 第 1 步：免费注册个人开发者账号（\$0，无需信用卡）

1. **务必使用免费注册入口**：打开 `https://storedeveloper.microsoft.com/`（不要直接从旧版 Partner Center 入口注册，旧入口可能仍显示旧版收费页）。
2. 登录你的 Microsoft 个人账号，选择 **个人开发者（Individual）**。
3. 使用护照或身份证 + 手机自拍完成微软实名核验（通常几分钟至 1 天通过）。

### 第 2 步：预订应用名称并获取 `Identity` 参数

1. 登录 Partner Center → **应用和游戏（Apps and games）** → **新建产品（MSIX 或 PWA 应用）**，预订名称 `DeskAuth`。
2. 进入产品页 → 左侧 **产品管理 → 产品标识（Product Identity）**，记下这 3 个由微软分配的值：
   - `Package/Identity/Name`（形如 `12345KESTON.DeskAuth`）
   - `Package/Identity/Publisher`（形如 `CN=XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX`）
   - `Package/Properties/PublisherDisplayName`（你在注册时填写的发布者名称）

### 第 3 步：填入 `package.json` 并一键打包 `.appx`

1. 打开项目根目录 `package.json` 的 `build.appx` 字段，把上面 3 个微软分配的值填进去：

```json
"appx": {
  "applicationId": "DeskAuth",
  "displayName": "DeskAuth",
  "identityName": "替换为微软分配的 Package/Identity/Name",
  "publisher": "CN=替换为微软分配的 Publisher GUID",
  "publisherDisplayName": "替换为你的发布者显示名称",
  "backgroundColor": "#0B57D0",
  "languages": ["zh-CN", "en-US"],
  "showNameOnTiles": true
}
```

2. 本地执行打包命令（会自动通过 `scripts/generate-icons.mjs` 生成 `build/appx/` 所需的 4 张无损矢量级商店磁贴图标）：

```bash
npm run dist:store
```

3. 打包完成后在 `release/` 目录下找到 `.appx` 文件上传至 Partner Center 提交审核。

### 第 4 步：商店提审关键表单对照

| 商店表单项 | 推荐填写 |
| :--- | :--- |
| **定价与可用性** | 免费（Free），全部市场开放 |
| **类别** | 实用工具与工具（Utilities & tools）或 安全性（Security） |
| **隐私权政策 URL** | `https://keston.dev/deskauth/privacy` |
| **支持信息 / 官网** | `https://keston.dev/deskauth` / `hello@keston.dev` |
| **系统权限说明（备注给审核员）** | 应用为开源离线 TOTP/HOTP 桌面验证器；仅在用户主动扫码导入二维码时请求摄像头权限，无后端服务器与遥测。 |

---

## 二、 SignPath Foundation 免费开源代码签名（GitHub Releases `.exe` 专用）

对于习惯直接从 GitHub Releases 下载 `.exe` 安装包的用户，可免费申请 **SignPath Foundation** 开源签名计划，由硬件 HSM 托管证书并自动集成进本项目已预置的 `.github/workflows/release.yml`：

1. 访问 `https://signpath.org/` 提交开源项目申请（填写仓库 `https://github.com/Sundry007/google-authenticator-desktop`、MIT 许可证与官网 `https://keston.dev/deskauth`）。
2. 审核通过后，在 SignPath 控制台创建项目 `deskauth` 与签名策略 `release-signing`，关联你的 GitHub 仓库与审批人。
3. 在 GitHub 仓库 → **Settings → Secrets and variables → Actions** 中新增两个 Secret：
   - `SIGNPATH_API_TOKEN`
   - `SIGNPATH_ORG_ID`
4. 打开 `.github/workflows/release.yml`，取消底部 `sign-with-signpath` Job 的注释即可。以后每次推送 `git tag v1.2.0 && git push --tags`，GitHub Actions 会自动测试、打包、加盖数字签名并生成 `SHA256SUMS.txt` 发布草稿。

---

## 三、 开通零成本赞助通道

项目已内置 `.github/FUNDING.yml`，仓库顶部会自动显示 **Sponsor** 按钮：

1. **GitHub Sponsors**（面向海外开发者）：访问 `https://github.com/sponsors` 开通收款账户，开通后 `.github/FUNDING.yml` 中的 `github: [Sundry007]` 即刻生效。
2. **Ko-fi**（0% 平台抽成，适合海外一次性请喝咖啡）：注册 `https://ko-fi.com/` 后，在 `.github/FUNDING.yml` 的 `custom:` 列表追加一行 `- "https://ko-fi.com/你的用户名"`。
3. **爱发电**（适合国内微信/支付宝用户）：注册 `https://afdian.com/` 后，在 `.github/FUNDING.yml` 的 `custom:` 列表追加一行 `- "https://afdian.com/a/你的用户名"`。
