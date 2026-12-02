/** 空日志工厂：imapflow 依赖 pino，但我们总是传 logger:false；用它替换以避免 esbuild 打包 thread-stream 的 worker 路径问题 */
const noop = () => {};
function makeLogger() {
  const l = { level: 'silent', trace: noop, debug: noop, info: noop, warn: noop, error: noop, fatal: noop, silent: noop };
  l.child = () => makeLogger();
  return l;
}
function pino() {
  return makeLogger();
}
pino.destination = () => ({});
pino.transport = () => ({});
pino.stdSerializers = {};
module.exports = pino;
module.exports.default = pino;
module.exports.pino = pino;
