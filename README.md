<div align="center">

<img src="assets/icon.png" width="96" alt="DeskAuth" />

# DeskAuth · 开源 Windows 桌面 2FA 身份验证器

在电脑上随时查看 TOTP / HOTP 验证码，并可选在本地内存中自动提取邮箱一次性验证码与 2FA 绑定二维码，不用再反复掏手机。

[![官网](https://img.shields.io/badge/Website-keston.dev%2Fdeskauth-0b57d0)](https://keston.dev/deskauth)
[![下载](https://img.shields.io/github/v/release/Sundry007/google-authenticator-desktop?label=%E4%B8%8B%E8%BD%BD&color=3b6bea)](https://github.com/Sundry007/google-authenticator-desktop/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
![Platform](https://img.shields.io/badge/platform-Windows-blue)

[产品官网](https://keston.dev/deskauth) · [隐私权政策](https://keston.dev/deskauth/privacy) · [服务条款](https://keston.dev/deskauth/terms) · [团队共享与私有化部署](https://keston.dev/deskauth#team)

</div>

> 本项目是独立的开源第三方软件，由 [KESTON (keston.dev)](https://keston.dev) 维护，与 Google LLC 没有隶属、背书或赞助关系。

## 特性

- **标准离线验证码**：支持 TOTP / HOTP（RFC 6238 / RFC 4226），SHA1 / SHA256 / SHA512，6 / 8 位，完全离线运行。
- **从手机 Google Authenticator 一键迁移**：批量导入官方「转移账号」迁移二维码（支持多批），也可导出迁移二维码导回手机。
- **多方式扫码与导入**：摄像头实时扫码、拖入 / `Ctrl+V` 粘贴二维码图片、屏幕区域扫码、粘贴 `otpauth://` 链接、手动输入密钥；内置离线 ZXing-C++（WebAssembly）。
- **本地硬件级加密**：默认使用 Windows DPAPI（`safeStorage`）+ AES-256-GCM 加密，打开即用；也可启用主密码（`scrypt` + `AES-256-GCM`）与闲置自动锁定。
- **可选 Google Drive 端到端加密云同步**：数据在离开电脑前使用你的同步口令端到端加密，仅存入你自己 Google Drive 的隐藏应用空间（`appDataFolder`），多台电脑双向同步，支持系统代理与自定义代理。
- **可选只读邮箱验证码助手**：支持可选授权 Gmail（仅只读 `gmail.readonly`）或标准 IMAP 邮箱，在本地内存中自动提取一次性登录验证码、2FA 二维码与安全告警，一键复制或导入，绝不写入磁盘。
- **原生桌面效率体验**：点击卡片即复制、复制后自动清空剪贴板、搜索、置顶与排序、系统托盘右键速取、全局快捷键 `Alt+Shift+A`、开机自启、Material 3 深浅色主题、`.deskauth` 加密离线备份。

## 下载安装

到 [GitHub Releases](https://github.com/Sundry007/google-authenticator-desktop/releases/latest) 下载最新的 `*-win-x64.exe` 安装包运行安装（当前用户级安装，无需管理员权限）。

> 社区直链安装包如未附带商业代码签名，Windows SmartScreen 可能会提示「未知发布者」，可核对 `SHA256SUMS.txt` 或直接从公开源码本地自行构建。上架 Microsoft Store 与免费开源代码签名说明见 [docs/store-and-signing-guide.md](docs/store-and-signing-guide.md)。

## 从手机 Google Authenticator 迁移账号

1. 手机 Google Authenticator → 右上角头像 → **转移账号** → **导出账号**。
2. 在 DeskAuth 点「导入 / 添加」→ **摄像头**，把手机上的二维码对准摄像头；也可以把二维码截图后拖进「图片导入」。
3. 账号较多时手机会生成多张二维码，依次扫描即可。导出不会删除手机上的账号，手机和电脑会同时显示一致的验证码。

> 扫不上时：把手机亮度调到一半防反光、离镜头 15–30 厘米居中停稳，并且**一次只选 3–5 个账号导出**，二维码会稀疏很多。

## 安全与隐私设计

- **零自建后端服务器**：无埋点、无遥测、无广告 SDK，所有敏感处理均在你的 Windows 本机完成。
- **本地加密库**：密钥保存在 `%APPDATA%\desk-auth\vault.json`，以随机 256 位 DEK + AES-256-GCM 加密，由 Windows DPAPI 或主密码（`scrypt`）保护。
- **进程与权限隔离**：渲染进程开启 `contextIsolation` 与 `sandbox`，仅放行扫码所需的摄像头 `media` 权限；邮件内容仅驻留内存，锁定或退出立即清除。
- **Google API 合规**：严格遵循 [Google API Services User Data Policy（含 Limited Use）](https://developers.google.com/terms/api-services-user-data-policy)，详阅 [隐私权政策](https://keston.dev/deskauth/privacy)。

## 本地开发与打包

需要 Node.js 20+：

```bash
npm install
npm run build      # 生成全部图标（含 MSIX 磁贴图标）、类型检查、打包主进程与界面
npm start          # 构建并启动
npm run dev        # 开发模式（Vite 热更新）
npm test           # 运行单元测试
npm run dist       # 生成 Windows NSIS 安装包（release/）
npm run dist:store # 生成 Microsoft Store MSIX/AppX 包（release/）
```

技术栈：Electron、React、TypeScript、Vite、Vitest、ZXing-C++（`zxing-wasm`）、jsQR、ImapFlow。

## 团队共享 2FA、私有化部署与定制开发

DeskAuth 个人版永久免费开源（MIT）。如果你的**跨境电商运营团队、出海工作室或开发团队**需要：

- **多人共享 2FA 与邮箱验证码分发**：员工按分组仅查看实时 6 位动态码，无法导出底层密钥或获取邮箱密码；
- **操作审计日志与离职一键收回权限**：谁在何时复制了哪个账号的验证码全程可追溯；
- **Docker 私有化一键部署 / RPA 接口集成 / 专属桌面客户端定制**：

欢迎通过 [DeskAuth 团队版与私有化预约入口](https://keston.dev/deskauth#team) 或联系维护方 **[KESTON（keston.dev）](https://keston.dev)**（`hello@keston.dev`）沟通方案。

## 支持项目

如果 DeskAuth 帮到了你，欢迎点亮右上角 **Star**，或通过 [GitHub Sponsors / 支持页面](https://keston.dev/deskauth#support) 支持项目持续维护与 Windows 代码签名费用。

## 许可证

[MIT](LICENSE)
