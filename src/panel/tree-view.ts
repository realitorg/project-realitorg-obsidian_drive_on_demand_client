import { errorText } from '../util/error-text';
// src/panel/tree-view.ts
import { ItemView, WorkspaceLeaf, Notice, setIcon } from 'obsidian';
import { statusLine, type SyncStatusStore } from './sync-status';

/** Ce que le panneau montre et déclenche autour de la synchronisation (fourni par le plugin). */
export interface PanelStatusSource {
  store: SyncStatusStore;
  openConflicts(): void;
  repair(): void;
  reconnect(): void;
  retry(): void;
  openFile(path: string): Promise<void>;
}
import { DriveTreeModel, type TreeNode } from './tree-model';
import type { SelectiveSyncState } from './selective-sync-state';
import type { CreateManager } from './create-manager';
import { SyncEngine } from './sync-engine';
import { DriveClient, isGoogleNative } from '../drive/drive-client';
import { CancelToken, isCancelledError } from '../util/cancel-token';
import type { WorkingRootStore } from './working-root';
import { statusDot } from './status-dot';
import { SyncDetailsModal, type SyncDetailsController, type SyncStatus } from './sync-details-modal';
import { t } from '../i18n';
import { toNfc } from '../util/nfc';

export const VIEW_TYPE = 'gdrive-fod-tree';

export class DriveTreeView extends ItemView {
  private treeEl!: HTMLElement;
  private renderGeneration = 0;
  // NB : ne PAS nommer ce champ `titleEl` — c'est une propriété réservée d'ItemView/View
  // dans Obsidian (obsidian.d.ts). Un champ de classe du même nom l'écrase avec `undefined`
  // à la construction, et l'ouverture interne de la vue (`this.titleEl.setText(...)`) plante
  // → « Cannot read properties of undefined (reading 'setText') », panneau blanc.
  private panelTitleEl!: HTMLElement;
  private refreshIconEl?: HTMLElement;
  private syncing = new Set<string>();
  private cancelTokens = new Map<string, CancelToken>();
  /** Fichiers déjà traités (succès ou échec) au sein d'une sync de dossier encore en
   *  cours — leur spinner doit disparaître dès leur propre fin, sans attendre que
   *  syncing.delete(dossier) n'arrive à la toute fin de l'opération complète. */
  private doneWithinSync = new Set<string>();
  /** Progression d'une sync de dossier en cours, par chemin racine (pour l'affichage en %). */
  private syncProgress = new Map<string, { done: number; total: number }>();
  private accountEmail?: string;
  /** Fichiers en échec lors de la dernière sync, par chemin du nœud synchronisé. */
  private failures = new Map<string, string[]>();
  private details?: SyncDetailsModal;
  /** Dossiers affichés depuis un cache périmé pendant le dernier rendu (id → chemin). */
  private staleShown = new Map<string, string>();
  /** Parent sur le drive de chaque élément local-only affiché (null : parent local-only). */
  private localParents = new Map<string, string | null>();
  /** Éléments suivis mais absents du drive relu, à vérifier après le rendu. */
  private orphanCandidates = new Set<string>();
  /** Déjà vérifiés depuis le dernier rafraîchissement manuel : jamais revérifiés à chaque rendu. */
  private orphansChecked = new Set<string>();

  constructor(
    leaf: WorkspaceLeaf,
    private model: DriveTreeModel,
    private state: SelectiveSyncState,
    private engine: SyncEngine,
    private drive: DriveClient,
    private workingRoot: WorkingRootStore,
    private create: CreateManager,
    /** Éléments encore suivis mais disparus du drive (supprimés avant que le plugin ne
     *  répercute les suppressions, ou pendant qu'il était arrêté). */
    private orphans?: { isTracked(path: string): boolean; reconcile(paths: string[]): Promise<void> },
    private statusSource?: PanelStatusSource,
  ) {
    super(leaf);
  }

  private bandEl?: HTMLElement;

  /** Bandeau d'état en tête du panneau : sur mobile, seul endroit où voir la synchronisation. */
  private renderBand(): void {
    const el = this.bandEl;
    const src = this.statusSource;
    if (!el || !src) return;
    const snap = src.store.get();
    const line = statusLine(snap, Date.now());
    el.empty();
    el.className = `gdrive-fod-band is-${line.tone}`;
    const icon = el.createSpan({ cls: 'gdrive-fod-band-icon' });
    setIcon(icon, line.tone === 'ok' ? 'check-circle-2' : line.tone === 'busy' ? 'refresh-cw' : line.tone === 'warn' ? 'cloud-off' : 'alert-triangle');
    el.createSpan({ cls: 'gdrive-fod-band-text', text: line.text });
    const actions = el.createDiv({ cls: 'gdrive-fod-band-actions' });
    const chip = (label: string, cls: string, onClick: () => void, iconName?: string) => {
      const b = actions.createEl('button', { cls: `gdrive-fod-chip ${cls}` });
      if (iconName) setIcon(b.createSpan(), iconName);
      b.createSpan({ text: label });
      b.onclick = (e) => { e.stopPropagation(); onClick(); };
    };
    if (line.action === 'reconnect') chip(t('band.reconnectButton'), 'mod-cta', () => src.reconnect());
    if (line.action === 'retry') chip(t('band.retry'), '', () => src.retry());
    if (snap.conflicts > 0) chip(t('band.conflicts', { count: snap.conflicts }), 'is-warning', () => src.openConflicts(), 'git-merge');
    chip(t('band.repair'), 'is-quiet', () => src.repair(), 'wrench');
  }

  /** Toucher un fichier l'ouvre ; s'il n'est que sur le drive, il est d'abord téléchargé. */
  private async openFile(node: TreeNode): Promise<void> {
    if (!this.statusSource) return;
    const path = node.localOnly ? node.path : this.effectivePath(node);
    if (!node.localOnly && !this.state.isSynced(path)) await this.runSync(node, true);
    if (node.localOnly || this.state.isSynced(path)) await this.statusSource.openFile(path);
  }

  getViewType(): string {
    return VIEW_TYPE;
  }
  getDisplayText(): string {
    return t('panel.title');
  }
  getIcon(): string {
    return 'cloud';
  }

  async onOpen(): Promise<void> {
    // Quand Internet revient, on rafraîchit les données du panneau (l'ÉTAT de connexion,
    // lui, n'est affiché QUE dans la status bar). registerDomEvent est nettoyé auto.
    this.registerDomEvent(window, 'online', () => void this.revalidate());
    if (this.statusSource) {
      this.register(this.statusSource.store.subscribe(() => this.renderBand()));
      this.registerInterval(window.setInterval(() => this.renderBand(), 30_000)); // « il y a N min »
    }
    // Le panneau ne doit JAMAIS rester blanc silencieusement : toute erreur d'ouverture
    // est rendue visible à l'écran (message + stack), pas seulement dans la console.
    try {
      await this.renderPanel();
    } catch (e) {
      this.renderFatalError(e);
    }
  }

  private async renderPanel(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    const header = root.createDiv({ cls: 'gdrive-fod-header' });
    // Titre + arbre créés EN PREMIER → toujours visibles, même si la décoration du
    // header (icône rafraîchir / dossier) venait à échouer. Le panneau ne peut plus être blanc.
    this.panelTitleEl = header.createSpan({ cls: 'gdrive-fod-title is-clickable' });
    this.updateTitle();
    this.bandEl = root.createDiv({ cls: 'gdrive-fod-band' });
    this.renderBand();
    this.treeEl = root.createDiv({ cls: 'gdrive-fod-tree' });
    // Décoration isolée : icônes du header = un « plus », jamais un point de blocage.
    try {
      const refreshIcon = header.createSpan({ cls: 'gdrive-fod-refresh-icon' });
      header.prepend(refreshIcon); // à gauche du titre
      setIcon(refreshIcon, 'refresh-cw');
      refreshIcon.setAttr('aria-label', t('panel.refreshButton'));
      refreshIcon.setAttr('role', 'button');
      refreshIcon.onclick = () => void this.refresh();
      this.refreshIconEl = refreshIcon;
    } catch (e) {
      console.error('[gdrive-fod] décoration du header échouée (non bloquant)', e);
    }
    void this.loadAccountEmail();
    await this.render();          // affichage instantané (cache si disponible)
    void this.revalidate();       // en arrière-plan : rafraîchit la racine si en ligne
  }

  /** Revalidation silencieuse (sans spinner) de l'arbre : rafraîchit les données quand
   *  c'est possible ; en cas d'échec réseau, le cache reste affiché (le modèle gère le
   *  repli hors-ligne). L'ÉTAT de connexion est affiché uniquement dans la status bar.
   *  Invalide TOUT le cache (pas seulement la racine) : le rendu ne redescend que dans
   *  les dossiers dépliés, donc le coût réel est d'un appel Drive par dossier ouvert. */
  /** Des changements sont arrivés de Drive (renommage, déplacement, ajout, suppression). */
  onRemoteChanges(): Promise<void> {
    return this.revalidate();
  }

  private async revalidate(): Promise<void> {
    if (!this.treeEl) return; // vue pas encore rendue (ex. événement réseau très tôt)
    this.model.invalidateAll();
    await this.render();
  }

  /** Titre du header : nom du dossier de travail si défini, sinon l'email du compte
   *  (dès qu'il est connu), sinon le libellé générique. */
  private updateTitle(): void {
    if (!this.panelTitleEl) return;
    const wr = this.workingRoot.get();
    if (wr) this.panelTitleEl.setText('📁 ' + wr.name);
    else this.panelTitleEl.setText(this.accountEmail ?? t('panel.title'));
  }

  /** Le dossier de travail a changé (depuis les réglages) : recharge l'arbre et le titre.
   *  La sélection elle-même vit dans les réglages du plugin, pas dans ce panneau. */
  async onWorkingRootChanged(): Promise<void> {
    this.model.invalidate(this.workingRoot.rootId());
    this.updateTitle();
    await this.render();
  }

  /** Dernier rempart : affiche l'erreur d'ouverture directement dans le panneau
   *  (au lieu d'un blanc muet), pour qu'elle soit lisible sans ouvrir la console. */
  private renderFatalError(e: unknown): void {
    console.error('[gdrive-fod] onOpen a échoué', e);
    try {
      const root = this.contentEl;
      root.empty();
      const box = root.createDiv({ cls: 'gdrive-fod-fatal' });
      box.createDiv({ text: '⚠ Drive on Demand — ' + t('panel.error', { error: '' }) });
      const pre = box.createEl('pre');
      pre.setText(e instanceof Error ? (e.stack ?? e.message) : String(e));
    } catch (inner) {
      console.error('[gdrive-fod] échec du rendu de l erreur', inner, e);
    }
  }

  /** Affiche l email du compte Google connecté à la place de « Google Drive » dès
   *  qu'il est connu — best-effort, ne bloque jamais l'ouverture du panneau (pas
   *  encore connecté, token expiré, etc. → le titre générique reste affiché). */
  private async loadAccountEmail(): Promise<void> {
    try {
      const { email } = await this.drive.aboutUser();
      if (email) {
        this.accountEmail = email;
        this.updateTitle(); // n'écrase pas un nom de dossier de travail (cf. updateTitle)
      }
    } catch {
      // pas connecté / erreur réseau : garder le titre générique, non bloquant
    }
  }

  /** Construit l'arbre hors du DOM puis remplace le contenu d'un seul coup : vider
   *  `treeEl` avant un rendu asynchrone ramenait le scroll en haut à chaque fichier
   *  synchronisé. Seul le rendu le plus récent est appliqué (une sync de dossier en
   *  lance un par fichier, sans les attendre). */
  /** Enfants à afficher tout de suite : le cache s'il existe (même périmé, relu ensuite en
   *  arrière-plan), sinon lecture Drive. Attendre Drive avant chaque rendu rendait le
   *  dépliage lent : tous les dossiers ouverts étaient relus un par un à chaque clic. */
  private async childrenFor(folderId: string, path: string): Promise<TreeNode[]> {
    const cached = this.model.cachedChildren(folderId, path);
    if (!cached) return this.model.loadChildren(folderId, path);
    if (!this.model.isFresh(folderId)) this.staleShown.set(folderId, path);
    return cached;
  }

  /** Relit sur Drive, en parallèle, les dossiers affichés depuis un cache périmé, puis
   *  redessine une fois. */
  private async refreshStale(): Promise<void> {
    const stale = [...this.staleShown];
    this.staleShown.clear();
    if (stale.length === 0) return;
    await Promise.all(stale.map(([id, path]) => this.model.loadChildren(id, path).catch(() => undefined)));
    // Hors ligne, rien n'a été relu : ne pas redessiner, sinon on relancerait en boucle.
    if (stale.some(([id]) => this.model.isFresh(id))) await this.render();
  }

  /** `awaitFresh` : attendre aussi la relecture Drive des dossiers affichés (bouton
   *  rafraîchir, dont l'icône tourne jusqu'au bout). */
  private async render(awaitFresh = false): Promise<void> {
    const generation = ++this.renderGeneration;
    this.orphanCandidates.clear();
    const out = createDiv();
    try {
      const rootId = this.workingRoot.rootId();
      const rootNodes = await this.childrenFor(rootId, '');
      for (const n of rootNodes) await this.renderNode(out, n, 0, rootId);
    } catch (e) {
      out.empty();
      if (String(e).includes('NEED_INTERACTIVE_AUTH')) {
        out.createDiv({ text: t('panel.notConnected') });
      } else {
        out.createDiv({ text: t('panel.error', { error: errorText(e) }) });
      }
    }
    if (generation !== this.renderGeneration) return;
    this.treeEl.replaceChildren(...Array.from(out.childNodes));
    this.details?.refresh();
    void this.checkOrphans();
    if (awaitFresh) await this.refreshStale();
    else void this.refreshStale();
  }

  private async refresh(): Promise<void> {
    // refreshIconEl peut être absent si la décoration du header a échoué (cf. renderPanel).
    this.refreshIconEl?.addClass('is-spinning');
    this.orphansChecked.clear();
    try {
      this.model.invalidateAll();
      await this.render(true);
    } finally {
      this.refreshIconEl?.removeClass('is-spinning');
    }
  }

  /** Chemin local réellement suivi par le state/index pour ce nœud — les fichiers Google
   *  natifs (Docs/Sheets/Slides) sont matérialisés sous `<path>.md` (voir SyncEngine). */
  private effectivePath(node: TreeNode): string {
    return !node.isFolder && node.meta && isGoogleNative(node.meta.mimeType)
      ? SyncEngine.googleNativeLocalPath(node.path)
      : node.path;
  }

  /** Le nœud syncing (lui-même ou un ancêtre dont la sync est en cours) dont dépend `path`,
   *  ou undefined si rien n'est en cours. Un dossier en cours de sync/désync met en spinner
   *  tout son sous-arbre affiché (chargé ou pas encore chargé au moment du clic), jusqu'à ce
   *  que l'opération complète — fichier ou dossier — se termine. */
  private syncingAncestor(path: string): string | undefined {
    if (this.doneWithinSync.has(path)) return undefined; // déjà traité individuellement
    if (this.syncing.has(path)) return path;
    for (const s of this.syncing) {
      if (path.startsWith(s + '/')) return s;
    }
    return undefined;
  }

  /** Aligne l'état du dossier sur son contenu réel, d'après le cache seul (aucun appel
   *  réseau) : oublie ce qui n'existe plus ni sur Drive ni en local, puis marque « plein »
   *  un dossier dont tout le contenu est synchronisé. Seule la sync d'un dossier le marquait
   *  plein : coché enfant par enfant, ou vidé ailleurs, il restait « partiel ». */
  private async reconcile(folder: TreeNode): Promise<void> {
    if (this.syncingAncestor(folder.path)) return;
    const children = this.model.cachedChildren(folder.id, folder.path);
    if (children && this.model.isFresh(folder.id)) {
      const names = new Set<string>();
      for (const c of children) {
        names.add(toNfc(c.name));
        names.add(toNfc(this.effectivePath(c).split('/').pop() ?? c.name));
      }
      await this.state.pruneMissingChildren(folder.path, names);
    }
    if (this.state.folderState(folder.path) === 'partial' && this.allChildrenSynced(folder)) {
      await this.state.setFolderFull(folder.path, [], [], true);
    }
  }

  /** Tout le contenu Drive du dossier est-il synchronisé, d'après le cache seul ? */
  private allChildrenSynced(folder: TreeNode): boolean {
    const children = this.model.cachedChildren(folder.id, folder.path)?.filter((c) => !c.localOnly);
    if (!children || children.length === 0) return false;
    return children.every((c) =>
      c.isFolder
        ? this.state.folderState(c.path) === 'checked' || this.allChildrenSynced(c)
        : this.state.isSynced(this.effectivePath(c)),
    );
  }

  private async checkOrphans(): Promise<void> {
    const paths = [...this.orphanCandidates].filter((p) => !this.orphansChecked.has(p));
    if (!this.orphans || paths.length === 0) return;
    for (const p of paths) this.orphansChecked.add(p);
    try {
      await this.orphans.reconcile(paths); // prévient le panneau s'il a changé quelque chose
    } catch (e) {
      console.error('[gdrive-fod] vérification des éléments disparus du drive', e);
    }
  }

  private async upload(node: TreeNode): Promise<void> {
    const parentDriveId = this.localParents.get(node.path);
    if (!parentDriveId || this.syncing.has(node.path)) return;
    this.syncing.add(node.path);
    await this.render();
    try {
      await this.create.uploadLocal(node.path, node.isFolder, parentDriveId);
      this.model.invalidate(parentDriveId); // l'élément est maintenant sur le drive
    } catch (err) {
      new Notice(t('panel.errorSync', { error: String(err) }));
    } finally {
      this.syncing.delete(node.path);
      await this.render();
    }
  }

  private status(node: TreeNode): SyncStatus {
    const failed = this.failures.get(node.path) ?? [];
    if (this.syncingAncestor(node.path)) return { kind: 'syncing', progress: this.syncProgress.get(node.path), failed };
    if (node.localOnly) return { kind: 'local', failed };
    const st = node.isFolder ? this.state.folderState(node.path) : this.state.fileState(this.effectivePath(node));
    return { kind: st === 'checked' ? 'offline' : st === 'partial' ? 'partial' : 'online', failed };
  }

  /** Rend `node` disponible hors ligne (`on`) ou libère sa copie locale (jamais sur Drive). */
  private async runSync(node: TreeNode, on: boolean): Promise<void> {
    if (this.syncing.has(node.path)) return;
    const token = new CancelToken();
    this.cancelTokens.set(node.path, token);
    this.syncing.add(node.path);
    this.failures.delete(node.path);
    await this.render();
    const thisRunDone: string[] = [];
    try {
      if (!node.isFolder) {
        if (on) await this.engine.syncFile(node, token);
        else await this.engine.unsyncFile(this.effectivePath(node), token);
      } else if (on) {
        const plan = await this.engine.planFolderSync(node, token);
        const total = plan.filter((n) => !n.isFolder).length;
        this.syncProgress.set(node.path, { done: 0, total });
        const result = await this.engine.applyFolderSync(node, plan, token, (path) => {
          thisRunDone.push(path);
          this.doneWithinSync.add(path);
          const p = this.syncProgress.get(node.path);
          if (p) p.done++;
          void this.render();
        });
        if (result.failed.length > 0) {
          this.failures.set(node.path, result.failed);
          new Notice(t('panel.someFilesFailed', { count: result.failed.length }));
        }
      } else {
        await this.engine.unsyncFolder(node, token);
      }
    } catch (err) {
      if (!isCancelledError(err)) new Notice(t('panel.errorSync', { error: String(err) }));
    } finally {
      this.cancelTokens.delete(node.path);
      this.syncing.delete(node.path);
      this.syncProgress.delete(node.path);
      for (const p of thisRunDone) this.doneWithinSync.delete(p);
      await this.render();
    }
  }

  private openDetails(node: TreeNode): void {
    if (this.details?.node.path === node.path) return;
    this.details?.close();
    const ctl: SyncDetailsController = {
      status: (n) => this.status(n),
      makeOffline: (n) => void this.runSync(n, true),
      freeUp: (n) => void this.runSync(n, false),
      canUpload: (n) => Boolean(this.localParents.get(n.path)),
      upload: (n) => void this.upload(n),
      cancel: (n) => {
        const active = this.syncingAncestor(n.path);
        if (active) this.cancelTokens.get(active)?.cancel();
      },
    };
    const modal = new SyncDetailsModal(this.app, node, ctl, () => {
      if (this.details === modal) this.details = undefined;
    });
    this.details = modal;
    modal.open();
  }

  /** Clic droit (ordinateur) ou appui long (mobile) sur une ligne → détails. L'appui long
   *  annule le toucher qui suit, pour ne pas aussi déplier le dossier. */
  private bindDetails(row: HTMLElement, node: TreeNode): void {
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.openDetails(node);
    });
    let timer: number | undefined;
    let fired = false;
    let x = 0;
    let y = 0;
    const cancel = () => window.clearTimeout(timer);
    row.addEventListener('touchstart', (e) => {
      fired = false;
      x = e.touches[0].clientX;
      y = e.touches[0].clientY;
      timer = window.setTimeout(() => {
        fired = true;
        this.openDetails(node);
      }, 500);
    }, { passive: true });
    row.addEventListener('touchmove', (e) => {
      if (Math.hypot(e.touches[0].clientX - x, e.touches[0].clientY - y) > 10) cancel();
    }, { passive: true });
    row.addEventListener('touchend', (e) => {
      cancel();
      if (fired) e.preventDefault();
    });
    row.addEventListener('touchcancel', cancel);
  }

  /** `parentDriveId` = id Drive RÉEL du dossier parent (pour téléverser un enfant local-only),
   *  ou null si le parent est lui-même local-only (pas encore sur Drive). */
  private async renderNode(out: HTMLElement, node: TreeNode, depth: number, parentDriveId: string | null): Promise<void> {
    if (node.localOnly) return this.renderLocalOnlyNode(out, node, depth, parentDriveId);

    const row = out.createDiv({ cls: 'gdrive-fod-row' });
    row.style.paddingLeft = `${depth * 16}px`;

    if (node.isFolder) await this.reconcile(node);
    const status = this.status(node);
    if (status.kind === 'syncing') {
      row.createSpan({ cls: 'gdrive-fod-spinner' });
      // pourcentage sur la ligne qui porte la sync (pas sur tout le sous-arbre)
      const prog = status.progress;
      if (prog && prog.total > 0) {
        row.createSpan({ cls: 'gdrive-fod-progress', text: `${Math.round((prog.done / prog.total) * 100)} %` });
      }
    } else {
      // Témoin d'état seul : on (dé)synchronise depuis les détails (appui long, clic droit).
      row.appendChild(statusDot(status.kind));
    }

    const icon = row.createSpan({ cls: 'gdrive-fod-icon' });
    setIcon(icon, node.isFolder ? (this.model.isExpanded(node.path) ? 'chevron-down' : 'chevron-right') : 'file');
    row.createSpan({ cls: 'gdrive-fod-name', text: ' ' + node.name });

    // Icône d'état, seulement quand il faut agir : échec, ou annuler une sync en cours.
    const badgeIcon = status.failed.length > 0 ? 'alert-circle' : status.kind === 'syncing' && this.syncing.has(node.path) ? 'x' : null;
    if (badgeIcon) {
      const badge = row.createSpan({ cls: `gdrive-fod-badge${status.failed.length > 0 ? ' is-error' : ''}` });
      setIcon(badge, badgeIcon);
      badge.setAttr('role', 'button');
      const cancels = badgeIcon === 'x';
      badge.setAttr('aria-label', cancels ? t('details.cancel') : t('details.open'));
      badge.onclick = (e) => {
        e.stopPropagation();
        if (cancels) {
          const active = this.syncingAncestor(node.path);
          if (active) this.cancelTokens.get(active)?.cancel();
        } else {
          this.openDetails(node);
        }
      };
    }
    this.bindDetails(row, node);
    if (!node.isFolder) row.onclick = () => void this.openFile(node);

    if (node.isFolder) {
      row.onclick = () => {
        this.model.toggle(node.path);
        setIcon(icon, this.model.isExpanded(node.path) ? 'chevron-down' : 'chevron-right');
        void this.render();
      };
      if (this.model.isExpanded(node.path)) {
        const children = await this.childrenFor(node.id, node.path);
        for (const c of children) await this.renderNode(out, c, depth + 1, node.id); // parent Drive réel
      }
    }
  }

  /** Nœud « local-only » : existe en local, pas sur le drive → grisé ; l'envoi se fait depuis
   *  les détails, seulement si le parent est un vrai dossier du drive (parentDriveId non null). */
  private async renderLocalOnlyNode(out: HTMLElement, node: TreeNode, depth: number, parentDriveId: string | null): Promise<void> {
    const row = out.createDiv({ cls: 'gdrive-fod-row gdrive-fod-local' });
    row.style.paddingLeft = `${depth * 16}px`;

    this.localParents.set(node.path, parentDriveId);
    if (this.syncingAncestor(node.path)) row.createSpan({ cls: 'gdrive-fod-spinner' });
    else row.appendChild(statusDot('local'));
    // Suivi mais absent du drive fraîchement relu : supprimé ou déplacé ailleurs.
    if (parentDriveId && this.orphans?.isTracked(node.path) && this.model.isFresh(parentDriveId)) {
      this.orphanCandidates.add(node.path);
    }

    const icon = row.createSpan({ cls: 'gdrive-fod-icon' });
    setIcon(icon, node.isFolder ? (this.model.isExpanded(node.path) ? 'chevron-down' : 'chevron-right') : 'file');
    row.createSpan({ cls: 'gdrive-fod-name', text: ' ' + node.name });
    // Envoi en un toucher, sans passer par les détails (seulement si le parent est sur le drive).
    if (parentDriveId && !this.syncingAncestor(node.path)) {
      const up = row.createSpan({ cls: 'gdrive-fod-badge gdrive-fod-upload-btn' });
      setIcon(up, 'upload');
      up.setAttr('role', 'button');
      up.setAttr('aria-label', t('panel.uploadButton'));
      up.onclick = (e) => {
        e.stopPropagation();
        void this.upload(node);
      };
    }
    this.bindDetails(row, node);
    if (!node.isFolder) row.onclick = () => void this.openFile(node);

    if (node.isFolder) {
      row.onclick = () => {
        this.model.toggle(node.path);
        setIcon(icon, this.model.isExpanded(node.path) ? 'chevron-down' : 'chevron-right');
        void this.render();
      };
      if (this.model.isExpanded(node.path)) {
        const children = await this.model.loadChildren(node.id, node.path); // id `local:` → enfants locaux
        for (const c of children) await this.renderNode(out, c, depth + 1, null); // pas de parent Drive réel
      }
    }
  }

  async onClose(): Promise<void> {
    this.contentEl.empty();
  }
}
