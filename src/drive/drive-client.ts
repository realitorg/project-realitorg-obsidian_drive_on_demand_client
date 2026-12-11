import type { HttpFn } from '../http';
import type { CancelToken } from '../util/cancel-token';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

export interface DriveMeta {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  md5Checksum?: string;
  headRevisionId?: string;
  size?: string;
}

export interface DriveNode extends DriveMeta {
  path: string;
  isFolder: boolean;
}

export function isFolder(mime: string): boolean {
  return mime === FOLDER_MIME;
}
export function isGoogleNative(mime: string): boolean {
  return mime.startsWith('application/vnd.google-apps.') && mime !== FOLDER_MIME;
}

/** Local name of a drive item: a native Google file (Docs/Sheets/Slides, with no
 *  extension on the drive) is a link note `<name>.md` in the vault. */
export function localName(driveName: string, mimeType: string): string {
  return isGoogleNative(mimeType) ? `${driveName}.md` : driveName;
}

/** encodeURIComponent does not escape the apostrophe → encode it explicitly. */
function q(query: string): string {
  return encodeURIComponent(query).replace(/'/g, '%27');
}

export class DriveClient {
  constructor(
    private http: HttpFn,
    private token: () => Promise<string>,
    private rootId = 'root',
  ) {}

  private async headers(): Promise<Record<string, string>> {
    return { Authorization: `Bearer ${await this.token()}` };
  }

  async children(folderId: string): Promise<DriveMeta[]> {
    const fields = 'nextPageToken,files(id,name,mimeType,modifiedTime,md5Checksum,headRevisionId,size)';
    const out: DriveMeta[] = [];
    let pageToken: string | undefined;
    do {
      const url =
        `${API}/files?q=${q(`'${folderId}' in parents and trashed=false`)}` +
        `&fields=${encodeURIComponent(fields)}&pageSize=1000` +
        (pageToken ? `&pageToken=${pageToken}` : '');
      const res = await this.http({ url, headers: await this.headers() });
      if (res.status !== 200) throw new Error(`Drive children ${res.status}: ${res.text}`);
      const j = res.json<{ nextPageToken?: string; files?: DriveMeta[] }>();
      out.push(...(j.files ?? []));
      pageToken = j.nextPageToken;
    } while (pageToken);
    return out;
  }

  get root(): string {
    return this.rootId;
  }

  /** Connected Google account (email shown in the panel). */
  async aboutUser(): Promise<{ email?: string; name?: string }> {
    const res = await this.http({
      url: `${API}/about?fields=${encodeURIComponent('user(emailAddress,displayName)')}`,
      headers: await this.headers(),
    });
    if (res.status !== 200) throw new Error(`Drive about ${res.status}: ${res.text}`);
    const j = res.json<{ user?: { emailAddress?: string; displayName?: string } }>();
    return { email: j.user?.emailAddress, name: j.user?.displayName };
  }

  /** Start token for the Changes API: a "now" reference point (no
   *  earlier change). Obtain it once, then advance it via listChanges. */
  /** REAL id of the Drive root folder (the "root" alias does not match the `parents`
   *  returned by the API, which give the real id) — needed to map a parent = root. */
  async getRootFolderId(): Promise<string> {
    const res = await this.http({ url: `${API}/files/root?fields=id`, headers: await this.headers() });
    if (res.status !== 200) throw new Error(`Drive root id ${res.status}: ${res.text}`);
    return res.json<{ id: string }>().id;
  }

  async getStartPageToken(): Promise<string> {
    const res = await this.http({ url: `${API}/changes/startPageToken`, headers: await this.headers() });
    if (res.status !== 200) throw new Error(`Drive startPageToken ${res.status}: ${res.text}`);
    return res.json<{ startPageToken: string }>().startPageToken;
  }

  /** Lists Drive changes since `pageToken` (efficient: one call = everything that has
   *  changed). Paginate via `nextPageToken`; when `newStartPageToken` appears, it is the
   *  token to keep. Each change carries fileId + (if not removed) the name and the
   *  CURRENT parents of the file → allows detecting renames/moves. */
  async listChanges(pageToken: string): Promise<{
    changes: { fileId: string; removed: boolean; name?: string; parents?: string[]; mimeType?: string }[];
    newStartPageToken?: string;
    nextPageToken?: string;
  }> {
    const fields = 'newStartPageToken,nextPageToken,changes(fileId,removed,file(name,parents,trashed,mimeType))';
    const url =
      `${API}/changes?pageToken=${encodeURIComponent(pageToken)}` +
      `&pageSize=200&fields=${encodeURIComponent(fields)}`;
    const res = await this.http({ url, headers: await this.headers() });
    if (res.status !== 200) throw new Error(`Drive changes ${res.status}: ${res.text}`);
    const j = res.json<{
      changes?: {
        fileId: string;
        removed?: boolean;
        file?: { name?: string; parents?: string[]; trashed?: boolean; mimeType?: string };
      }[];
      newStartPageToken?: string;
      nextPageToken?: string;
    }>();
    const changes = (j.changes ?? []).map((c) => ({
      fileId: c.fileId,
      removed: Boolean(c.removed || c.file?.trashed),
      name: c.file?.name,
      parents: c.file?.parents,
      mimeType: c.file?.mimeType,
    }));
    return { changes, newStartPageToken: j.newStartPageToken, nextPageToken: j.nextPageToken };
  }

  async readText(fileId: string): Promise<string> {
    const res = await this.http({ url: `${API}/files/${fileId}?alt=media`, headers: await this.headers() });
    if (res.status !== 200) throw new Error(`Drive readText ${res.status}`);
    return res.text;
  }

  async readBinary(fileId: string): Promise<ArrayBuffer> {
    const res = await this.http({ url: `${API}/files/${fileId}?alt=media`, headers: await this.headers() });
    if (res.status !== 200 || !res.arrayBuffer) throw new Error(`Drive readBinary ${res.status}`);
    return res.arrayBuffer;
  }

  async subtree(folderId: string, parentPath = '', token?: CancelToken): Promise<DriveNode[]> {
    const nodes: DriveNode[] = [];
    const walk = async (fid: string, prefix: string): Promise<void> => {
      token?.throwIfCancelled();
      for (const it of await this.children(fid)) {
        token?.throwIfCancelled();
        const path = prefix ? `${prefix}/${it.name}` : it.name;
        const folder = isFolder(it.mimeType);
        nodes.push({ ...it, path, isFolder: folder });
        if (folder) await walk(it.id, path);
      }
    };
    await walk(folderId, parentPath);
    return nodes;
  }

  async listTree(): Promise<DriveNode[]> {
    return this.subtree(this.rootId, '');
  }

  async updateText(fileId: string, content: string): Promise<string | undefined> {
    const res = await this.http({
      url: `${UPLOAD}/files/${fileId}?uploadType=media&fields=headRevisionId`,
      method: 'PATCH',
      headers: { ...(await this.headers()), 'Content-Type': 'text/plain; charset=UTF-8' },
      body: content,
    });
    if (res.status !== 200) throw new Error(`Drive updateText ${res.status}: ${res.text}`);
    return res.json<{ headRevisionId?: string }>().headRevisionId;
  }

  /** Replaces the content of a binary file, byte for byte. */
  async updateBinary(fileId: string, data: ArrayBuffer, mimeType: string): Promise<{ headRevisionId?: string; md5Checksum?: string }> {
    const res = await this.http({
      url: `${UPLOAD}/files/${fileId}?uploadType=media&fields=headRevisionId,md5Checksum`,
      method: 'PATCH',
      headers: { ...(await this.headers()), 'Content-Type': mimeType || 'application/octet-stream' },
      body: data,
    });
    if (res.status !== 200) throw new Error(`Drive updateBinary ${res.status}: ${res.text}`);
    return res.json<{ headRevisionId?: string; md5Checksum?: string }>();
  }

  async getRevision(fileId: string): Promise<{ headRevisionId?: string; modifiedTime?: string; md5Checksum?: string }> {
    const res = await this.http({
      url: `${API}/files/${fileId}?fields=headRevisionId,modifiedTime,md5Checksum`,
      headers: await this.headers(),
    });
    if (res.status !== 200) throw new Error(`Drive getRevision ${res.status}`);
    return res.json<{ headRevisionId?: string; modifiedTime?: string; md5Checksum?: string }>();
  }

  async createFile(parentId: string, name: string, content: string): Promise<{ id: string; headRevisionId?: string }> {
    const boundary = 'gdrive-fod-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    const meta = JSON.stringify({ name, parents: [parentId] });
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
      `--${boundary}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${content}\r\n--${boundary}--`;
    const res = await this.http({
      url: `${UPLOAD}/files?uploadType=multipart&fields=id,headRevisionId`,
      method: 'POST',
      headers: { ...(await this.headers()), 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    if (res.status !== 200) throw new Error(`Drive createFile ${res.status}: ${res.text}`);
    const j = res.json<{ id: string; headRevisionId?: string }>();
    return { id: j.id, headRevisionId: j.headRevisionId };
  }

  async createBinaryFile(
    parentId: string,
    name: string,
    data: ArrayBuffer,
    mimeType: string,
  ): Promise<{ id: string; headRevisionId?: string; md5Checksum?: string }> {
    const boundary = 'gdrive-fod-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    const meta = JSON.stringify({ name, parents: [parentId] });
    const encoder = new TextEncoder();
    const preamble = encoder.encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n` +
        `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    );
    const epilogue = encoder.encode(`\r\n--${boundary}--`);
    const body = new Uint8Array(preamble.length + data.byteLength + epilogue.length);
    body.set(preamble, 0);
    body.set(new Uint8Array(data), preamble.length);
    body.set(epilogue, preamble.length + data.byteLength);
    const res = await this.http({
      url: `${UPLOAD}/files?uploadType=multipart&fields=id,headRevisionId,md5Checksum`,
      method: 'POST',
      headers: { ...(await this.headers()), 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: body.buffer,
    });
    if (res.status !== 200) throw new Error(`Drive createBinaryFile ${res.status}: ${res.text}`);
    const j = res.json<{ id: string; headRevisionId?: string; md5Checksum?: string }>();
    return { id: j.id, headRevisionId: j.headRevisionId, md5Checksum: j.md5Checksum };
  }

  async createDriveFolder(parentId: string, name: string): Promise<{ id: string }> {
    const res = await this.http({
      url: `${API}/files?fields=id`,
      method: 'POST',
      headers: { ...(await this.headers()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, parents: [parentId], mimeType: 'application/vnd.google-apps.folder' }),
    });
    if (res.status !== 200) throw new Error(`Drive createDriveFolder ${res.status}: ${res.text}`);
    return { id: res.json<{ id: string }>().id };
  }

  /** Files (not folders, not trashed) named one of `names`, anywhere in the drive, by
   *  batches of 30 names per query. */
  async findByNames(names: string[]): Promise<Array<DriveMeta & { parents: string[] }>> {
    const fields = 'nextPageToken,files(id,name,mimeType,parents,md5Checksum,headRevisionId,modifiedTime,size)';
    const esc = (n: string) => n.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const out: Array<DriveMeta & { parents: string[] }> = [];
    for (let i = 0; i < names.length; i += 30) {
      const ors = names.slice(i, i + 30).map((n) => `name = '${esc(n)}'`).join(' or ');
      let pageToken: string | undefined;
      do {
        const url =
          `${API}/files?q=${q(`(${ors}) and trashed=false and mimeType != '${FOLDER_MIME}'`)}` +
          `&fields=${encodeURIComponent(fields)}&pageSize=1000` +
          (pageToken ? `&pageToken=${pageToken}` : '');
        const res = await this.http({ url, headers: await this.headers() });
        if (res.status !== 200) throw new Error(`Drive findByNames ${res.status}: ${res.text}`);
        const j = res.json<{ files?: Array<DriveMeta & { parents?: string[] }>; nextPageToken?: string }>();
        for (const f of j.files ?? []) out.push({ ...f, parents: f.parents ?? [] });
        pageToken = j.nextPageToken;
      } while (pageToken);
    }
    return out;
  }

  /** Current state of an item: absent (permanently deleted or inaccessible), in the
   *  trash, or present with its parents. */
  async fileStatus(fileId: string): Promise<{ gone: true } | { gone: false; parents: string[]; name?: string }> {
    const res = await this.http({ url: `${API}/files/${fileId}?fields=trashed,parents,name`, headers: await this.headers() });
    if (res.status === 404) return { gone: true };
    if (res.status !== 200) throw new Error(`Drive fileStatus ${res.status}: ${res.text}`);
    const j = res.json<{ trashed?: boolean; parents?: string[]; name?: string }>();
    return j.trashed ? { gone: true } : { gone: false, parents: j.parents ?? [], name: j.name };
  }

  /** Moves a file or folder to the Drive trash (recoverable for 30 days), never a
   *  permanent deletion. Already gone (404): nothing to do. */
  async trashFile(fileId: string): Promise<void> {
    const res = await this.http({
      url: `${API}/files/${fileId}?fields=id`,
      method: 'PATCH',
      headers: { ...(await this.headers()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    });
    if (res.status !== 200 && res.status !== 404) throw new Error(`Drive trashFile ${res.status}: ${res.text}`);
  }

  /** Moves and/or renames a Drive file/folder: attaches it to `addParentId`
   *  (removing its current parents) and updates its name. On Drive, moving a
   *  folder moves all its content (the children keep this folder as their parent). */
  async moveFile(fileId: string, opts: { name?: string; addParentId: string }): Promise<void> {
    const cur = await this.http({ url: `${API}/files/${fileId}?fields=parents`, headers: await this.headers() });
    if (cur.status !== 200) throw new Error(`Drive moveFile(get parents) ${cur.status}: ${cur.text}`);
    const parents = cur.json<{ parents?: string[] }>().parents ?? [];
    const removeParents = parents.filter((p) => p !== opts.addParentId);
    let url = `${API}/files/${fileId}?addParents=${encodeURIComponent(opts.addParentId)}&fields=id`;
    if (removeParents.length) url += `&removeParents=${encodeURIComponent(removeParents.join(','))}`;
    const res = await this.http({
      url,
      method: 'PATCH',
      headers: { ...(await this.headers()), 'Content-Type': 'application/json' },
      body: JSON.stringify(opts.name ? { name: opts.name } : {}),
    });
    if (res.status !== 200) throw new Error(`Drive moveFile ${res.status}: ${res.text}`);
  }
}
