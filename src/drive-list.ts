import type { HttpFn } from './http';

const API = 'https://www.googleapis.com/drive/v3';

export interface DriveFile { id: string; name: string; mimeType: string }

/** Direct children of the root ("root") of the user's Drive. */
export async function listRootFiles(http: HttpFn, accessToken: string): Promise<DriveFile[]> {
  // encodeURIComponent does not percent-encode the apostrophe (RFC3986 "unreserved"),
  // so force it manually for a clean query string.
  const q = encodeURIComponent(`'root' in parents and trashed=false`).replace(/'/g, '%27');
  const res = await http({
    url: `${API}/files?q=${q}&fields=files(id,name,mimeType)&pageSize=1000`,
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const j = res.json<{ files?: DriveFile[] }>();
  return j.files ?? [];
}
