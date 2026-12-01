// 使用 esbuild 打包 Electron 主进程与预加载脚本
import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  target: 'node22',
  sourcemap: false,
  logLevel: 'info',
};

await build({ ...common, entryPoints: ['src/main/index.ts'], outfile: 'dist-electron/main.cjs' });
await build({ ...common, entryPoints: ['src/main/preload.ts'], outfile: 'dist-electron/preload.cjs' });

// 把 ZXing 二维码解码的 WASM 复制到 assets/，由主进程离线提供给渲染进程（安装包通过 extraResources 携带）
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('assets', { recursive: true });
copyFileSync('node_modules/zxing-wasm/dist/reader/zxing_reader.wasm', 'assets/zxing_reader.wasm');
console.log('已复制 assets/zxing_reader.wasm');
