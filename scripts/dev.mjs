// 开发模式：先构建主进程，再启动 Vite，待就绪后以 VITE_DEV_SERVER_URL 拉起 Electron
import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

await new Promise((resolve, reject) => {
  const p = spawn(process.execPath, ['scripts/build-electron.mjs'], { stdio: 'inherit' });
  p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error('主进程构建失败'))));
});

const server = await createServer({ configFile: 'vite.config.ts' });
await server.listen();
const url = server.resolvedUrls?.local?.[0] ?? 'http://localhost:5173/';

const electronPath = require('electron');
const child = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  env: { ...process.env, VITE_DEV_SERVER_URL: url },
});
child.on('exit', async () => {
  await server.close();
  process.exit(0);
});
