/** 屏幕捕获：用于识别屏幕上显示的二维码 */
import { desktopCapturer, screen, type BrowserWindow } from 'electron';

/** 抓取所有显示器截图（PNG DataURL）。捕获前临时隐藏主窗口，避免遮挡二维码 */
export async function captureAllScreens(win: BrowserWindow | null): Promise<string[]> {
  const wasVisible = !!win && win.isVisible() && !win.isMinimized();
  if (win && wasVisible) {
    win.hide();
    await new Promise((r) => setTimeout(r, 250));
  }
  try {
    const displays = screen.getAllDisplays();
    const maxW = Math.max(...displays.map((d) => Math.round(d.size.width * d.scaleFactor)));
    const maxH = Math.max(...displays.map((d) => Math.round(d.size.height * d.scaleFactor)));
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: maxW, height: maxH } });
    return sources.filter((s) => !s.thumbnail.isEmpty()).map((s) => s.thumbnail.toDataURL());
  } finally {
    if (win && wasVisible) {
      win.show();
      win.focus();
    }
  }
}
