/** 网络客户端：基于独立 Electron session，支持系统代理与自定义代理 */
import { session } from 'electron';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** 将底层网络异常转为清晰的中文提示 */
export function explainNetworkError(e: unknown): Error {
  const msg = (e as Error)?.message ?? String(e);
  if ((e as Error)?.name === 'AbortError' || /ERR_TIMED_OUT|timeout/i.test(msg)) {
    return new Error('连接 Google 超时，请检查网络，或在设置中配置代理（如 http://127.0.0.1:7890）');
  }
  if (/ERR_PROXY|ERR_TUNNEL/i.test(msg)) return new Error('代理连接失败，请检查代理地址是否正确、代理软件是否已启动');
  if (/ERR_CONNECTION|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_NETWORK|fetch failed/i.test(msg)) {
    return new Error('无法连接 Google 服务，请检查网络，或在设置中配置代理（如 http://127.0.0.1:7890）');
  }
  return e instanceof Error ? e : new Error(msg);
}

export interface ElectronNetClient {
  applyProxy(proxyUrl: string): Promise<void>;
  fetch: FetchLike;
}

/** 创建使用独立 session 的网络客户端（默认跟随 Windows 系统代理） */
export function createElectronNetClient(timeoutMs = 20_000): ElectronNetClient {
  const ses = session.fromPartition('deskauth-sync');
  return {
    async applyProxy(proxyUrl: string): Promise<void> {
      const url = proxyUrl.trim();
      if (!url) await ses.setProxy({ mode: 'system' });
      else await ses.setProxy({ mode: 'fixed_servers', proxyRules: url });
      await ses.closeAllConnections();
    },
    async fetch(input: string, init?: RequestInit): Promise<Response> {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        return await ses.fetch(input, { ...init, signal: ctrl.signal });
      } catch (e) {
        throw explainNetworkError(e);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
