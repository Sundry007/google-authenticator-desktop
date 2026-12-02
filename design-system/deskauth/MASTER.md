# DeskAuth Design System Master Specification

> 由 **UI UX Pro Max** 设计智能引擎生成并结合 **DeskAuth · 桌面版谷歌验证器（脉冲之盾）** 桌面端架构校订。
> 所有渲染层页面与组件均应遵循本规范；若后续新增页面级覆盖文件 `design-system/deskauth/pages/<page>.md`，则页面级规则优先于本文件。

## 1. 设计定位与调节参数

- **产品定位**：Windows 桌面端 2FA 验证码与安全收件箱工具（Electron + React + TypeScript）
- **视觉风格**：Minimalism & Swiss Style × Material Design 3 现代桌面层次 × 「脉冲之盾」品牌蓝青流光基因
- **设计参数（Design Dials）**：
  - `Variance: 4/10`（平衡现代、秩序稳定）
  - `Motion: 3/10`（克制微交互，绝不拖慢高频复制操作）
  - `Density: 7/10`（高效率紧凑可读桌面工具密度）

## 2. 语义色彩令牌（双模式独立校色，正文对比度 ≥ 4.5:1）

| 语义令牌 | 浅色模式（Light） | 深色模式（Dark） | 用途 |
| :--- | :--- | :--- | :--- |
| `--bg-app` | `#eef3fa` | `#0d1118` | 应用窗口外壳与导航底色 |
| `--bg-canvas` | `#ffffff` | `#141923` | 主工作画布（含 1px 细腻边框与微阴影） |
| `--bg-card` | `#f8fbff` | `#1a202d` | 账号卡片、邮件卡片与设置面板 |
| `--bg-card-hover` | `#f0f6ff` | `#21293a` | 卡片悬停态 |
| `--bg-modal` | `#ffffff` | `#1c2331` | 弹窗与右键/更多菜单浮层 |
| `--text-primary` | `#111827` | `#eef2f8` | 标题、账号主体 |
| `--text-secondary` | `#435066` | `#b6c2d4` | 次级标签、副文本 |
| `--text-muted` | `#5f6d82` | `#8b99af` | 辅助说明（满足 ≥ 4.5:1 AA 标准） |
| `--accent` | `#0b57d0` | `#6ea8fe` | 品牌主强调色（脉冲之盾钴蓝） |
| `--accent-gradient` | `#0b57d0 → #1a73e8 → #00acc1` | `#3b82f6 → #38bdf8 → #2dd4bf` | 顶部全局 TOTP 进度条流光 |
| `--success` | `#0e7a43` | `#34d399` | 复制成功、云同步就绪 |
| `--warning` | `#b45309` | `#fbbf24` | TOTP 剩余 5–10 秒提示 |
| `--danger` | `#c81e1e` | `#f87171` | TOTP 剩余 ≤ 5 秒、删除警示 |

## 3. 排版与几何节律

- **界面字体**：`'Google Sans Text', 'Segoe UI Variable', 'Segoe UI', 'Microsoft YaHei UI', system-ui, sans-serif`
- **验证码等宽字体**：`'Cascadia Mono', 'JetBrains Mono', Consolas, monospace`，强制 `font-variant-numeric: tabular-nums` 防止秒数与验证码跳动。
- **超椭圆圆角家族**：画布 `22px`、卡片 `18px`、品牌徽章 `13px`、输入框 `12px`、主按钮/搜索框/Toast `999px`（全圆角胶囊）。
- **间距节律**：严格采用 `4px / 8px` 基准倍数体系（`4, 8, 12, 16, 20, 24`）。

## 4. 交互与无障碍强制清单（Pre-Delivery Checklist）

1. **禁止纯颜色状态指示**：验证码卡片除数字变色外，同时提供左侧状态竖条、圆环倒计时数字、复制对勾徽章及文字提示。
2. **稳定按压反馈**：所有可点击元素具备 `cursor: pointer`、平滑过渡（`120–180ms`）和无布局抖动的悬停/按压反馈。
3. **键盘焦点完整可见**：全站所有交互按钮、开关、卡片与菜单均提供高对比度 `:focus-visible` 焦点环，且滚动容器设置 `scroll-padding`，杜绝焦点被遮挡。
4. **严格尊重减弱动态效果**：在 `@media (prefers-reduced-motion: reduce)` 下关闭脉冲、扫描与弹入动画。
5. **弹窗与认证无障碍**：弹窗声明 `role="dialog"`、`aria-modal="true"`、`aria-labelledby` 并支持 `Esc` 关闭；锁屏主密码支持粘贴与显隐切换。
6. **矢量图标语义**：严禁使用 Emoji 作为功能图标；与文本并排的装饰性 SVG 图标标记 `aria-hidden="true"`，纯图标控件必须提供明确的 `aria-label`。
