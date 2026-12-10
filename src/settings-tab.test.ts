import { describe, it, expect } from 'vitest';
import { DriveOnDemandSettingTab } from './settings-tab';
import { setLang } from './i18n';

// Labels expected in French, whatever the language of the test machine.
setLang('fr');

type Definition = { name: string; visible?: () => boolean; type?: string; items?: Definition[] };

/** Plugin reduced to what openTab reads. */
function fakePlugin(options: { connected?: boolean; byo?: { clientId: string; clientSecret: string } } = {}) {
  return {
    isConnected: async () => options.connected ?? false,
    accountEmail: async () => 'me@example.com',
    getByoConfig: () => options.byo ?? null,
    byoRedirectUri: () => 'https://example/callback-byo',
    getWorkingRootName: () => null,
    isAutoUpload: () => true,
    setAutoUpload: async () => {},
  };
}

async function openTab(options: Parameters<typeof fakePlugin>[0] = {}) {
  const tab = new DriveOnDemandSettingTab({} as never, fakePlugin(options) as never);
  tab.getSettingDefinitions(); // starts reading the account state
  await new Promise((r) => setTimeout(r, 0));
  return tab;
}

function visibleNames(definitions: Definition[]): string[] {
  const names: string[] = [];
  for (const d of definitions) {
    if (d.visible && !d.visible()) continue;
    if (d.type === 'group') { names.push(...visibleNames(d.items ?? [])); continue; }
    names.push(d.name);
  }
  return names;
}

describe('DriveOnDemandSettingTab.getSettingDefinitions', () => {
  it('disconnected: account and mode only', async () => {
    const tab = await openTab();
    const names = visibleNames(tab.getSettingDefinitions() as Definition[]);
    expect(names).toEqual(['Compte', 'Mode de connexion']);
  });

  it('connected: adds sync, the working folder and the vault settings', async () => {
    const tab = await openTab({ connected: true });
    const names = visibleNames(tab.getSettingDefinitions() as Definition[]);
    expect(names).toContain('Réparer la synchronisation');
    expect(names).toContain('Dossier de travail');
    expect(names).toContain('Téléverser mes réglages');
    expect(names).toContain('Tirer les réglages');
  });

  it('self-hosted mode: shows the credentials, without a save bar while nothing changes', async () => {
    const tab = await openTab({ byo: { clientId: 'ID', clientSecret: 'SECRET' } });
    const names = visibleNames(tab.getSettingDefinitions() as Definition[]);
    expect(names).toContain('Client ID');
    expect(names).toContain('Client secret');
    expect(names).not.toContain('Modifications non enregistrées');
  });

  it('allRows: rows carry a name (Obsidian settings search)', async () => {
    const tab = await openTab({ connected: true });
    const allRows = (tab.getSettingDefinitions() as Definition[]).flatMap((d) => (d.type === 'group' ? (d.items ?? []) : [d]));
    expect(allRows.every((d) => typeof d.name === 'string' && d.name.length > 0)).toBe(true);
  });
});

describe('imperative rendering (Obsidian before 1.13)', () => {
  it('display() renders without error', async () => {
    const tab = await openTab({ connected: true });
    expect(() => tab.display()).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });
});

describe('"unsaved changes" bar', () => {
  it('appears as soon as the chosen mode differs from the saved one', async () => {
    const tab = await openTab();
    (tab as unknown as { chosenMode: string }).chosenMode = 'self-hosted';
    const names = visibleNames(tab.getSettingDefinitions() as Definition[]);
    expect(names).toContain('Modifications non enregistrées');
  });
});
