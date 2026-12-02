<div align="center">

<img src="assets/icon.png" width="96" alt="DeskAuth" />

# DeskAuth · 桌面版谷歌验证器

在电脑上随时查看 TOTP / HOTP 验证码，不用再反复掏手机。

[![下载](https://img.shields.io/github/v/release/Sundry007/google-authenticator-desktop?label=%E4%B8%8B%E8%BD%BD&color=3b6bea)](https://github.com/Sundry007/google-authenticator-desktop/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
![Platform](https://img.shields.io/badge/platform-Windows-blue)

</div>

> 本项目是独立的第三方软件，与 Google 没有隶属关系。

## 特性

- **标准验证码**：支持 TOTP / HOTP，SHA1 / SHA256 / SHA512，6 / 8 位。
- **从手机迁移**：一键批量导入 Google Authenticator 的「转移账号」迁移二维码（支持多批），也能把账号导出成迁移二维码导回手机。
- **只读收件箱验证码**：支持连接 Gmail（OAuth）及 QQ / 163 / Outlook 等任意 IMAP 邮箱，自动识别邮件中的登录验证码、2FA 二维码与安全提醒，点击即可复制或一键导入验证器（纯只读收信，不发送不改动邮件）。
- **多种导入方式**：摄像头实时扫码、拖入 / `Ctrl+V` 粘贴二维码图片、屏幕扫码、粘贴 `otpauth://` 链接、手动输入密钥。
- **摄像头扫码**：使用 ZXing-C++（WebAssembly，完全离线）按摄像头满分辨率识别，针对手机屏幕反光过曝和画面镜像做了处理。
- **本地加密**：默认用 Windows DPAPI 加密，打开即用；也可启用主密码（scrypt + AES-256-GCM），并支持闲置自动锁定。
- **Google 云同步（可选）**：登录自己的 Google 账号，数据端到端加密后存入你自己 Google Drive 的隐藏应用空间，多台电脑双向同步（含删除传播），支持系统代理与自定义代理。
- **现代桌面体验**：全新「脉冲之盾」品牌视觉与双模式深浅色界面（WCAG AA 对比度达标）、点击卡片即复制、复制后自动清空剪贴板、搜索与快捷重置、置顶与排序、系统托盘、全局快捷键 `Alt+Shift+A`、开机自启。
- **加密备份**：导出 / 恢复 `.deskauth` 加密备份文件。

## 下载安装

到 [Releases](https://github.com/Sundry007/google-authenticator-desktop/releases/latest) 下载 `DeskAuth-Setup-*-win-x64.exe` 运行安装（当前用户级安装，无需管理员权限）。

> 安装包未做代码签名，Windows SmartScreen 可能会提示「未知发布者」，可在源码中核对后再选择「仍要运行」。

## 从手机 Google Authenticator 迁移账号

1. 手机 Google Authenticator → 右上角头像 → **转移账号** → **导出账号**。
2. 在 DeskAuth 点「导入 / 添加」→ **摄像头**，把手机上的二维码对准摄像头；也可以把二维码截图后拖进「图片导入」。
3. 账号较多时手机会生成多张二维码，依次扫描即可。

扫不上时：把手机亮度调到一半防反光、离镜头 15–30 厘米居中停稳，并且**一次只选 3–5 个账号导出**，二维码会稀疏很多。

导出不会删除手机上的账号，手机和电脑会同时显示一致的验证码。

## Google 云同步

> Google 官方 Authenticator 的云端数据没有公开 API，任何第三方软件都读不到。这里同步的是 DeskAuth 自己的数据；手机上的老账号需要先用迁移二维码导入一次。

同步需要你自己的 Google Cloud OAuth 客户端（免费，约 2 分钟）：

1. 在 [Google Cloud 控制台](https://console.cloud.google.com/) 新建项目，启用 **Google Drive API**。
2. 「OAuth 同意屏幕」选「外部」，填应用名称，并把自己的 Google 邮箱加入「测试用户」。
3. 「凭据 → 创建凭据 → OAuth 客户端 ID」，应用类型选**桌面应用**，下载 JSON。
4. 在 DeskAuth「设置 → Google 账号云同步」导入 JSON → 登录 Google 账号 → 设置同步口令。其他电脑用同一个 Google 账号登录并输入同一个口令即可。

提示：同意屏幕处于「测试」状态时授权约 7 天后会失效，需要重新登录。同步只申请 `drive.appdata`（应用私有数据）权限。

## 安全设计

- 账号密钥保存在 `vault.json` 中，用随机 DEK（AES-256-GCM）加密；DEK 由 Windows DPAPI（`safeStorage`）或主密码派生的密钥封装。
- 密钥只在主进程中处理，渲染进程拿到的只是计算好的验证码；锁定时内存中的密钥和账号会被清空。
- 复制验证码后到时才清空剪贴板，且仅在剪贴板内容仍是该验证码时清空。
- 云端文件使用你设置的同步口令（scrypt + AES-256-GCM）加密，Google 看不到明文；口令只保存在本机的加密库里。
- 渲染进程启用 `contextIsolation` 与 `sandbox`，仅放行摄像头权限。

## 本地开发

需要 Node.js 20+。

```bash
npm install
npm run build      # 生成图标、类型检查、打包主进程与界面
npm start          # 构建并启动
npm run dev        # 开发模式（Vite 热更新）
npm test           # 运行单元测试
npm run dist       # 生成 Windows 安装包（release/）
```

技术栈：Electron、React、TypeScript、Vite、Vitest、ZXing-C++（zxing-wasm）、jsQR。

## 许可证

[MIT](LICENSE)
