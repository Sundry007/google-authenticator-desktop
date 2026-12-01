/** Google Drive appDataFolder 客户端（仅 REST，无 SDK） */
import type { FetchLike } from './netClient';
import { AuthExpiredError } from './googleOAuth';

export const SYNC_FILE_NAME = 'deskauth-sync.json';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

export interface DriveFileMeta {
  id: string;
  modifiedTime: string;
}

/** 远端文件不存在（缓存的 fileId 已失效） */
export class DriveNotFoundError extends Error {
  constructor() {
    super('云端同步文件不存在');
    this.name = 'DriveNotFoundError';
  }
}

export class GoogleDriveAppDataClient {
  constructor(private readonly fetchFn: FetchLike) {}

  private async check(res: Response, action: string): Promise<Response> {
    if (res.status === 401) throw new AuthExpiredError();
    if (res.status === 404) throw new DriveNotFoundError();
    if (!res.ok) {
      let detail = '';
      try {
        const j = (await res.json()) as { error?: { message?: string; errors?: Array<{ reason?: string }> } };
        detail = j.error?.message ?? '';
        if (res.status === 403 && j.error?.errors?.some((e) => e.reason === 'accessNotConfigured')) {
          detail = '该 Google Cloud 项目尚未启用 Google Drive API，请在控制台启用后重试';
        }
      } catch {
        /* 忽略解析失败 */
      }
      throw new Error(`${action}失败（HTTP ${res.status}）${detail ? '：' + detail : ''}`);
    }
    return res;
  }

  private auth(token: string): Record<string, string> {
    return { Authorization: `Bearer ${token}` };
  }

  /** 查找同步文件，不存在返回 null */
  async findSyncFile(token: string): Promise<DriveFileMeta | null> {
    const q = encodeURIComponent(`name='${SYNC_FILE_NAME}' and trashed=false`);
    const url = `${API}?spaces=appDataFolder&q=${q}&orderBy=modifiedTime%20desc&fields=files(id,modifiedTime)&pageSize=1`;
    const res = await this.check(await this.fetchFn(url, { headers: this.auth(token) }), '查询云端文件');
    const json = (await res.json()) as { files?: DriveFileMeta[] };
    return json.files?.[0] ?? null;
  }

  async downloadFile(token: string, fileId: string): Promise<string> {
    const res = await this.check(await this.fetchFn(`${API}/${fileId}?alt=media`, { headers: this.auth(token) }), '下载云端文件');
    return res.text();
  }

  async createFile(token: string, content: string): Promise<DriveFileMeta> {
    const boundary = 'deskauth' + Math.random().toString(36).slice(2);
    const meta = JSON.stringify({ name: SYNC_FILE_NAME, parents: ['appDataFolder'], mimeType: 'application/json' });
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
      `--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
    const res = await this.check(
      await this.fetchFn(`${UPLOAD}?uploadType=multipart&fields=id,modifiedTime`, {
        method: 'POST',
        headers: { ...this.auth(token), 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      }),
      '创建云端文件',
    );
    return (await res.json()) as DriveFileMeta;
  }

  async updateFile(token: string, fileId: string, content: string): Promise<DriveFileMeta> {
    const res = await this.check(
      await this.fetchFn(`${UPLOAD}/${fileId}?uploadType=media&fields=id,modifiedTime`, {
        method: 'PATCH',
        headers: { ...this.auth(token), 'Content-Type': 'application/json' },
        body: content,
      }),
      '更新云端文件',
    );
    return (await res.json()) as DriveFileMeta;
  }
}
