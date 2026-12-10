/** Normalises a path to Unicode NFC (composed form).
 *
 *  macOS/iOS return file names in NFD (decomposed form: "é" = "e" +
 *  combining accent), whereas Google Drive — and therefore everything the plugin stores
 *  (sync state, index) — uses NFC ("é" = a single code point). Visually
 *  identical, but DIFFERENT JS strings → a comparison (Set.has, object key)
 *  fails silently (e.g. a synced file is no longer recognised on save).
 *
 *  So we normalise to NFC any path coming from an Obsidian event (modify/create/
 *  file-open) before comparing it with the stored paths (NFC). */
export function toNfc(path: string): string {
  return path.normalize('NFC');
}
