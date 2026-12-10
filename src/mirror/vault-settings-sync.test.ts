import { describe, it, expect, afterEach } from 'vitest';
import { isIgnored, setSyncVaultSettings, setConfigDir } from './tree-mirror';

// In Obsidian, the plugin reads this folder from Vault#configDir on load.
setConfigDir('.obsidian');

afterEach(() => setSyncVaultSettings(false)); // default state

describe('isIgnored — "sync vault settings" option DISABLED (default)', () => {
  it('ignores all of .obsidian (historical behavior preserved)', () => {
    expect(isIgnored('.obsidian/app.json')).toBe(true);
    expect(isIgnored('.obsidian/plugins/dataview/data.json')).toBe(true);
    expect(isIgnored('.obsidian')).toBe(true);
  });

  it('does not touch regular notes', () => {
    expect(isIgnored('notes/a.md')).toBe(false);
    expect(isIgnored('.leplan')).toBe(false); // legitimate dotfile outside .obsidian
  });
});

describe('isIgnored — option ENABLED', () => {
  it('syncs the common Obsidian settings', () => {
    setSyncVaultSettings(true);
    for (const p of [
      '.obsidian/app.json',
      '.obsidian/appearance.json',
      '.obsidian/hotkeys.json',
      '.obsidian/core-plugins.json',
      '.obsidian/community-plugins.json',
      '.obsidian/snippets/perso.css',
      '.obsidian/themes/Minimal/theme.css',
    ]) {
      expect(isIgnored(p), p).toBe(false);
    }
  });

  it('syncs the settings of OTHER plugins (data.json included)', () => {
    setSyncVaultSettings(true);
    expect(isIgnored('.obsidian/plugins/dataview/data.json')).toBe(false);
    expect(isIgnored('.obsidian/plugins/dataview/main.js')).toBe(false);
  });

  it('ALWAYS EXCLUDES our own plugin (OAuth token + anti-loop)', () => {
    setSyncVaultSettings(true);
    expect(isIgnored('.obsidian/plugins/drive-on-demand/data.json')).toBe(true);
    expect(isIgnored('.obsidian/plugins/drive-on-demand/main.js')).toBe(true);
    expect(isIgnored('.obsidian/plugins/drive-on-demand')).toBe(true);
    expect(isIgnored('.obsidian/plugins/google-drive-fod/data.json')).toBe(true); // legacy id
  });

  it('EXCLUDES device-specific layout files', () => {
    setSyncVaultSettings(true);
    expect(isIgnored('.obsidian/workspace.json')).toBe(true);
    expect(isIgnored('.obsidian/workspace-mobile.json')).toBe(true);
  });

  it('traversal protection stays a priority', () => {
    setSyncVaultSettings(true);
    expect(isIgnored('.obsidian/../../etc/passwd')).toBe(true);
    expect(isIgnored('notes/../../x')).toBe(true);
  });
});
