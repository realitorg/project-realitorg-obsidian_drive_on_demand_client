/** Base64 of UTF-8 text, without `escape`/`unescape` (deprecated): same result as
 *  the old `btoa(unescape(encodeURIComponent(s)))`, so data already stored
 *  se relisent telles quelles. */
export function utf8ToBase64(s: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(s)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function base64ToUtf8(s: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
}
