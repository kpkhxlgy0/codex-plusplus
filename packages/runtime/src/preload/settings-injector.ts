/**
 * Settings injector for Codex's Settings page.
 *
 * Codex's settings can be a routed page or a modal dialog. The sidebar is a
 * grouped settings nav (Personal, Integrations, Coding, Archived) with native section headers above stacks of
 * buttons. Current builds expose a dialog or a settings nav marker. Older
 * routed pages are identified by their native sidebar labels.
 *
 * Layout we inject:
 *
 *   Personal                      (native Codex group label)
 *   [Codex's existing items group]
 *   Codex++                       (native Codex group label)
 *   ⓘ Config
 *   ☰ Tweaks
 *   ◇ Tweak Store
 *
 * Clicking Config / Tweaks / Tweak Store hides Codex's content panel children and renders
 * our own `main-surface` panel in their place. Clicking any of Codex's
 * sidebar items restores the original view.
 */

import { ipcRenderer } from "electron";
import type {
  SettingsSection,
  SettingsPage,
  SettingsHandle,
  TweakManifest,
} from "@codex-plusplus/sdk";
import {
  buildTweakPublishIssueUrl,
  type TweakStoreEntry,
  type TweakStorePublishSubmission,
} from "../tweak-store";
import {
  codexPpControlLabel,
  codexPpSettingsLabelsFrom,
  codexPpSettingsLabelScore,
  compactSettingsText,
  hasNativeSettingsSectionHeaders,
  isCodexPpSettingsLabelSet,
  isForbiddenSettingsSidebarSurface,
  isSettingsSidebarCandidate,
} from "./settings-dom-heuristics";
import {
  configIconSvg,
  defaultPageIconSvg,
  refreshIconSvg,
  storeIconSvg,
  tweaksIconSvg,
} from "./settings-icons";
import { appendSvgHtml, svgElement } from "./settings-svg";

const CODEX_PLUSPLUS_RELEASES_URL = "https://github.com/kpkhxlgy0/codex-plusplus/releases";

// Mirrors the runtime's main-side ListedTweak shape (kept in sync manually).
interface ListedTweak {
  manifest: TweakManifest;
  entry: string;
  dir: string;
  entryExists: boolean;
  enabled: boolean;
  update: TweakUpdateCheck | null;
}

interface TweakUpdateCheck {
  checkedAt: string;
  repo: string;
  currentVersion: string;
  latestVersion: string | null;
  latestTag: string | null;
  releaseUrl: string | null;
  updateAvailable: boolean;
  error?: string;
}

interface CodexPlusPlusConfig {
  version: string;
  autoUpdate: boolean;
  updateChannel: SelfUpdateChannel;
  updateRepo: string;
  updateRef: string;
  updateCheck: CodexPlusPlusUpdateCheck | null;
  selfUpdate: SelfUpdateState | null;
  installationSource: InstallationSource;
}

interface CodexPlusPlusUpdateCheck {
  checkedAt: string;
  currentVersion: string;
  latestVersion: string | null;
  releaseUrl: string | null;
  releaseNotes: string | null;
  updateAvailable: boolean;
  error?: string;
}

type SelfUpdateChannel = "stable" | "prerelease" | "custom";
type SelfUpdateStatus = "checking" | "up-to-date" | "updated" | "failed" | "disabled";

interface SelfUpdateState {
  checkedAt: string;
  completedAt?: string;
  status: SelfUpdateStatus;
  currentVersion: string;
  latestVersion: string | null;
  targetRef: string | null;
  releaseUrl: string | null;
  repo: string;
  channel: SelfUpdateChannel;
  sourceRoot: string;
  installationSource?: InstallationSource;
  error?: string;
}

interface InstallationSource {
  kind: "github-source" | "homebrew" | "local-dev" | "source-archive" | "unknown";
  label: string;
  detail: string;
}

interface WatcherHealth {
  checkedAt: string;
  status: "ok" | "warn" | "error";
  title: string;
  summary: string;
  watcher: string;
  checks: WatcherHealthCheck[];
}

interface WatcherHealthCheck {
  name: string;
  status: "ok" | "warn" | "error";
  detail: string;
}

interface TweakStoreRegistryView {
  schemaVersion: 1;
  generatedAt?: string;
  sourceUrl: string;
  fetchedAt: string;
  entries: TweakStoreEntryView[];
}

interface TweakStoreEntryView extends TweakStoreEntry {
  installed: {
    version: string;
    enabled: boolean;
  } | null;
  platform?: {
    current: string;
    supported: string[] | null;
    compatible: boolean;
    reason: string | null;
  };
  runtime?: {
    current: string;
    required: string | null;
    compatible: boolean;
    reason: string | null;
  };
}

/**
 * A tweak-registered page. We carry the owning tweak's manifest so we can
 * resolve relative iconUrls and show authorship in the page header.
 */
interface RegisteredPage {
  /** Fully-qualified id: `<tweakId>:<pageId>`. */
  id: string;
  tweakId: string;
  manifest: TweakManifest;
  page: SettingsPage;
  /** Per-page DOM teardown returned by `page.render`, if any. */
  teardown?: (() => void) | null;
  /** The injected sidebar button (so we can update its active state). */
  navButton?: HTMLButtonElement | null;
}

/** What page is currently selected in our injected nav. */
type ActivePage =
  | { kind: "config" }
  | { kind: "store" }
  | { kind: "tweaks" }
  | { kind: "registered"; id: string };

interface NativeNavSelection {
  ariaCurrent: string | null;
  classSnapshots: Map<Element, Set<string>>;
}

const NATIVE_SELECTION_CLASSES = [
  "bg-primary-ghost-hover",
  "hover:bg-primary-ghost-hover",
  "data-[state=open]:bg-primary-ghost-hover",
  "bg-token-list-hover-background",
  "hover:bg-token-list-hover-background",
  "text-emphasis",
  "text-default",
  "text-token-list-active-selection-foreground",
  "text-token-foreground",
  "text-codex-icon-active",
  "text-token-list-active-selection-icon-foreground",
] as const;

interface InjectorState {
  sections: Map<string, SettingsSection>;
  pages: Map<string, RegisteredPage>;
  listedTweaks: ListedTweak[];
  /** Outer wrapper that holds Codex's items group + our injected groups. */
  outerWrapper: HTMLElement | null;
  /** Our "General" label for Codex's native settings group. */
  nativeNavHeader: HTMLElement | null;
  /** Our "Codex++" nav group (Config/Tweaks). */
  navGroup: HTMLElement | null;
  navButtons: { config: HTMLButtonElement; tweaks: HTMLButtonElement; store: HTMLButtonElement } | null;
  /** Sidebar update pill shown only when GitHub has a newer Codex++ release. */
  codexPlusPlusUpdateButton: HTMLButtonElement | null;
  /** Our "Tweaks" nav group (per-tweak pages). Created lazily. */
  pagesGroup: HTMLElement | null;
  pagesGroupKey: string | null;
  panelHost: HTMLElement | null;
  contentHost: HTMLElement | null;
  hiddenContent: Map<HTMLElement, string>;
  fingerprint: string | null;
  sidebarDumped: boolean;
  activePage: ActivePage | null;
  sidebarRoot: HTMLElement | null;
  sidebarRestoreHandler: ((e: Event) => void) | null;
  nativeNavSelection: Map<HTMLButtonElement, NativeNavSelection>;
  settingsSurfaceVisible: boolean;
  settingsSurfaceHideTimer: ReturnType<typeof setTimeout> | null;
  tweakStore: TweakStoreRegistryView | null;
  tweakStorePromise: Promise<TweakStoreRegistryView> | null;
  tweakStoreError: unknown;
}

const state: InjectorState = {
  sections: new Map(),
  pages: new Map(),
  listedTweaks: [],
  outerWrapper: null,
  nativeNavHeader: null,
  navGroup: null,
  navButtons: null,
  codexPlusPlusUpdateButton: null,
  pagesGroup: null,
  pagesGroupKey: null,
  panelHost: null,
  contentHost: null,
  hiddenContent: new Map(),
  fingerprint: null,
  sidebarDumped: false,
  activePage: null,
  sidebarRoot: null,
  sidebarRestoreHandler: null,
  nativeNavSelection: new Map(),
  settingsSurfaceVisible: false,
  settingsSurfaceHideTimer: null,
  tweakStore: null,
  tweakStorePromise: null,
  tweakStoreError: null,
};

let scheduledInjectFrame: number | null = null;
let lastSidebarMissingLogAt = 0;
const SETTINGS_DIALOG = '[role="dialog"].settings-dialog';
const SETTINGS_NAV = "[data-settings-nav-scroll-container]";
const SHELL_PAGE = "[data-app-shell-frame],[data-app-shell-active-page],[data-app-shell-shared-local-frame]";
const SHELL_LAYOUT = "[data-app-shell-workspace-row],[data-app-shell-workspace]";
const SHELL_SIDEBAR = "[data-app-shell-left-panel-appearance],aside.app-shell-left-panel";
let layoutObserver: MutationObserver | null = null;
let sidebarObserver: MutationObserver | null = null;
let settingsObserver: MutationObserver | null = null;
let settingsRoot: HTMLElement | null = null;
let nativeSettingsNav: HTMLElement | null = null;
let routeRetry: ReturnType<typeof setTimeout> | null = null;
let pendingRouteContent: HTMLElement | null = null;

function plog(msg: string, extra?: unknown): void {
  ipcRenderer.send(
    "codexpp:preload-log",
    "info",
    `[settings-injector] ${msg}${extra === undefined ? "" : " " + safeStringify(extra)}`,
  );
}
function safeStringify(v: unknown): string {
  try {
    return typeof v === "string" ? v : JSON.stringify(v);
  } catch {
    return String(v);
  }
}

// ───────────────────────────────────────────────────────────── public API ──

export function startSettingsInjector(): void {
  if (layoutObserver) return;
  layoutObserver = new MutationObserver(syncSettingsHosts);
  sidebarObserver = new MutationObserver(onSidebarMutations);
  syncSettingsHosts();

  window.addEventListener("popstate", onNav);
  window.addEventListener("hashchange", onNav);
  document.addEventListener("click", onDocumentClick, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "," && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
      waitForRoutedSettings();
    } else if (event.key === "Escape") {
      pendingRouteContent = null;
      cancelRouteRetry();
    }
  }, true);
  for (const m of ["pushState", "replaceState"] as const) {
    const orig = history[m];
    history[m] = function (this: History, ...args: Parameters<typeof orig>) {
      const r = orig.apply(this, args);
      window.dispatchEvent(new Event(`codexpp-${m}`));
      return r;
    } as typeof orig;
    window.addEventListener(`codexpp-${m}`, onNav);
  }

  if (settingsRoot) return;
  // A restored full-screen Settings view may use an internal memory router.
  const mountedNav = findMountedSettingsNav(document);
  if (mountedNav) observeRoutedSidebar(mountedNav);
  else if (isSettingsPath(currentPath())) waitForRoutedSettings();
}

function syncSettingsHosts(): void {
  if (!window.document?.body) return;
  // Codex mounts dialogs in body > .contents > .pointer-events-none > .isolate.
  // React can attach these layers separately. Watch only their direct children.
  const layers = ["div.contents", ".pointer-events-none", ".isolate"];
  let dialog: HTMLElement | null = null;
  layoutObserver!.disconnect();
  sidebarObserver!.disconnect();
  function visit(parent: Element, depth: number): void {
    layoutObserver!.observe(parent, { childList: true });
    for (const child of Array.from(parent.children)) {
      if (child instanceof HTMLElement && child.matches(SETTINGS_DIALOG)) dialog = child;
      else if (depth < layers.length && child.matches(layers[depth])) visit(child, depth + 1);
    }
  }
  visit(document.body, 0);
  const host = document.getElementById("root");
  const nav = host && watchShellSidebars(host);
  if (dialog) observeSettingsRoot(dialog);
  else if (nav) observeRoutedSidebar(nav);
  else if (settingsRoot && (settingsRoot.matches(SETTINGS_DIALOG) || isHiddenShellPage(nativeSettingsNav ?? settingsRoot))) {
    observeSettingsRoot(null);
    if (isSettingsPath(currentPath())) waitForRoutedSettings();
  }
}

function isHiddenShellPage(node: HTMLElement): boolean {
  for (let page = node.closest<HTMLElement>(SHELL_PAGE); page; page = page.parentElement?.closest(SHELL_PAGE) ?? null) {
    if (page.hidden || page.hasAttribute("inert") || page.style.display === "none" ||
      page.getAttribute("aria-hidden") === "true" || page.getAttribute("data-app-shell-active-page") === "false") {
      return true;
    }
  }
  return false;
}

function findMountedSettingsNav(scope: ParentNode): HTMLElement | null {
  const first = scope.querySelector<HTMLElement>(SETTINGS_NAV);
  if (!first || !isHiddenShellPage(first)) return first;
  return Array.from(scope.querySelectorAll<HTMLElement>(SETTINGS_NAV)).find(nav => !isHiddenShellPage(nav)) ?? null;
}

// Full-screen Settings uses a memory router. Frames may be swapped, retained
// while hidden, or populated asynchronously. Follow only the shell's layout
// layers and left panel, keeping the conversation subtree outside observation.
function watchShellSidebars(host: HTMLElement): HTMLElement | null {
  let nav: HTMLElement | null = null;
  function visit(layer: HTMLElement): void {
    if (layer.matches(SHELL_PAGE)) {
      layoutObserver!.observe(layer, {
        childList: true, attributeFilter: ["hidden", "inert", "style", "aria-hidden", "data-app-shell-active-page"],
      });
      if (isHiddenShellPage(layer)) return;
    } else layoutObserver!.observe(layer, { childList: true });
    for (const child of Array.from(layer.children)) {
      if (!(child instanceof HTMLElement)) continue;
      if (child.matches(SHELL_SIDEBAR)) {
        sidebarObserver!.observe(child, {
          childList: true, subtree: true, attributeFilter: ["data-settings-nav-scroll-container"],
        });
        nav ??= findMountedSettingsNav(child);
      } else if (child.matches(SHELL_PAGE) || child.matches(SHELL_LAYOUT)) visit(child);
    }
  }
  visit(host);
  return nav;
}

function onSidebarMutations(records: MutationRecord[]): void {
  if (settingsRoot?.isConnected && settingsRoot.matches(SETTINGS_DIALOG)) return;
  reconcileNativeNav();
  const pendingNav = nativeSettingsNav;
  if (pendingNav && !state.navGroup?.isConnected && records.some(record => pendingNav.contains(record.target))) {
    // Settings may populate its controls after mounting, even while rAF is paused.
    tryInject();
  }
  for (const record of records) {
    if (settingsRoot?.contains(record.target)) continue;
    const nodes = record.type === "attributes" ? [record.target] : record.addedNodes;
    for (const node of Array.from(nodes)) {
      if (!(node instanceof HTMLElement) || !node.isConnected) continue;
      const nav = node.matches(SETTINGS_NAV) ? node : node.firstElementChild && node.querySelector<HTMLElement>(SETTINGS_NAV);
      if (nav && !isHiddenShellPage(nav)) {
        observeRoutedSidebar(nav);
        return;
      }
    }
  }
}

function currentPath(): string {
  return location.hash.startsWith("#/") ? location.hash.slice(1) : location.pathname;
}

function isSettingsPath(path: string): boolean {
  return /^\/settings(?:[/?#]|$)/.test(path);
}

function onNav(): void {
  onSettingsNavigation(currentPath());
}

export function onSettingsNavigation(path: string): void {
  if (!layoutObserver || settingsRoot?.matches(SETTINGS_DIALOG)) return;
  if (isSettingsPath(path)) {
    if (settingsRoot?.isConnected) {
      pendingRouteContent = findContentArea() ?? settingsRoot;
      scheduleInject();
    } else waitForRoutedSettings();
  } else {
    pendingRouteContent = null;
    cancelRouteRetry();
    observeSettingsRoot(null);
  }
}

function cancelRouteRetry(): void {
  if (routeRetry !== null) clearTimeout(routeRetry);
  routeRetry = null;
}

function waitForRoutedSettings(): void {
  if (settingsRoot?.isConnected || routeRetry !== null) return;
  // Only an explicit open can arm retries for older, asynchronously routed pages.
  const deadline = performance.now() + 30_000;
  function probe(): void {
    routeRetry = null;
    const nav = findRoutedSidebar();
    if (nav) observeRoutedSidebar(nav);
    else if (performance.now() < deadline) routeRetry = setTimeout(probe, 500);
  }
  probe();
}

function findRoutedSidebar(): HTMLElement | null {
  const sidebar = findMountedSettingsNav(document) ??
    findSidebarItemsGroup(document, "nav,aside,[role='navigation'],.overflow-y-auto");
  if (sidebar) return sidebar;
  // Some full-screen builds use only divs in the sidebar. Restrict that fallback
  // to the columns beside the native main surface, away from conversation content.
  const main = document.querySelector('[data-app-shell-workspace-row] [data-app-shell-main-surface="default"]');
  const row = main?.closest("[data-app-shell-workspace-row]");
  if (!main || !row) return null;
  for (const column of Array.from(row.children)) {
    if (!(column instanceof HTMLElement) || column.contains(main)) continue;
    const controls = column.querySelectorAll<HTMLElement>("button,a,[role='button'],[role='link']");
    if (!isCodexPpSettingsLabelSet(Array.from(controls, codexPpControlLabel))) continue;
    const candidate = findSidebarItemsGroup(column);
    if (candidate) return candidate;
  }
  return null;
}

function observeRoutedSidebar(sidebar: HTMLElement): void {
  const dialog = sidebar.closest<HTMLElement>(SETTINGS_DIALOG);
  if (dialog) {
    observeSettingsRoot(dialog);
    return;
  }
  const nav = sidebar.closest<HTMLElement>("nav,aside,[role='navigation']") ?? sidebar;
  const row = sidebar.closest<HTMLElement>("[data-app-shell-workspace-row]") ?? nav.parentElement;
  const root = row && row !== document.body && row !== document.documentElement ? row : nav;
  observeSettingsRoot(root, sidebar.matches(SETTINGS_NAV) ? sidebar : null);
}

function reconcileNativeNav(): boolean {
  if (!nativeSettingsNav || (nativeSettingsNav.isConnected && settingsRoot?.contains(nativeSettingsNav) &&
    nativeSettingsNav.matches(SETTINGS_NAV) && !isHiddenShellPage(nativeSettingsNav))) return false;
  const replacement = settingsRoot?.isConnected && findMountedSettingsNav(settingsRoot);
  if (replacement) observeRoutedSidebar(replacement);
  else leaveRoutedRoot();
  return true;
}

function leaveRoutedRoot(): void {
  const resume = !!pendingRouteContent || isSettingsPath(currentPath());
  observeSettingsRoot(null);
  if (resume) waitForRoutedSettings();
}

function observeSettingsRoot(root: HTMLElement | null, marker: HTMLElement | null = null): void {
  cancelRouteRetry();
  if (settingsRoot === root) {
    if (marker && nativeSettingsNav !== marker) {
      nativeSettingsNav = marker;
      tryInject();
    }
    return;
  }
  pendingRouteContent = null;
  settingsObserver?.disconnect();
  settingsObserver = null;
  if (scheduledInjectFrame !== null) {
    cancelAnimationFrame(scheduledInjectFrame);
    scheduledInjectFrame = null;
  }
  if (state.settingsSurfaceHideTimer) {
    clearTimeout(state.settingsSurfaceHideTimer);
    state.settingsSurfaceHideTimer = null;
  }
  if (settingsRoot) {
    clearSettingsUi();
    setSettingsSurfaceVisible(false, "settings-closed");
  }
  settingsRoot = root;
  nativeSettingsNav = marker;
  if (!root) return;
  settingsObserver = new MutationObserver((records) => {
    if (!window.document?.body || settingsRoot !== root) return;
    if (!root.isConnected) {
      if (root.matches(SETTINGS_DIALOG)) observeSettingsRoot(null);
      else leaveRoutedRoot();
    } else if (records.some((record) => root.contains(record.target))) {
      if (reconcileNativeNav()) return;
      // Internal navigation can update the content in place instead of replacing
      // the row. A subsequent native Back then closes Settings without a URL change.
      const pending = pendingRouteContent;
      if (pending && (!pending.isConnected || records.some((record) => changedNativeContent(pending, record)))) {
        pendingRouteContent = null;
      }
      scheduleInject();
    }
  });
  settingsObserver.observe(root, { childList: true, subtree: true });
  // A routed shell can be removed together with its parent. Sibling subtrees
  // (including the conversation behind a dialog) do not need observation.
  for (let parent = root.parentElement; parent; parent = parent.parentElement) {
    settingsObserver.observe(parent, { childList: true });
  }
  state.fingerprint = null;
  tryInject();
  maybeDumpDom();
}

function changedNativeContent(content: HTMLElement, { target, addedNodes, removedNodes }: MutationRecord): boolean {
  if (!content.contains(target) || (target instanceof Element && target.closest("[data-codexpp]"))) return false;
  const native = (node: Node) => !(node instanceof Element && node.hasAttribute("data-codexpp"));
  return Array.from(addedNodes).some(native) || Array.from(removedNodes).some(native);
}

function scheduleInject(): void {
  if (scheduledInjectFrame !== null) return;
  scheduledInjectFrame = requestAnimationFrame(() => {
    scheduledInjectFrame = null;
    tryInject();
  });
}

function onDocumentClick(e: MouseEvent): void {
  const target = e.target instanceof Element ? e.target : null;
  if (!settingsRoot) {
    const entry = target?.closest<HTMLElement>("a[href], [role='menuitem']");
    if (!entry) return;
    const settingsLink = isSettingsPath(entry.getAttribute("href") ?? "");
    const settingsItem = entry.getAttribute("role") === "menuitem" &&
      /^(settings|设置)(?:…|\.\.\.)?$/i.test(compactSettingsText(entry.getAttribute("aria-label") || entry.textContent || ""));
    if (settingsLink || settingsItem) waitForRoutedSettings();
    return;
  }
  const control = target?.closest("[role='link'],button,a");
  if (!(control instanceof HTMLElement)) return;
  if (isBackToApp(control)) pendingRouteContent = null;
}

function isBackToApp(control: Element | null): boolean {
  return !!control && (control.getAttribute("href") === "/" || compactSettingsText(control.textContent || "") === "Back to app");
}

export function registerSection(section: SettingsSection): SettingsHandle {
  state.sections.set(section.id, section);
  if (state.activePage?.kind === "tweaks") rerender();
  return {
    unregister: () => {
      state.sections.delete(section.id);
      if (state.activePage?.kind === "tweaks") rerender();
    },
  };
}

export function clearSections(): void {
  state.sections.clear();
  // Drop registered pages too — they're owned by tweaks that just got
  // torn down by the host. Run any teardowns before forgetting them.
  for (const p of state.pages.values()) {
    try {
      p.teardown?.();
    } catch (e) {
      plog("page teardown failed", { id: p.id, err: String(e) });
    }
  }
  state.pages.clear();
  syncPagesGroup();
  // If we were on a registered page that no longer exists, fall back to
  // restoring Codex's view.
  if (
    state.activePage?.kind === "registered" &&
    !state.pages.has(state.activePage.id)
  ) {
    restoreCodexView();
  } else if (state.activePage?.kind === "tweaks") {
    rerender();
  }
}

/**
 * Register a tweak-owned settings page. The runtime injects a sidebar entry
 * under a "TWEAKS" group header (which appears only when at least one page
 * is registered) and routes clicks to the page's `render(root)`.
 */
export function registerPage(
  tweakId: string,
  manifest: TweakManifest,
  page: SettingsPage,
): SettingsHandle {
  const id = page.id; // already namespaced by tweak-host as `${tweakId}:${page.id}`
  const entry: RegisteredPage = { id, tweakId, manifest, page };
  state.pages.set(id, entry);
  plog("registerPage", { id, title: page.title, tweakId });
  syncPagesGroup();
  // If the user was already on this page (hot reload), re-mount its body.
  if (state.activePage?.kind === "registered" && state.activePage.id === id) {
    rerender();
  }
  return {
    unregister: () => {
      const e = state.pages.get(id);
      if (!e) return;
      try {
        e.teardown?.();
      } catch {}
      state.pages.delete(id);
      syncPagesGroup();
      if (state.activePage?.kind === "registered" && state.activePage.id === id) {
        restoreCodexView();
      }
    },
  };
}

/** Called by the tweak host after fetching the tweak list from main. */
export function setListedTweaks(list: ListedTweak[]): void {
  state.listedTweaks = list;
  if (state.activePage?.kind === "tweaks") rerender();
}

// ───────────────────────────────────────────────────────────── injection ──

function tryInject(): void {
  if (!settingsRoot) return;
  removeMisplacedSettingsGroups();

  const itemsGroup = findSidebarItemsGroup(nativeSettingsNav ?? settingsRoot);
  if (!itemsGroup) {
    // A memory-routed full-screen view can reuse its row for the chat on exit.
    if (state.settingsSurfaceVisible && !settingsRoot.matches(SETTINGS_DIALOG) &&
      !isSettingsPath(currentPath()) && !settingsRoot.querySelector(SETTINGS_NAV)) {
      leaveRoutedRoot();
      return;
    }
    clearSettingsUi();
    scheduleSettingsSurfaceHidden();
    logSidebarMissing();
    return;
  }
  lastSidebarMissingLogAt = 0;
  // Codex's native settings groups live inside the scrollable nav stack. If we
  // append outside that stack, the flex-1 scroller pushes Codex++ to the bottom
  // of the sidebar and creates a large visual gap after the last native group.
  const outer = findSidebarInjectionRoot(itemsGroup);
  if (!isSettingsSidebarCandidate(itemsGroup) || !isSettingsSidebarCandidate(outer)) {
    clearSettingsUi();
    scheduleSettingsSurfaceHidden();
    plog("rejected non-settings sidebar candidate", {
      itemsGroup: describe(itemsGroup),
      outer: describe(outer),
    });
    return;
  }
  if (state.settingsSurfaceHideTimer) {
    clearTimeout(state.settingsSurfaceHideTimer);
    state.settingsSurfaceHideTimer = null;
  }
  setSettingsSurfaceVisible(true, "sidebar-found");
  if (state.activePage && (state.sidebarRoot !== outer || state.contentHost !== findContentArea())) {
    restoreCodexView();
  }
  if (state.activePage && state.contentHost) {
    if (state.panelHost?.parentElement !== state.contentHost) {
      plog("active panel removed; restoring native settings");
      restoreCodexView();
    } else {
      hideNativeContentChildren(state.contentHost);
    }
  }
  state.sidebarRoot = outer;
  removeSettingsGroupsOutsideRoot(outer);
  syncNativeSettingsHeader(itemsGroup, outer);

  if (state.navGroup && outer.contains(state.navGroup)) {
    syncPagesGroup();
    // Codex re-renders its native sidebar buttons on its own state changes.
    // If one of our pages is active, re-strip Codex's active styling so
    // General doesn't reappear as selected.
    if (state.activePage !== null) syncCodexNativeNavActive(true);
    return;
  }

  // Sidebar was either freshly mounted (Settings just opened) or re-mounted
  // (closed and re-opened, or navigated away and back). In all of those
  // cases Codex resets to its default page (General), but our in-memory
  // `activePage` may still reference the last tweak/page the user had open
  // — which would cause that nav button to render with the active styling
  // even though Codex is showing General. Clear it so `syncPagesGroup` /
  // `setNavActive` start from a neutral state. The panelHost reference is
  // also stale (its DOM was discarded with the previous content area).
  if (state.activePage !== null || state.panelHost !== null || state.contentHost !== null) {
    plog("sidebar re-mount detected; clearing stale active state", {
      prevActive: state.activePage,
    });
    restoreCodexView();
  }

  const existingCodexPpNavGroup =
    outer.querySelector<HTMLElement>(':scope > [data-codexpp="nav-group"]') ??
    outer.querySelector<HTMLElement>('[data-codexpp="nav-group"]');

  if (existingCodexPpNavGroup) {
    state.navGroup = existingCodexPpNavGroup;
    state.codexPlusPlusUpdateButton = existingCodexPpNavGroup.querySelector<HTMLButtonElement>(
      "[data-codexpp-sidebar-update]",
    );
    state.sidebarRoot = outer;
    syncPagesGroup();
    refreshSidebarCodexPlusPlusUpdateButton();
    if (state.activePage !== null) syncCodexNativeNavActive(true);
    return;
  }

  // ── Group container ───────────────────────────────────────────────────
  const group = document.createElement("div");
  group.dataset.codexpp = "nav-group";
  group.className = "flex flex-col gap-1";

  const updateButton = sidebarUpdatePillButton();
  state.codexPlusPlusUpdateButton = updateButton;
  group.appendChild(sidebarGroupHeader("Codex++", updateButton));
  refreshSidebarCodexPlusPlusUpdateButton();

  // ── Sidebar items ────────────────────────────────────────────────────
  const configBtn = makeSidebarItem("Config", configIconSvg());
  const tweaksBtn = makeSidebarItem("Tweaks", tweaksIconSvg());
  const storeBtn = makeSidebarItem("Tweak Store", storeIconSvg());
  appendSidebarStoreUpdateBadge(storeBtn);

  configBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    activatePage({ kind: "config" });
  });
  tweaksBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    activatePage({ kind: "tweaks" });
  });
  storeBtn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    activatePage({ kind: "store" });
  });

  const items = sidebarGroupItems();
  items.appendChild(configBtn);
  items.appendChild(tweaksBtn);
  items.appendChild(storeBtn);
  group.appendChild(items);
  outer.appendChild(group);

  state.navGroup = group;
  state.navButtons = { config: configBtn, tweaks: tweaksBtn, store: storeBtn };
  if (state.tweakStore) updateStoreUpdateBadge(outdatedInstalledStoreCount(state.tweakStore.entries));
  plog("nav group injected", { outerTag: outer.tagName });
  syncPagesGroup();
}

function logSidebarMissing(): void {
  const now = Date.now();
  if (now - lastSidebarMissingLogAt < 5000) return;
  lastSidebarMissingLogAt = now;
  plog("sidebar not found");
}

function syncNativeSettingsHeader(itemsGroup: HTMLElement, outer: HTMLElement): void {
  if (state.nativeNavHeader && outer.contains(state.nativeNavHeader)) return;
  if (outer === itemsGroup) return;
  if (hasNativeSettingsSectionHeaders(outer)) return;

  const section = Array.from(outer.children).find(child => child.contains(itemsGroup));
  if (!section) return;
  const header = sidebarGroupHeader("General");
  header.dataset.codexpp = "native-nav-header";
  outer.insertBefore(header, section);
  state.nativeNavHeader = header;
}

function findSidebarInjectionRoot(itemsGroup: HTMLElement): HTMLElement {
  const ownScrollable = smallestSettingsScrollable([itemsGroup]);
  if (ownScrollable) return ownScrollable;

  const descendantScrollable = smallestSettingsScrollable(
    Array.from(itemsGroup.querySelectorAll<HTMLElement>("div,nav,aside")),
  );
  if (descendantScrollable) return descendantScrollable;

  const ancestors: HTMLElement[] = [];
  let node = itemsGroup.parentElement;
  for (let depth = 0; node && depth < 5; depth++) {
    ancestors.push(node);
    node = node.parentElement;
  }
  const ancestorScrollable = smallestSettingsScrollable(ancestors);
  if (ancestorScrollable) return ancestorScrollable;

  return itemsGroup.parentElement ?? itemsGroup;
}

function smallestSettingsScrollable(nodes: HTMLElement[]): HTMLElement | null {
  let best: HTMLElement | null = null;
  let bestArea = Number.POSITIVE_INFINITY;

  for (const node of nodes) {
    if (!node.classList.contains("overflow-y-auto")) continue;
    if (!isSettingsSidebarCandidate(node)) continue;
    const rect = node.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (area < bestArea) {
      best = node;
      bestArea = area;
    }
  }

  return best;
}

function removeSettingsGroupsOutsideRoot(root: HTMLElement): void {
  const groups = settingsRoot!.querySelectorAll<HTMLElement>(
    "[data-codexpp='nav-group'], [data-codexpp='pages-group'], [data-codexpp='native-nav-header']",
  );
  for (const group of Array.from(groups)) {
    if (group.parentElement === root) continue;
    resetCodexPpInjectedSettingsGroupState(group);
    group.remove();
  }
}

function clearSettingsUi(): void {
  const panel = state.panelHost;
  if (state.activePage || state.contentHost || state.sidebarRestoreHandler || state.nativeNavSelection.size) {
    restoreCodexView();
  }
  panel?.remove();
  state.navGroup?.remove();
  state.pagesGroup?.remove();
  state.nativeNavHeader?.remove();
  for (const page of state.pages.values()) {
    try { page.teardown?.(); }
    catch (error) { plog("page teardown failed", { id: page.id, err: String(error) }); }
    page.teardown = null;
    page.navButton = null;
  }
  for (const group of Array.from(settingsRoot!.querySelectorAll(
    "[data-codexpp='nav-group'], [data-codexpp='pages-group'], " +
    "[data-codexpp='native-nav-header'], [data-codexpp='tweaks-panel']",
  ))) group.remove();
  state.sidebarRoot = null;
  state.outerWrapper = null;
  state.nativeNavHeader = null;
  state.navGroup = null;
  state.navButtons = null;
  state.codexPlusPlusUpdateButton = null;
  state.pagesGroup = null;
  state.pagesGroupKey = null;
}

function sidebarGroupHeader(text: string, trailing?: HTMLElement): HTMLElement {
  const header = document.createElement("div");
  header.className = "flex items-center justify-between gap-2 pr-0.5 pl-2 select-none";
  const label = document.createElement("span");
  label.className = "min-w-0 flex-1 truncate text-base text-token-input-placeholder-foreground opacity-75";
  label.textContent = text;
  header.appendChild(label);
  if (trailing) {
    const trailingWrap = document.createElement("div");
    trailingWrap.className = "shrink-0";
    trailingWrap.appendChild(trailing);
    header.appendChild(trailingWrap);
  }
  return header;
}

function sidebarGroupItems(): HTMLElement {
  const items = document.createElement("div");
  items.dataset.codexpp = "group-items";
  items.className = "flex flex-col gap-px";
  return items;
}

function scheduleSettingsSurfaceHidden(): void {
  if (!state.settingsSurfaceVisible || state.settingsSurfaceHideTimer) return;
  state.settingsSurfaceHideTimer = setTimeout(() => {
    state.settingsSurfaceHideTimer = null;
    setSettingsSurfaceVisible(false, "sidebar-not-found");
  }, 1500);
}

function setSettingsSurfaceVisible(visible: boolean, reason: string): void {
  if (state.settingsSurfaceVisible === visible) return;
  state.settingsSurfaceVisible = visible;
  if (visible) warmTweakStore();
  try {
    (window as Window & { __codexppSettingsSurfaceVisible?: boolean }).__codexppSettingsSurfaceVisible = visible;
    document.documentElement.dataset.codexppSettingsSurface = visible ? "true" : "false";
    window.dispatchEvent(
      new CustomEvent("codexpp:settings-surface", {
        detail: { visible, reason },
      }),
    );
  } catch {}
  plog("settings surface", { visible, reason, url: location.href });
}

/**
 * Render (or re-render) the second sidebar group of per-tweak pages. The
 * group is created lazily and removed when the last page unregisters, so
 * users with no page-registering tweaks never see an empty "Tweaks" header.
 */
function syncPagesGroup(): void {
  const outer = state.sidebarRoot;
  if (!outer) return;
  if (!isSettingsSidebarCandidate(outer)) {
    state.sidebarRoot = null;
    state.pagesGroup = null;
    state.pagesGroupKey = null;
    for (const p of state.pages.values()) p.navButton = null;
    return;
  }
  const pages = [...state.pages.values()];

  // Build a deterministic fingerprint of the desired group state. If the
  // current DOM group already matches, this is a no-op — critical, because
  // syncPagesGroup is called on every MutationObserver tick and any DOM
  // write would re-trigger that observer (infinite loop, app freeze).
  const desiredKey = pages.length === 0
    ? "EMPTY"
    : pages.map((p) => `${p.id}|${p.page.title}|${p.page.iconSvg ?? ""}`).join("\n");
  const groupAttached = !!state.pagesGroup && outer.contains(state.pagesGroup);
  if (state.pagesGroupKey === desiredKey && (pages.length === 0 ? !groupAttached : groupAttached)) {
    return;
  }

  if (pages.length === 0) {
    if (state.pagesGroup) {
      state.pagesGroup.remove();
      state.pagesGroup = null;
    }
    for (const p of state.pages.values()) p.navButton = null;
    state.pagesGroupKey = desiredKey;
    return;
  }

  let group = state.pagesGroup;
  if (!group || !outer.contains(group)) {
    group = document.createElement("div");
    group.dataset.codexpp = "pages-group";
    group.className = "flex flex-col gap-1";
    group.appendChild(sidebarGroupHeader("Tweaks"));
    group.appendChild(sidebarGroupItems());
    outer.appendChild(group);
    state.pagesGroup = group;
  }

  let items = group.querySelector<HTMLElement>(':scope > [data-codexpp="group-items"]');
  if (!items) {
    items = sidebarGroupItems();
    while (group.children.length > 1) items.appendChild(group.children[1]);
    group.appendChild(items);
  }
  items.replaceChildren();

  for (const p of pages) {
    const icon = p.page.iconSvg ?? defaultPageIconSvg();
    const btn = makeSidebarItem(p.page.title, icon);
    btn.dataset.codexpp = `nav-page-${p.id}`;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      activatePage({ kind: "registered", id: p.id });
    });
    p.navButton = btn;
    items.appendChild(btn);
  }
  state.pagesGroupKey = desiredKey;
  plog("pages group synced", {
    count: pages.length,
    ids: pages.map((p) => p.id),
  });
  // Reflect current active state across the rebuilt buttons.
  setNavActive(state.activePage);
}

function makeSidebarItem(label: string, iconSvg: string): HTMLButtonElement {
  // Class string copied verbatim from Codex's sidebar buttons (General etc).
  const btn = document.createElement("button");
  btn.type = "button";
  btn.dataset.codexpp = `nav-${label.toLowerCase()}`;
  btn.setAttribute("aria-label", label);
  btn.className =
    "focus-visible:outline-token-border relative px-row-x py-row-y cursor-interaction shrink-0 items-center overflow-hidden rounded-lg text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 gap-2 flex w-full hover:bg-primary-ghost-hover data-[state=open]:bg-primary-ghost-hover hover:bg-token-list-hover-background font-normal";

  const inner = document.createElement("div");
  inner.className =
    "flex min-w-0 items-center text-base gap-2 flex-1 text-default text-token-foreground";
  appendSvgHtml(inner, iconSvg);
  const text = document.createElement("span");
  text.className = "truncate";
  text.textContent = label;
  inner.appendChild(text);
  btn.appendChild(inner);
  return btn;
}

function appendSidebarStoreUpdateBadge(btn: HTMLButtonElement): void {
  const inner = btn.firstElementChild as HTMLElement | null;
  if (!inner) return;
  const badge = document.createElement("span");
  badge.dataset.codexppStoreUpdateBadge = "true";
  badge.hidden = true;
  badge.title = "Installed tweaks with approved updates";
  badge.className = "inline-flex shrink-0 items-center justify-center";
  Object.assign(badge.style, {
    position: "absolute",
    right: "12px",
    top: "50%",
    transform: "translateY(-50%)",
    zIndex: "1",
  });
  applyStoreUpdateBadgeStyle(badge, null);
  btn.appendChild(badge);
}

/** Internal key for the built-in nav buttons. */
type BuiltinPage = "config" | "tweaks" | "store";

function setNavActive(active: ActivePage | null): void {
  // Built-in (Config/Tweaks) buttons.
  if (state.navButtons) {
    const builtin: BuiltinPage | null =
      active?.kind === "config" ? "config" :
      active?.kind === "tweaks" ? "tweaks" :
      active?.kind === "store" ? "store" : null;
    for (const [key, btn] of Object.entries(state.navButtons) as [BuiltinPage, HTMLButtonElement][]) {
      applyNavActive(btn, key === builtin);
    }
  }
  // Per-page registered buttons.
  for (const p of state.pages.values()) {
    if (!p.navButton) continue;
    const isActive = active?.kind === "registered" && active.id === p.id;
    applyNavActive(p.navButton, isActive);
  }
  // Codex's own sidebar buttons (General, Appearance, etc). When one of
  // our pages is active, Codex still has aria-current="page" and the
  // active-bg class on whichever item it considered the route — typically
  // General. That makes both buttons look selected. Strip Codex's active
  // styling while one of ours is active; restore it when none is.
  syncCodexNativeNavActive(active !== null);
}

/**
 * Mute Codex's own active-state styling on its sidebar buttons. We don't
 * touch Codex's React state. Our capture-phase native-click listener restores
 * the saved styling before Codex's route handler runs, so selecting the same
 * native item also works when React does not re-render it.
 *
 * `mute=true`  → save and strip native selection styling
 * `mute=false` → restore the saved styling, including same-item clicks without a React re-render
 */
function syncCodexNativeNavActive(mute: boolean): void {
  if (!mute) {
    for (const [btn, snapshot] of state.nativeNavSelection) {
      if (snapshot.ariaCurrent === null) btn.removeAttribute("aria-current");
      else btn.setAttribute("aria-current", snapshot.ariaCurrent);
      for (const [element, classes] of snapshot.classSnapshots) {
        for (const name of NATIVE_SELECTION_CLASSES) element.classList.toggle(name, classes.has(name));
      }
    }
    state.nativeNavSelection.clear();
    return;
  }
  const root = state.sidebarRoot;
  if (!root) return;
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>("button"));
  for (const btn of buttons) {
    // Skip our own buttons.
    if (btn.dataset.codexpp) continue;
    const active = btn.getAttribute("aria-current") === "page" ||
      btn.classList.contains("bg-primary-ghost-hover") ||
      btn.classList.contains("bg-token-list-hover-background");
    if (!active && !state.nativeNavSelection.has(btn)) continue;
    let snapshot = state.nativeNavSelection.get(btn);
    if (!snapshot) {
      snapshot = { ariaCurrent: btn.getAttribute("aria-current"), classSnapshots: new Map() };
      state.nativeNavSelection.set(btn, snapshot);
    }
    captureNativeSelectionClasses(snapshot, btn);
    btn.removeAttribute("aria-current");
    btn.classList.remove("bg-primary-ghost-hover", "bg-token-list-hover-background");
    btn.classList.add("hover:bg-primary-ghost-hover", "data-[state=open]:bg-primary-ghost-hover",
      "hover:bg-token-list-hover-background");
    const inner = btn.firstElementChild as HTMLElement | null;
    if (inner) {
      captureNativeSelectionClasses(snapshot, inner);
      inner.classList.remove("text-emphasis", "text-token-list-active-selection-foreground");
      inner.classList.add("text-default", "text-token-foreground");
    }
    for (const icon of Array.from(btn.querySelectorAll<Element>("*"))) {
      if (!icon.classList.contains("text-codex-icon-active") &&
          !icon.classList.contains("text-token-list-active-selection-icon-foreground")) continue;
      captureNativeSelectionClasses(snapshot, icon);
      icon.classList.remove("text-codex-icon-active", "text-token-list-active-selection-icon-foreground");
    }
  }
}

function captureNativeSelectionClasses(snapshot: NativeNavSelection, element: Element): void {
  if (snapshot.classSnapshots.has(element)) return;
  snapshot.classSnapshots.set(element,
    new Set(NATIVE_SELECTION_CLASSES.filter((name) => element.classList.contains(name))));
}

function applyNavActive(btn: HTMLButtonElement, active: boolean): void {
  const inner = btn.firstElementChild as HTMLElement | null;
  if (active) {
      btn.classList.remove("hover:bg-primary-ghost-hover", "data-[state=open]:bg-primary-ghost-hover",
        "hover:bg-token-list-hover-background", "font-normal");
      btn.classList.add("bg-primary-ghost-hover", "bg-token-list-hover-background");
      btn.setAttribute("aria-current", "page");
      if (inner) {
        inner.classList.remove("text-default", "text-token-foreground");
        inner.classList.add("text-emphasis", "text-token-list-active-selection-foreground");
        inner
          .querySelector("svg")
          ?.classList.add("text-codex-icon-active", "text-token-list-active-selection-icon-foreground");
      }
    } else {
      btn.classList.add("hover:bg-primary-ghost-hover", "data-[state=open]:bg-primary-ghost-hover",
        "hover:bg-token-list-hover-background", "font-normal");
      btn.classList.remove("bg-primary-ghost-hover", "bg-token-list-hover-background");
      btn.removeAttribute("aria-current");
      if (inner) {
        inner.classList.add("text-default", "text-token-foreground");
        inner.classList.remove("text-emphasis", "text-token-list-active-selection-foreground");
        inner
          .querySelector("svg")
          ?.classList.remove("text-codex-icon-active", "text-token-list-active-selection-icon-foreground");
      }
    }
}

// ─────────────────────────────────────────────────────────── activation ──

function activatePage(page: ActivePage): void {
  const content = findContentArea();
  if (!content) {
    if (state.activePage) restoreCodexView();
    plog("activate: content area not found");
    return;
  }
  if (state.contentHost && state.contentHost !== content) restoreCodexView();
  state.activePage = page;
  state.contentHost = content;
  plog("activate", { page });

  // Hide Codex's content children, show ours.
  hideNativeContentChildren(content);
  let panel = content.querySelector<HTMLElement>('[data-codexpp="tweaks-panel"]');
  if (!panel) {
    panel = document.createElement("div");
    panel.dataset.codexpp = "tweaks-panel";
    panel.style.cssText = "width:100%;height:100%;overflow:auto;";
    content.appendChild(panel);
  }
  panel.style.display = "block";
  state.panelHost = panel;
  rerender();
  setNavActive(page);
  // restore Codex's view. Re-register if needed.
  const sidebar = state.sidebarRoot;
  if (sidebar) {
    if (state.sidebarRestoreHandler) {
      sidebar.removeEventListener("click", state.sidebarRestoreHandler, true);
    }
    const handler = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (state.navGroup?.contains(target)) return; // our buttons
      if (state.pagesGroup?.contains(target)) return; // our page buttons
      if (target.closest("[data-codexpp-settings-search]")) return;
      if (isBackToApp(target.closest("[role='link'],button,a"))) return;
      restoreCodexView();
    };
    state.sidebarRestoreHandler = handler;
    sidebar.addEventListener("click", handler, true);
  }
}

function hideNativeContentChildren(content: HTMLElement): void {
  for (const child of Array.from(content.children) as HTMLElement[]) {
    if (child.dataset.codexpp === "tweaks-panel") continue;
    if (!state.hiddenContent.has(child)) state.hiddenContent.set(child, child.style.display);
    if (child.style.display !== "none") child.style.display = "none";
  }
}

function restoreCodexView(): void {
  plog("restore codex view");
  if (state.panelHost) state.panelHost.style.display = "none";
  state.panelHost = null;
  for (const [child, display] of state.hiddenContent) child.style.display = display;
  state.hiddenContent.clear();
  state.contentHost = null;
  state.activePage = null;
  setNavActive(null);
  if (state.sidebarRoot && state.sidebarRestoreHandler) {
    state.sidebarRoot.removeEventListener(
      "click",
      state.sidebarRestoreHandler,
      true,
    );
    state.sidebarRestoreHandler = null;
  }
}

function rerender(): void {
  if (!state.activePage) return;
  const host = state.panelHost;
  if (!host) return;
  host.replaceChildren();

  const ap = state.activePage;
  if (ap.kind === "registered") {
    const entry = state.pages.get(ap.id);
    if (!entry) {
      restoreCodexView();
      return;
    }
    const root = panelShell(entry.page.title, entry.page.description);
    host.appendChild(root.outer);
    try {
      // Tear down any prior render before re-rendering (hot reload).
      try { entry.teardown?.(); } catch {}
      entry.teardown = null;
      const ret = entry.page.render(root.sectionsWrap);
      if (typeof ret === "function") entry.teardown = ret;
    } catch (e) {
      const err = document.createElement("div");
      err.className = "text-token-charts-red text-sm";
      err.textContent = `Error rendering page: ${(e as Error).message}`;
      root.sectionsWrap.appendChild(err);
    }
    return;
  }

  const title =
    ap.kind === "tweaks" ? "Tweaks" :
    ap.kind === "store" ? "Tweak Store" : "Codex++";
  const subtitle =
    ap.kind === "tweaks"
      ? "Manage your installed Codex++ tweaks."
      : ap.kind === "store"
        ? "Install reviewed tweaks pinned to approved GitHub commits."
        : "Checking installed Codex++ version.";
  const root = panelShell(title, subtitle);
  host.appendChild(root.outer);
  if (ap.kind === "tweaks") renderTweaksPage(root.sectionsWrap);
  else if (ap.kind === "store") renderTweakStorePage(root.sectionsWrap, root.headerActions);
  else renderConfigPage(root.sectionsWrap, root.subtitle);
}

// ───────────────────────────────────────────────────────────── pages ──

function renderConfigPage(
  sectionsWrap: HTMLElement,
  subtitle?: HTMLElement,
): void {
  const section = document.createElement("section");
  section.className = "flex flex-col gap-2";
  section.appendChild(sectionTitle("Codex++ Updates"));
  const card = roundedCard();
  card.dataset.codexppConfigCard = "true";
  const loading = rowSimple("Loading update settings", "Checking current Codex++ configuration.");
  card.appendChild(loading);
  section.appendChild(card);
  sectionsWrap.appendChild(section);

  void ipcRenderer
    .invoke("codexpp:get-config")
    .then((config) => {
      if (subtitle) {
        subtitle.textContent = `You have Codex++ ${(config as CodexPlusPlusConfig).version} installed.`;
      }
      card.textContent = "";
      renderCodexPlusPlusConfig(card, config as CodexPlusPlusConfig);
    })
    .catch((e) => {
      if (subtitle) subtitle.textContent = "Could not load installed Codex++ version.";
      card.textContent = "";
      card.appendChild(rowSimple("Could not load update settings", String(e)));
    });

  const watcher = document.createElement("section");
  watcher.className = "flex flex-col gap-2";
  watcher.appendChild(sectionTitle("Auto-Repair Watcher"));
  const watcherCard = roundedCard();
  watcherCard.appendChild(rowSimple("Checking watcher", "Verifying the updater repair service."));
  watcher.appendChild(watcherCard);
  sectionsWrap.appendChild(watcher);
  renderWatcherHealthCard(watcherCard);

  const maintenance = document.createElement("section");
  maintenance.className = "flex flex-col gap-2";
  maintenance.appendChild(sectionTitle("Maintenance"));
  const maintenanceCard = roundedCard();
  maintenanceCard.appendChild(uninstallRow());
  maintenanceCard.appendChild(reportBugRow());
  maintenance.appendChild(maintenanceCard);
  sectionsWrap.appendChild(maintenance);
}

function renderCodexPlusPlusConfig(card: HTMLElement, config: CodexPlusPlusConfig): void {
  setSidebarCodexPlusPlusUpdateButton(config.updateCheck);
  card.appendChild(autoUpdateRow(config));
  card.appendChild(updateChannelRow(config));
  card.appendChild(installationSourceRow(config.installationSource));
  card.appendChild(selfUpdateStatusRow(config.selfUpdate));
  card.appendChild(checkForUpdatesRow(config));
  if (config.updateCheck) card.appendChild(releaseNotesRow(config.updateCheck));
}

function autoUpdateRow(config: CodexPlusPlusConfig): HTMLElement {
  const row = document.createElement("div");
  row.className = "flex items-center justify-between gap-4 p-3";
  const left = document.createElement("div");
  left.className = "flex min-w-0 flex-col gap-1";
  const title = document.createElement("div");
  title.className = "min-w-0 text-sm text-token-text-primary";
  title.textContent = "Automatically refresh Codex++";
  const desc = document.createElement("div");
  desc.className = "text-token-text-secondary min-w-0 text-sm";
  desc.textContent = `Installed version v${config.version}. The watcher checks hourly and can refresh the Codex++ runtime automatically.`;
  left.appendChild(title);
  left.appendChild(desc);
  row.appendChild(left);
  row.appendChild(
    switchControl(config.autoUpdate, async (next) => {
      await ipcRenderer.invoke("codexpp:set-auto-update", next);
    }),
  );
  return row;
}

function updateChannelRow(config: CodexPlusPlusConfig): HTMLElement {
  const row = actionRow("Release channel", updateChannelSummary(config));
  const action = row.querySelector<HTMLElement>("[data-codexpp-row-actions]");
  const select = document.createElement("select");
  select.className =
    "h-8 rounded-lg border border-token-border bg-transparent px-2 text-sm text-token-text-primary focus:outline-none";
  for (const [value, label] of [
    ["stable", "Stable"],
    ["prerelease", "Prerelease"],
    ["custom", "Custom"],
  ] as const) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    option.selected = config.updateChannel === value;
    select.appendChild(option);
  }
  select.addEventListener("change", () => {
    void ipcRenderer
      .invoke("codexpp:set-update-config", { updateChannel: select.value })
      .then(() => refreshConfigCard(row))
      .catch((e) => plog("set update channel failed", String(e)));
  });
  action?.appendChild(select);
  if (config.updateChannel === "custom") {
    action?.appendChild(
      compactButton("Edit", () => {
        const repo = window.prompt("GitHub repo", config.updateRepo || "kpkhxlgy0/codex-plusplus");
        if (repo === null) return;
        const ref = window.prompt("Git ref", config.updateRef || "master");
        if (ref === null) return;
        void ipcRenderer
          .invoke("codexpp:set-update-config", {
            updateChannel: "custom",
            updateRepo: repo,
            updateRef: ref,
          })
          .then(() => refreshConfigCard(row))
          .catch((e) => plog("set custom update source failed", String(e)));
      }),
    );
  }
  return row;
}

function installationSourceRow(source: InstallationSource): HTMLElement {
  return rowSimple("Installation source", `${source.label}: ${source.detail}`);
}

function selfUpdateStatusRow(state: SelfUpdateState | null): HTMLElement {
  const row = rowSimple("Last Codex++ update", selfUpdateSummary(state));
  const left = row.firstElementChild as HTMLElement | null;
  if (left && state) left.prepend(statusBadge(selfUpdateStatusTone(state.status), selfUpdateStatusLabel(state.status)));
  return row;
}

function checkForUpdatesRow(config: CodexPlusPlusConfig): HTMLElement {
  const check = config.updateCheck;
  const row = document.createElement("div");
  row.className = "flex items-center justify-between gap-4 p-3";
  const left = document.createElement("div");
  left.className = "flex min-w-0 flex-col gap-1";
  const title = document.createElement("div");
  title.className = "min-w-0 text-sm text-token-text-primary";
  title.textContent = check?.updateAvailable ? "Codex++ update available" : "Check for Codex++ updates";
  const desc = document.createElement("div");
  desc.className = "text-token-text-secondary min-w-0 text-sm";
  desc.textContent = updateSummary(check);
  left.appendChild(title);
  left.appendChild(desc);
  row.appendChild(left);

  const actions = document.createElement("div");
  actions.className = "flex shrink-0 items-center gap-2";
  if (check?.releaseUrl) {
    actions.appendChild(
      compactButton("Release Notes", () => {
        void ipcRenderer.invoke("codexpp:open-external", check.releaseUrl);
      }),
    );
  }
  actions.appendChild(
    compactButton("Check Now", () => {
      row.style.opacity = "0.65";
      void ipcRenderer
        .invoke("codexpp:check-codexpp-update", true)
        .then((check) => {
          setSidebarCodexPlusPlusUpdateButton(check as CodexPlusPlusUpdateCheck);
          refreshConfigCard(row);
        })
        .catch((e) => plog("Codex++ release check failed", String(e)))
        .finally(() => {
          row.style.opacity = "";
        });
    }),
  );
  actions.appendChild(
    compactButton("Download Update", () => {
      row.style.opacity = "0.65";
      const buttons = actions.querySelectorAll("button");
      buttons.forEach((button) => (button.disabled = true));
      void ipcRenderer
        .invoke("codexpp:run-codexpp-update")
        .then(() => {
          refreshSidebarCodexPlusPlusUpdateButton(true);
          refreshConfigCard(row);
        })
        .catch((e) => {
          plog("Codex++ self-update failed", String(e));
          void refreshConfigCard(row);
        })
        .finally(() => {
          row.style.opacity = "";
          buttons.forEach((button) => (button.disabled = false));
        });
    }),
  );
  row.appendChild(actions);
  return row;
}

function releaseNotesRow(check: CodexPlusPlusUpdateCheck): HTMLElement {
  const row = document.createElement("div");
  row.className = "flex flex-col gap-2 p-3";
  const title = document.createElement("div");
  title.className = "text-sm text-token-text-primary";
  title.textContent = "Latest release notes";
  row.appendChild(title);
  const body = document.createElement("div");
  body.className =
    "max-h-60 overflow-auto rounded-md border border-token-border bg-token-foreground/5 p-3 text-sm text-token-text-secondary";
  body.appendChild(renderReleaseNotesMarkdown(check.releaseNotes?.trim() || check.error || "No release notes available."));
  row.appendChild(body);
  return row;
}

function renderReleaseNotesMarkdown(markdown: string): HTMLElement {
  const root = document.createElement("div");
  root.className = "flex flex-col gap-2";
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let paragraph: string[] = [];
  let list: HTMLOListElement | HTMLUListElement | null = null;
  let codeLines: string[] | null = null;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const p = document.createElement("p");
    p.className = "m-0 leading-5";
    appendInlineMarkdown(p, paragraph.join(" ").trim());
    root.appendChild(p);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    root.appendChild(list);
    list = null;
  };
  const flushCode = () => {
    if (!codeLines) return;
    const pre = document.createElement("pre");
    pre.className =
      "m-0 overflow-auto rounded-md border border-token-border bg-token-foreground/10 p-2 text-xs text-token-text-primary";
    const code = document.createElement("code");
    code.textContent = codeLines.join("\n");
    pre.appendChild(code);
    root.appendChild(pre);
    codeLines = null;
  };

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      if (codeLines) flushCode();
      else {
        flushParagraph();
        flushList();
        codeLines = [];
      }
      continue;
    }
    if (codeLines) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (heading) {
      flushParagraph();
      flushList();
      const h = document.createElement(heading[1].length === 1 ? "h3" : "h4");
      h.className = "m-0 text-sm font-medium text-token-text-primary";
      appendInlineMarkdown(h, heading[2]);
      root.appendChild(h);
      continue;
    }

    const unordered = /^[-*]\s+(.+)$/.exec(trimmed);
    const ordered = /^\d+[.)]\s+(.+)$/.exec(trimmed);
    if (unordered || ordered) {
      flushParagraph();
      const wantOrdered = Boolean(ordered);
      if (!list || (wantOrdered && list.tagName !== "OL") || (!wantOrdered && list.tagName !== "UL")) {
        flushList();
        list = document.createElement(wantOrdered ? "ol" : "ul");
        list.className = wantOrdered
          ? "m-0 list-decimal space-y-1 pl-5 leading-5"
          : "m-0 list-disc space-y-1 pl-5 leading-5";
      }
      const li = document.createElement("li");
      appendInlineMarkdown(li, (unordered ?? ordered)?.[1] ?? "");
      list.appendChild(li);
      continue;
    }

    const quote = /^>\s?(.+)$/.exec(trimmed);
    if (quote) {
      flushParagraph();
      flushList();
      const blockquote = document.createElement("blockquote");
      blockquote.className = "m-0 border-l-2 border-token-border pl-3 leading-5";
      appendInlineMarkdown(blockquote, quote[1]);
      root.appendChild(blockquote);
      continue;
    }

    paragraph.push(trimmed);
  }

  flushParagraph();
  flushList();
  flushCode();
  return root;
}

function appendInlineMarkdown(parent: HTMLElement, text: string): void {
  const pattern = /(`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*)/g;
  let lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index === undefined) continue;
    appendText(parent, text.slice(lastIndex, match.index));
    if (match[2] !== undefined) {
      const code = document.createElement("code");
      code.className =
        "rounded border border-token-border bg-token-foreground/10 px-1 py-0.5 text-xs text-token-text-primary";
      code.textContent = match[2];
      parent.appendChild(code);
    } else if (match[3] !== undefined && match[4] !== undefined) {
      const a = document.createElement("a");
      a.className = "text-token-text-primary underline underline-offset-2";
      a.href = match[4];
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = match[3];
      parent.appendChild(a);
    } else if (match[5] !== undefined) {
      const strong = document.createElement("strong");
      strong.className = "font-medium text-token-text-primary";
      strong.textContent = match[5];
      parent.appendChild(strong);
    } else if (match[6] !== undefined) {
      const em = document.createElement("em");
      em.textContent = match[6];
      parent.appendChild(em);
    }
    lastIndex = match.index + match[0].length;
  }
  appendText(parent, text.slice(lastIndex));
}

function appendText(parent: HTMLElement, text: string): void {
  if (text) parent.appendChild(document.createTextNode(text));
}

function renderWatcherHealthCard(card: HTMLElement): void {
  void ipcRenderer
    .invoke("codexpp:get-watcher-health")
    .then((health) => {
      card.textContent = "";
      renderWatcherHealth(card, health as WatcherHealth);
    })
    .catch((e) => {
      card.textContent = "";
      card.appendChild(rowSimple("Could not check watcher", String(e)));
    });
}

function renderWatcherHealth(card: HTMLElement, health: WatcherHealth): void {
  card.appendChild(watcherSummaryRow(health));
  for (const check of health.checks) {
    if (check.status === "ok") continue;
    card.appendChild(watcherCheckRow(check));
  }
}

function watcherSummaryRow(health: WatcherHealth): HTMLElement {
  const row = document.createElement("div");
  row.className = "flex items-center justify-between gap-4 p-3";
  const left = document.createElement("div");
  left.className = "flex min-w-0 items-start gap-3";
  left.appendChild(statusBadge(health.status, health.watcher));
  const stack = document.createElement("div");
  stack.className = "flex min-w-0 flex-col gap-1";
  const title = document.createElement("div");
  title.className = "min-w-0 text-sm text-token-text-primary";
  title.textContent = health.title;
  const desc = document.createElement("div");
  desc.className = "text-token-text-secondary min-w-0 text-sm";
  desc.textContent = `${health.summary} Checked ${new Date(health.checkedAt).toLocaleString()}.`;
  stack.appendChild(title);
  stack.appendChild(desc);
  left.appendChild(stack);
  row.appendChild(left);

  const action = document.createElement("div");
  action.className = "flex shrink-0 items-center gap-2";
  action.appendChild(
    compactButton("Check Now", () => {
      const card = row.parentElement;
      if (!card) return;
      card.textContent = "";
      card.appendChild(rowSimple("Checking watcher", "Verifying the updater repair service."));
      renderWatcherHealthCard(card);
    }),
  );
  row.appendChild(action);
  return row;
}

function watcherCheckRow(check: WatcherHealthCheck): HTMLElement {
  const row = rowSimple(check.name, check.detail);
  const left = row.firstElementChild as HTMLElement | null;
  if (left) left.prepend(statusBadge(check.status));
  return row;
}

function statusBadge(status: "ok" | "warn" | "error", label?: string): HTMLElement {
  const badge = document.createElement("span");
  const tone =
    status === "ok"
      ? "border-token-charts-green text-token-charts-green"
      : status === "warn"
        ? "border-token-charts-yellow text-token-charts-yellow"
        : "border-token-charts-red text-token-charts-red";
  badge.className = `inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs font-medium ${tone}`;
  badge.textContent = label || (status === "ok" ? "OK" : status === "warn" ? "Review" : "Error");
  return badge;
}

function updateSummary(check: CodexPlusPlusUpdateCheck | null): string {
  if (!check) return "No update check has run yet.";
  const latest = check.latestVersion ? `Latest v${check.latestVersion}. ` : "";
  const checked = `Checked ${new Date(check.checkedAt).toLocaleString()}.`;
  if (check.error) return `${latest}${checked} ${check.error}`;
  return `${latest}${checked}`;
}

function updateChannelSummary(config: CodexPlusPlusConfig): string {
  if (config.updateChannel === "custom") {
    return `${config.updateRepo || "kpkhxlgy0/codex-plusplus"} ${config.updateRef || "(no ref set)"}`;
  }
  if (config.updateChannel === "prerelease") {
    return "Use the newest published GitHub release, including prereleases.";
  }
  return "Use the latest stable GitHub release.";
}

function selfUpdateSummary(state: SelfUpdateState | null): string {
  if (!state) return "No automatic Codex++ update has run yet.";
  const checked = new Date(state.completedAt ?? state.checkedAt).toLocaleString();
  const target = state.latestVersion ? ` Target v${state.latestVersion}.` : state.targetRef ? ` Target ${state.targetRef}.` : "";
  const source = state.installationSource?.label ?? "unknown source";
  if (state.status === "failed") return `Failed ${checked}.${target} ${state.error ?? "Unknown error"}`;
  if (state.status === "updated") return `Updated ${checked}.${target} Source: ${source}.`;
  if (state.status === "up-to-date") return `Up to date ${checked}.${target} Source: ${source}.`;
  if (state.status === "disabled") return `Skipped ${checked}; automatic refresh is disabled.`;
  return `Checking for updates. Source: ${source}.`;
}

function selfUpdateStatusTone(status: SelfUpdateStatus): "ok" | "warn" | "error" {
  if (status === "failed") return "error";
  if (status === "disabled" || status === "checking") return "warn";
  return "ok";
}

function selfUpdateStatusLabel(status: SelfUpdateStatus): string {
  if (status === "up-to-date") return "Up to date";
  if (status === "updated") return "Updated";
  if (status === "failed") return "Failed";
  if (status === "disabled") return "Disabled";
  return "Checking";
}

function refreshConfigCard(row: HTMLElement): void {
  const card = row.closest("[data-codexpp-config-card]") as HTMLElement | null;
  if (!card) return;
  card.textContent = "";
  card.appendChild(rowSimple("Refreshing", "Loading current Codex++ update status."));
  void ipcRenderer
    .invoke("codexpp:get-config")
    .then((config) => {
      card.textContent = "";
      renderCodexPlusPlusConfig(card, config as CodexPlusPlusConfig);
    })
    .catch((e) => {
      card.textContent = "";
      card.appendChild(rowSimple("Could not refresh update settings", String(e)));
    });
}

function uninstallRow(): HTMLElement {
  const row = actionRow(
    "Uninstall Codex++",
    "Copies the uninstall command. Run it from a terminal after quitting Codex.",
  );
  const action = row.querySelector<HTMLElement>("[data-codexpp-row-actions]");
  action?.appendChild(
    compactButton("Copy Command", () => {
      void ipcRenderer
        .invoke("codexpp:copy-text", "node ~/.codex-plusplus/source/packages/installer/dist/cli.js uninstall")
        .catch((e) => plog("copy uninstall command failed", String(e)));
    }),
  );
  return row;
}

function reportBugRow(): HTMLElement {
  const row = actionRow(
    "Report a bug",
    "Open a GitHub issue with runtime, installer, or tweak-manager details.",
  );
  const action = row.querySelector<HTMLElement>("[data-codexpp-row-actions]");
  action?.appendChild(
    compactButton("Open Issue", () => {
      const title = encodeURIComponent("[Bug]: ");
      const body = encodeURIComponent(
        [
          "## What happened?",
          "",
          "## Steps to reproduce",
          "1. ",
          "",
          "## Environment",
          "- Codex++ version: ",
          "- Codex app version: ",
          "- OS: ",
          "",
          "## Logs",
          "Attach relevant lines from the Codex++ log directory.",
        ].join("\n"),
      );
      void ipcRenderer.invoke(
        "codexpp:open-external",
        `https://github.com/kpkhxlgy0/codex-plusplus/issues/new?title=${title}&body=${body}`,
      );
    }),
  );
  return row;
}

function actionRow(titleText: string, description: string): HTMLElement {
  const row = document.createElement("div");
  row.className = "flex items-center justify-between gap-4 p-3";
  const left = document.createElement("div");
  left.className = "flex min-w-0 flex-col gap-1";
  const title = document.createElement("div");
  title.className = "min-w-0 text-sm text-token-text-primary";
  title.textContent = titleText;
  const desc = document.createElement("div");
  desc.className = "text-token-text-secondary min-w-0 text-sm";
  desc.textContent = description;
  left.appendChild(title);
  left.appendChild(desc);
  row.appendChild(left);
  const actions = document.createElement("div");
  actions.dataset.codexppRowActions = "true";
  actions.className = "flex shrink-0 items-center gap-2";
  row.appendChild(actions);
  return row;
}

function renderTweakStorePage(
  sectionsWrap: HTMLElement,
  headerActions?: HTMLElement,
): void {
  const section = document.createElement("section");
  section.className = "flex flex-col gap-4";

  const source = document.createElement("span");
  source.hidden = true;
  source.dataset.codexppStoreSource = "true";
  source.textContent = "Loading live registry";

  const actions = document.createElement("div");
  actions.className = "flex shrink-0 items-center gap-2";
  const refreshBtn = storeIconButton(refreshIconSvg(), "Refresh tweak store", () => {
    refreshBtn.disabled = true;
    updateStoreUpdateBadge(null);
    grid.textContent = "";
    renderTweakStoreGhostGrid(grid);
    refreshTweakStoreGrid(grid, source, refreshBtn, true);
  });
  actions.appendChild(refreshBtn);
  actions.appendChild(storeToolbarButton("Publish Tweak", openPublishTweakDialog, "primary"));
  if (headerActions) {
    headerActions.replaceChildren(actions);
  }

  const grid = document.createElement("div");
  grid.dataset.codexppStoreGrid = "true";
  grid.className = "grid gap-4";
  if (state.tweakStore) {
    grid.dataset.codexppStore = JSON.stringify(state.tweakStore);
    renderTweakStoreGrid(grid, source);
  } else {
    renderTweakStoreGhostGrid(grid);
  }
  section.appendChild(source);
  section.appendChild(grid);
  sectionsWrap.appendChild(section);
  refreshTweakStoreGrid(grid, source, refreshBtn);
}

function refreshTweakStoreGrid(
  grid: HTMLElement,
  source: HTMLElement,
  refreshBtn?: HTMLButtonElement,
  force = false,
): void {
  void getTweakStore(force)
    .then((store) => {
      grid.dataset.codexppStore = JSON.stringify(store);
      renderTweakStoreGrid(grid, source);
    })
    .catch((e) => {
      grid.dataset.codexppStore = "";
      grid.removeAttribute("aria-busy");
      source.textContent = "Live registry unavailable";
      updateStoreUpdateBadge(null);
      grid.textContent = "";
      grid.appendChild(storeMessageCard("Could not load tweak store", String(e)));
    })
    .finally(() => {
      if (refreshBtn) refreshBtn.disabled = false;
    });
}

function warmTweakStore(): void {
  if (state.tweakStore || state.tweakStorePromise) return;
  void getTweakStore().then((store) => {
    updateStoreUpdateBadge(outdatedInstalledStoreCount(store.entries));
  });
}

function getTweakStore(force = false): Promise<TweakStoreRegistryView> {
  if (!force) {
    if (state.tweakStore) return Promise.resolve(state.tweakStore);
    if (state.tweakStorePromise) return state.tweakStorePromise;
  }
  state.tweakStoreError = null;
  const promise = ipcRenderer
    .invoke("codexpp:get-tweak-store")
    .then((store) => {
      state.tweakStore = store as TweakStoreRegistryView;
      return state.tweakStore;
    })
    .catch((e) => {
      state.tweakStoreError = e;
      throw e;
    })
    .finally(() => {
      if (state.tweakStorePromise === promise) state.tweakStorePromise = null;
    });
  state.tweakStorePromise = promise;
  return promise;
}

function renderTweakStoreGrid(grid: HTMLElement, source: HTMLElement): void {
  const store = parseStoreDataset(grid);
  if (!store) return;
  const entries = store.entries;
  grid.removeAttribute("aria-busy");
  source.textContent = `Refreshed ${new Date(store.fetchedAt).toLocaleString()}`;
  updateStoreUpdateBadge(outdatedInstalledStoreCount(entries));
  grid.textContent = "";
  if (store.entries.length === 0) {
    grid.appendChild(storeMessageCard("No tweaks yet", "Use Publish Tweak to submit the first one."));
    return;
  }
  for (const entry of entries) grid.appendChild(tweakStoreCard(entry));
}

function parseStoreDataset(grid: HTMLElement): TweakStoreRegistryView | null {
  const raw = grid.dataset.codexppStore;
  if (!raw) return null;
  try {
    return JSON.parse(raw) as TweakStoreRegistryView;
  } catch {
    return null;
  }
}

function tweakStoreCard(entry: TweakStoreEntryView): HTMLElement {
  const shell = tweakStoreCardShell();
  const { card, left, stack, versions, actions } = shell;

  left.insertBefore(storeAvatar(entry), stack);

  const titleRow = tweakStoreTitleRow();
  const title = document.createElement("div");
  title.className = "min-w-0 text-lg font-semibold leading-7 text-token-foreground";
  title.textContent = entry.manifest.name;
  titleRow.appendChild(title);
  titleRow.appendChild(verifiedSafeBadge());
  stack.appendChild(titleRow);

  if (entry.manifest.description) {
    const desc = tweakStoreDescription();
    desc.textContent = entry.manifest.description;
    stack.appendChild(desc);
  }

  stack.appendChild(tweakStoreReadMoreButton(entry.repo));
  versions.appendChild(tweakStoreVersionBadge(entry));

  if (entry.releaseUrl) {
    actions.appendChild(
      compactButton("Release", () => {
        void ipcRenderer.invoke("codexpp:open-external", entry.releaseUrl);
      }),
    );
  }
  const hasUpdate = !!entry.installed && entry.installed.version !== entry.manifest.version;
  if (entry.installed && !hasUpdate) {
    actions.appendChild(storeStatusPill("Installed"));
  } else if (entry.platform && !entry.platform.compatible) {
    card.classList.add("opacity-70");
    actions.appendChild(storeStatusPill(platformLockedLabel(entry.platform)));
  } else if (entry.runtime && !entry.runtime.compatible) {
    card.classList.add("opacity-70");
    actions.appendChild(storeStatusPill(runtimeLockedLabel(entry.runtime)));
  } else {
    const installLabel = entry.installed ? "Update" : "Install";
    if (hasUpdate) actions.appendChild(storeStatusPill("Update available", "info"));
    const installButton = storeInstallButton(installLabel, (button) => {
      const grid = card.closest("[data-codexpp-store-grid]") as HTMLElement | null;
      const source = grid?.parentElement?.querySelector("[data-codexpp-store-source]") as HTMLElement | null;
      showStoreButtonLoading(button, entry.installed ? "Updating" : "Installing");
      actions.querySelectorAll("button").forEach((button) => (button.disabled = true));
      void ipcRenderer
        .invoke("codexpp:install-store-tweak", entry.id)
        .then(() => {
          showStoreToast(`${entry.manifest.name} installed.`);
          showStoreButtonInstalled(button);
          versions.replaceChildren(tweakStoreVersionBadge(entry, entry.manifest.version));
          updateStoreUpdateBadge(Math.max(0, currentStoreUpdateBadgeCount() - 1));
          setTimeout(() => {
            actions.replaceChildren(storeStatusPill("Installed"));
            if (grid && source) refreshTweakStoreGrid(grid, source, undefined, true);
          }, 900);
        })
        .catch((e) => {
          resetStoreInstallButton(button, installLabel);
          actions.querySelectorAll("button").forEach((button) => (button.disabled = false));
          showStoreCardMessage(card, String((e as Error).message ?? e));
        });
    });
    actions.appendChild(installButton);
  }
  return card;
}

function platformLockedLabel(platform: NonNullable<TweakStoreEntryView["platform"]>): string {
  const supported = platform.supported ?? [];
  if (supported.includes("win32")) return "Windows only";
  if (supported.includes("darwin")) return "macOS only";
  if (supported.includes("linux")) return "Linux only";
  return "Unavailable";
}

function runtimeLockedLabel(runtime: NonNullable<TweakStoreEntryView["runtime"]>): string {
  return runtime.required ? `Requires Codex++ ${runtime.required}` : "Requires newer Codex++";
}

function showStoreCardMessage(card: HTMLElement, message: string): void {
  card.querySelector("[data-codexpp-store-card-message]")?.remove();
  const notice = document.createElement("div");
  notice.dataset.codexppStoreCardMessage = "true";
  notice.className =
    "rounded-lg border border-token-border/50 bg-token-foreground/5 px-3 py-2 text-sm leading-5 text-token-description-foreground";
  notice.textContent = message;
  const actions = card.lastElementChild;
  if (actions) card.insertBefore(notice, actions);
  else card.appendChild(notice);
}

function tweakStoreCardShell(): {
  card: HTMLElement;
  left: HTMLElement;
  stack: HTMLElement;
  versions: HTMLElement;
  actions: HTMLElement;
} {
  const card = document.createElement("div");
  card.className =
    "border-token-border/40 flex min-h-[190px] flex-col justify-between gap-4 rounded-2xl border p-4 transition-colors hover:bg-token-foreground/5";

  const left = document.createElement("div");
  left.className = "flex min-w-0 flex-1 items-start gap-3";
  const stack = document.createElement("div");
  stack.className = "flex min-w-0 flex-1 flex-col gap-2";
  left.appendChild(stack);
  card.appendChild(left);

  const footer = document.createElement("div");
  footer.className = "mt-auto flex min-w-0 flex-wrap items-center justify-between gap-2";
  const versions = document.createElement("div");
  versions.className = "flex min-w-0 flex-1 items-center gap-2";
  footer.appendChild(versions);
  const actions = document.createElement("div");
  actions.className = "flex shrink-0 items-center justify-end gap-2";
  footer.appendChild(actions);
  card.appendChild(footer);

  return { card, left, stack, versions, actions };
}

function tweakStoreTitleRow(): HTMLElement {
  const titleRow = document.createElement("div");
  titleRow.className = "flex min-w-0 items-start justify-between gap-3";
  return titleRow;
}

function tweakStoreDescription(): HTMLElement {
  const desc = document.createElement("div");
  desc.className = "line-clamp-3 min-w-0 text-sm leading-5 text-token-text-secondary";
  return desc;
}

function tweakStoreReadMoreButton(repo: string): HTMLButtonElement {
  const readMore = document.createElement("button");
  readMore.type = "button";
  readMore.className =
    "inline-flex w-fit items-center gap-1 text-sm font-medium text-token-text-link-foreground hover:underline";
  readMore.textContent = "Read More";
  appendSvgHtml(
    readMore,
    `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">` +
    `<path d="M6 3.5h6.5V10M12.25 3.75 4 12" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`,
  );
  readMore.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    void ipcRenderer.invoke("codexpp:open-external", `https://github.com/${repo}`);
  });
  return readMore;
}

function renderTweakStoreGhostGrid(grid: HTMLElement): void {
  grid.setAttribute("aria-busy", "true");
  grid.textContent = "";
  grid.appendChild(tweakStoreGhostCard());
}

function tweakStoreGhostCard(): HTMLElement {
  const { card, left, stack, versions, actions } = tweakStoreCardShell();
  card.classList.add("pointer-events-none");
  card.setAttribute("aria-hidden", "true");

  left.insertBefore(storeAvatarGhost(), stack);

  const titleRow = tweakStoreTitleRow();
  const title = document.createElement("div");
  title.className = "min-w-0 text-lg font-semibold leading-7 text-token-foreground";
  title.appendChild(ghostBlock("my-1 h-5 w-44 rounded-md"));
  titleRow.appendChild(title);
  titleRow.appendChild(verifiedSafeGhostBadge());
  stack.appendChild(titleRow);

  const desc = tweakStoreDescription();
  desc.appendChild(ghostBlock("mt-1 h-3 w-full rounded"));
  desc.appendChild(ghostBlock("mt-2 h-3 w-11/12 rounded"));
  desc.appendChild(ghostBlock("mt-2 h-3 w-7/12 rounded"));
  stack.appendChild(desc);

  const readMore = tweakStoreReadMoreButton("");
  readMore.replaceChildren(ghostBlock("h-5 w-24 rounded"));
  stack.appendChild(readMore);

  versions.appendChild(storeVersionGhostBadge());
  actions.appendChild(storeStatusGhostPill());
  return card;
}

function storeAvatarGhost(): HTMLElement {
  const avatar = document.createElement("div");
  avatar.className =
    "flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-token-border-default bg-transparent text-token-description-foreground";
  avatar.appendChild(ghostBlock("h-full w-full"));
  return avatar;
}

function verifiedSafeGhostBadge(): HTMLElement {
  const badge = verifiedSafeBadge();
  badge.replaceChildren(ghostBlock("h-[13px] w-[13px] rounded-sm"), ghostBlock("h-3 w-20 rounded"));
  return badge;
}

function storeStatusGhostPill(): HTMLElement {
  const pill = storeStatusPill("Installed");
  pill.classList.add("animate-pulse");
  pill.style.color = "transparent";
  return pill;
}

function storeVersionGhostBadge(): HTMLElement {
  const badge = storeVersionBadgeShell(false);
  badge.appendChild(ghostBlock("h-3 w-36 rounded"));
  return badge;
}

function ghostBlock(className: string): HTMLElement {
  const block = document.createElement("div");
  block.className = `animate-pulse bg-token-foreground/10 ${className}`;
  block.setAttribute("aria-hidden", "true");
  return block;
}

function storeAvatar(entry: TweakStoreEntryView): HTMLElement {
  const avatar = document.createElement("div");
  avatar.className =
    "flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-token-border-default bg-transparent text-token-description-foreground";
  const initial = (entry.manifest.name?.[0] ?? "?").toUpperCase();
  const fallback = document.createElement("span");
  fallback.textContent = initial;
  avatar.appendChild(fallback);
  const iconUrl = storeEntryIconUrl(entry);
  if (iconUrl) {
    const img = document.createElement("img");
    img.alt = "";
    img.className = "h-full w-full object-cover";
    img.style.display = "none";
    img.addEventListener("load", () => {
      fallback.remove();
      img.style.display = "";
    });
    img.addEventListener("error", () => {
      img.remove();
    });
    img.src = iconUrl;
    avatar.appendChild(img);
  }
  return avatar;
}

function storeEntryIconUrl(entry: TweakStoreEntryView): string | null {
  const iconUrl = entry.manifest.iconUrl?.trim();
  if (!iconUrl) return null;
  if (/^(https?:|data:)/i.test(iconUrl)) return iconUrl;
  const rel = iconUrl.replace(/^\.?\//, "");
  if (!rel || rel.startsWith("../")) return null;
  return `https://raw.githubusercontent.com/${entry.repo}/${entry.approvedCommitSha}/${rel}`;
}

function sidebarUpdatePillButton(): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.dataset.codexppSidebarUpdate = "true";
  btn.className =
    "user-select-none no-drag cursor-interaction inline-flex shrink-0 items-center justify-center whitespace-nowrap";
  Object.assign(btn.style, {
    display: "none",
    height: "20px",
    borderRadius: "9999px",
    border: "0",
    background: "#0A84FF",
    color: "#FFFFFF",
    padding: "0 8px",
    fontSize: "10px",
    fontWeight: "700",
    lineHeight: "20px",
    letterSpacing: "0",
    textTransform: "none",
    boxShadow: "0 1px 2px rgba(0, 0, 0, 0.18)",
  });
  btn.textContent = "Update";
  btn.title = "Open Codex++ update";
  btn.addEventListener("mouseenter", () => {
    btn.style.background = "#0071E3";
  });
  btn.addEventListener("mouseleave", () => {
    btn.style.background = "#0A84FF";
  });
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    void ipcRenderer.invoke("codexpp:open-external", btn.dataset.codexppReleaseUrl || CODEX_PLUSPLUS_RELEASES_URL);
  });
  return btn;
}

function refreshSidebarCodexPlusPlusUpdateButton(force = false): void {
  const btn = state.codexPlusPlusUpdateButton;
  if (!btn) return;
  void ipcRenderer
    .invoke("codexpp:check-codexpp-update", force)
    .then((check) => setSidebarCodexPlusPlusUpdateButton(check as CodexPlusPlusUpdateCheck))
    .catch((e) => {
      plog("Codex++ sidebar release check failed", String(e));
      setSidebarCodexPlusPlusUpdateButton(null);
    });
}

function setSidebarCodexPlusPlusUpdateButton(check: CodexPlusPlusUpdateCheck | null): void {
  const btn = state.codexPlusPlusUpdateButton;
  if (!btn) return;
  const updateAvailable = check?.updateAvailable === true;
  btn.style.display = updateAvailable ? "inline-flex" : "none";
  btn.hidden = !updateAvailable;
  btn.dataset.codexppReleaseUrl = check?.releaseUrl || CODEX_PLUSPLUS_RELEASES_URL;
  btn.title =
    updateAvailable && check?.latestVersion
      ? `Open Codex++ ${check.latestVersion} update`
      : "Open Codex++ update";
}

function updateStoreUpdateBadge(count: number | null): void {
  const badge = state.navGroup?.querySelector<HTMLElement>("[data-codexpp-store-update-badge]");
  if (!badge) return;
  badge.dataset.codexppStoreUpdateCount = count === null ? "" : String(count);
  applyStoreUpdateBadgeStyle(badge, count);
  badge.hidden = count === null || count <= 0;
  badge.textContent = count && count > 0 ? String(count) : "";
  badge.title =
    count && count > 0
      ? `${count} installed tweak${count === 1 ? "" : "s"} can be updated`
      : "Installed tweaks are up to date";
}

function applyStoreUpdateBadgeStyle(badge: HTMLElement, count: number | null): void {
  const hasUpdates = !!count && count > 0;
  Object.assign(badge.style, {
    minWidth: "24px",
    height: "20px",
    borderRadius: "9999px",
    border: "0",
    background: hasUpdates ? "#0A84FF" : "transparent",
    color: "#FFFFFF",
    padding: "0 7px",
    fontSize: "12px",
    fontWeight: "700",
    lineHeight: "20px",
    letterSpacing: "0",
    boxShadow: hasUpdates ? "0 1px 2px rgba(0, 0, 0, 0.22)" : "none",
  });
}

function currentStoreUpdateBadgeCount(): number {
  const badge = state.navGroup?.querySelector<HTMLElement>("[data-codexpp-store-update-badge]");
  const raw = badge?.dataset.codexppStoreUpdateCount;
  const parsed = raw ? Number(raw) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

function outdatedInstalledStoreCount(entries: TweakStoreEntryView[]): number {
  return entries.filter((entry) => !!entry.installed && entry.installed.version !== entry.manifest.version).length;
}

function storeToolbarButton(
  label: string,
  onClick: () => void,
  variant: "primary" | "secondary" = "secondary",
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className =
    variant === "primary"
      ? "border-token-border user-select-none no-drag cursor-interaction flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-token-border bg-token-bg-fog px-2 py-0 text-sm text-token-button-tertiary-foreground enabled:hover:bg-token-list-hover-background disabled:cursor-not-allowed disabled:opacity-40"
      : "border-token-border user-select-none no-drag cursor-interaction flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-transparent bg-token-foreground/5 px-2 py-0 text-sm text-token-foreground enabled:hover:bg-token-foreground/10 disabled:cursor-not-allowed disabled:opacity-40";
  btn.textContent = label;
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return btn;
}

function storeIconButton(
  iconSvg: string,
  label: string,
  onClick: () => void,
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className =
    "border-token-border user-select-none no-drag cursor-interaction flex h-8 w-8 items-center justify-center rounded-lg border border-transparent bg-token-foreground/5 p-0 text-token-foreground enabled:hover:bg-token-foreground/10 disabled:cursor-not-allowed disabled:opacity-40";
  appendSvgHtml(btn, iconSvg);
  btn.setAttribute("aria-label", label);
  btn.title = label;
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return btn;
}

function verifiedSafeBadge(): HTMLElement {
  const badge = document.createElement("span");
  badge.className =
    "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-token-border/30 bg-transparent px-2 text-xs font-medium text-token-description-foreground";
  appendSvgHtml(
    badge,
    `<svg width="13" height="13" viewBox="0 0 14 14" fill="none" class="text-blue-500" aria-hidden="true">` +
    `<path d="M7 1.75 11.25 3.4v3.2c0 2.6-1.65 4.25-4.25 5.4-2.6-1.15-4.25-2.8-4.25-5.4V3.4L7 1.75Z" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round"/>` +
    `<path d="M4.85 7.05 6.3 8.45l2.85-3.05" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`,
  );
  const text = document.createElement("span");
  text.textContent = "Verified as safe";
  badge.appendChild(text);
  return badge;
}

function tweakStoreVersionBadge(entry: TweakStoreEntryView, installedOverride?: string): HTMLElement {
  const installed = installedOverride ?? entry.installed?.version ?? null;
  const latest = entry.manifest.version;
  const hasUpdate = !!installed && installed !== latest;
  const badge = storeVersionBadgeShell(hasUpdate);
  const label = document.createElement("span");
  label.className = "truncate";
  label.textContent = installed
    ? `Installed v${installed} · Latest v${latest}`
    : `Latest v${latest}`;
  badge.title = installed
    ? `Installed version ${installed}. Latest approved version ${latest}.`
    : `Latest approved version ${latest}.`;
  badge.appendChild(label);
  return badge;
}

function storeVersionBadgeShell(hasUpdate: boolean): HTMLElement {
  const badge = document.createElement("span");
  badge.className = [
    "inline-flex h-8 min-w-0 max-w-full items-center rounded-lg border px-2.5 text-xs font-medium",
    hasUpdate
      ? "border-blue-500/30 bg-blue-500/10 text-token-foreground"
      : "border-token-border/40 bg-token-foreground/5 text-token-description-foreground",
  ].join(" ");
  return badge;
}

function storeStatusPill(label: string, tone: "neutral" | "info" = "neutral"): HTMLElement {
  const pill = document.createElement("span");
  pill.className = [
    "inline-flex h-8 items-center justify-center whitespace-nowrap rounded-lg px-3 text-sm font-medium",
    tone === "info"
      ? "border border-blue-500/30 bg-blue-500/10 text-token-foreground"
      : "bg-token-foreground/5 text-token-description-foreground",
  ].join(" ");
  pill.textContent = label;
  return pill;
}

function storeInstallButton(label: string, onClick: (button: HTMLButtonElement) => void): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className =
    storeInstallButtonClass();
  btn.textContent = label;
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick(btn);
  });
  return btn;
}

function storeInstallButtonClass(extra = ""): string {
  return [
    "border-token-border user-select-none no-drag cursor-interaction flex h-8 min-w-[82px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-blue-500/40 bg-blue-500 px-3 py-0 text-sm font-medium text-token-foreground shadow-sm transition-colors enabled:hover:bg-blue-600 disabled:cursor-not-allowed disabled:opacity-80",
    extra,
  ].filter(Boolean).join(" ");
}

function showStoreButtonLoading(button: HTMLButtonElement, label: string): void {
  button.className = storeInstallButtonClass();
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.replaceChildren();
  appendSvgHtml(
    button,
    `<svg class="animate-spin" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">` +
    `<circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="2" opacity=".25"/>` +
    `<path d="M13.5 8A5.5 5.5 0 0 0 8 2.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>` +
    `</svg>`,
  );
  const text = document.createElement("span");
  text.textContent = label;
  button.appendChild(text);
}

function showStoreButtonInstalled(button: HTMLButtonElement): void {
  button.className = storeInstallButtonClass("border-blue-500 bg-blue-500");
  button.disabled = true;
  button.removeAttribute("aria-busy");
  button.replaceChildren();
  appendSvgHtml(
    button,
    `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">` +
    `<path d="M3.75 8.15 6.65 11 12.25 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>` +
    `</svg>`,
  );
  const text = document.createElement("span");
  text.textContent = "Installed";
  button.appendChild(text);
}

function resetStoreInstallButton(button: HTMLButtonElement, label: string): void {
  button.className = storeInstallButtonClass();
  button.disabled = false;
  button.removeAttribute("aria-busy");
  button.textContent = label;
}

function showStoreToast(message: string): void {
  let host = document.querySelector<HTMLElement>("[data-codexpp-store-toast-host]");
  if (!host) {
    host = document.createElement("div");
    host.dataset.codexppStoreToastHost = "true";
    host.className = "pointer-events-none fixed bottom-5 right-5 z-[9999] flex flex-col items-end gap-2";
    document.body.appendChild(host);
  }
  const toast = document.createElement("div");
  toast.className =
    "translate-y-2 rounded-xl border border-token-border/50 bg-token-main-surface-primary px-3 py-2 text-sm font-medium text-token-foreground opacity-0 shadow-lg transition-all duration-200";
  toast.textContent = message;
  host.appendChild(toast);
  requestAnimationFrame(() => {
    toast.classList.remove("translate-y-2", "opacity-0");
  });
  setTimeout(() => {
    toast.classList.add("translate-y-2", "opacity-0");
    setTimeout(() => {
      toast.remove();
      if (host && host.childElementCount === 0) host.remove();
    }, 220);
  }, 2600);
}

function storeMessageCard(title: string, description?: string): HTMLElement {
  const card = document.createElement("div");
  card.className =
    "border-token-border/40 flex min-h-[84px] flex-col justify-center gap-1 rounded-2xl border p-4 text-sm";
  const t = document.createElement("div");
  t.className = "font-medium text-token-text-primary";
  t.textContent = title;
  card.appendChild(t);
  if (description) {
    const d = document.createElement("div");
    d.className = "text-token-text-secondary";
    d.textContent = description;
    card.appendChild(d);
  }
  return card;
}

function renderTweaksPage(sectionsWrap: HTMLElement): void {
  const openBtn = openInPlaceButton("Open Tweaks Folder", () => {
    void ipcRenderer.invoke("codexpp:reveal", tweaksPath());
  });
  const reloadBtn = openInPlaceButton("Force Reload", () => {
    // Full page refresh — same as DevTools Cmd-R / our CDP Page.reload.
    // Main re-discovers tweaks first so the new renderer comes up with a
    // fresh tweak set; then location.reload restarts the renderer so the
    // preload re-initializes against it.
    void ipcRenderer
      .invoke("codexpp:reload-tweaks")
      .catch((e) => plog("force reload (main) failed", String(e)))
      .finally(() => {
        location.reload();
      });
  });
  // Drop the diagonal-arrow icon from the reload button — it implies "open
  // out of app" which doesn't fit. Replace its trailing svg with a refresh.
  const reloadSvg = reloadBtn.querySelector("svg");
  if (reloadSvg) {
    const icon = svgElement(
      `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="icon-2xs" aria-hidden="true">` +
      `<path d="M4 10a6 6 0 0 1 10.24-4.24L16 7.5M16 4v3.5h-3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<path d="M16 10a6 6 0 0 1-10.24 4.24L4 12.5M4 16v-3.5h3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>` +
      `</svg>`,
    );
    if (icon) reloadSvg.replaceWith(icon);
  }

  const trailing = document.createElement("div");
  trailing.className = "flex items-center gap-2";
  trailing.appendChild(reloadBtn);
  trailing.appendChild(openBtn);

  if (state.listedTweaks.length === 0) {
    const section = document.createElement("section");
    section.className = "flex flex-col gap-2";
    section.appendChild(sectionTitle("Installed Tweaks", trailing));
    const card = roundedCard();
    card.appendChild(
      rowSimple(
        "No tweaks installed",
        `Drop a tweak folder into ${tweaksPath()} and reload.`,
      ),
    );
    section.appendChild(card);
    sectionsWrap.appendChild(section);
    return;
  }

  // Group registered SettingsSections by tweak id (prefix split at ":").
  const sectionsByTweak = new Map<string, SettingsSection[]>();
  for (const s of state.sections.values()) {
    const tweakId = s.id.split(":")[0];
    if (!sectionsByTweak.has(tweakId)) sectionsByTweak.set(tweakId, []);
    sectionsByTweak.get(tweakId)!.push(s);
  }

  const pagesByTweak = new Map<string, RegisteredPage[]>();
  for (const p of state.pages.values()) {
    if (!pagesByTweak.has(p.tweakId)) pagesByTweak.set(p.tweakId, []);
    pagesByTweak.get(p.tweakId)!.push(p);
  }

  const wrap = document.createElement("section");
  wrap.className = "flex flex-col gap-2";
  wrap.appendChild(sectionTitle("Installed Tweaks", trailing));

  const card = roundedCard();
  for (const t of state.listedTweaks) {
    card.appendChild(
      tweakRow(
        t,
        sectionsByTweak.get(t.manifest.id) ?? [],
        pagesByTweak.get(t.manifest.id) ?? [],
      ),
    );
  }
  wrap.appendChild(card);
  sectionsWrap.appendChild(wrap);
}

function tweakRow(
  t: ListedTweak,
  sections: SettingsSection[],
  pages: RegisteredPage[],
): HTMLElement {
  const m = t.manifest;

  // Outer cell wraps the header row + (optional) nested sections so the
  // parent card's divider stays between *tweaks*, not between header and
  // body of the same tweak.
  const cell = document.createElement("div");
  cell.className = "flex flex-col";
  if (!t.enabled) cell.style.opacity = "0.7";

  const header = document.createElement("div");
  header.className = "flex items-start justify-between gap-4 p-3";

  const left = document.createElement("div");
  left.className = "flex min-w-0 flex-1 items-start gap-3";

  // ── Avatar ─────────────────────────────────────────────────────────────
  const avatar = document.createElement("div");
  avatar.className =
    "flex shrink-0 items-center justify-center rounded-md border border-token-border overflow-hidden text-token-text-secondary";
  avatar.style.width = "56px";
  avatar.style.height = "56px";
  avatar.style.backgroundColor = "var(--color-token-bg-fog, transparent)";
  if (m.iconUrl) {
    const img = document.createElement("img");
    img.alt = "";
    img.className = "size-full object-contain";
    // Initial: show fallback initial in case the icon fails to load.
    const initial = (m.name?.[0] ?? "?").toUpperCase();
    const fallback = document.createElement("span");
    fallback.className = "text-xl font-medium";
    fallback.textContent = initial;
    avatar.appendChild(fallback);
    img.style.display = "none";
    img.addEventListener("load", () => {
      fallback.remove();
      img.style.display = "";
    });
    img.addEventListener("error", () => {
      img.remove();
    });
    void resolveIconUrl(m.iconUrl, t.dir).then((url) => {
      if (url) img.src = url;
      else img.remove();
    });
    avatar.appendChild(img);
  } else {
    const initial = (m.name?.[0] ?? "?").toUpperCase();
    const span = document.createElement("span");
    span.className = "text-xl font-medium";
    span.textContent = initial;
    avatar.appendChild(span);
  }
  left.appendChild(avatar);

  // ── Text stack ────────────────────────────────────────────────────────
  const stack = document.createElement("div");
  stack.className = "flex min-w-0 flex-col gap-0.5";

  const titleRow = document.createElement("div");
  titleRow.className = "flex items-center gap-2";
  const name = document.createElement("div");
  name.className = "min-w-0 text-sm font-medium text-token-text-primary";
  name.textContent = m.name;
  titleRow.appendChild(name);
  if (m.version) {
    const ver = document.createElement("span");
    ver.className =
      "text-token-text-secondary text-xs font-normal tabular-nums";
    ver.textContent = `v${m.version}`;
    titleRow.appendChild(ver);
  }
  if (t.update?.updateAvailable) {
    const badge = document.createElement("span");
    badge.className =
      "rounded-full border border-token-border bg-token-foreground/5 px-2 py-0.5 text-[11px] font-medium text-token-text-primary";
    badge.textContent = "Update Available";
    titleRow.appendChild(badge);
  }
  stack.appendChild(titleRow);

  if (m.description) {
    const desc = document.createElement("div");
    desc.className = "text-token-text-secondary min-w-0 text-sm";
    desc.textContent = m.description;
    stack.appendChild(desc);
  }

  const meta = document.createElement("div");
  meta.className = "flex items-center gap-2 text-xs text-token-text-secondary";
  const authorEl = renderAuthor(m.author);
  if (authorEl) meta.appendChild(authorEl);
  if (m.githubRepo) {
    if (meta.children.length > 0) meta.appendChild(dot());
    const repo = document.createElement("button");
    repo.type = "button";
    repo.className = "inline-flex text-token-text-link-foreground hover:underline";
    repo.textContent = m.githubRepo;
    repo.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void ipcRenderer.invoke("codexpp:open-external", `https://github.com/${m.githubRepo}`);
    });
    meta.appendChild(repo);
  }
  if (m.homepage) {
    if (meta.children.length > 0) meta.appendChild(dot());
    const link = document.createElement("a");
    link.href = m.homepage;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.className = "inline-flex text-token-text-link-foreground hover:underline";
    link.textContent = "Homepage";
    meta.appendChild(link);
  }
  if (meta.children.length > 0) stack.appendChild(meta);

  // Tags row (if any) — small pill chips below the meta line.
  if (m.tags && m.tags.length > 0) {
    const tagsRow = document.createElement("div");
    tagsRow.className = "flex flex-wrap items-center gap-1 pt-0.5";
    for (const tag of m.tags) {
      const pill = document.createElement("span");
      pill.className =
        "rounded-full border border-token-border bg-token-foreground/5 px-2 py-0.5 text-[11px] text-token-text-secondary";
      pill.textContent = tag;
      tagsRow.appendChild(pill);
    }
    stack.appendChild(tagsRow);
  }

  left.appendChild(stack);
  header.appendChild(left);

  // ── Toggle ────────────────────────────────────────────────────────────
  const right = document.createElement("div");
  right.className = "flex shrink-0 items-center gap-2 pt-0.5";
  if (t.enabled && pages.length > 0) {
    const configureBtn = compactButton("Configure", () => {
      activatePage({ kind: "registered", id: pages[0]!.id });
    });
    configureBtn.title = pages.length === 1
      ? `Open ${pages[0]!.page.title}`
      : `Open ${pages.map((p) => p.page.title).join(", ")}`;
    right.appendChild(configureBtn);
  }
  if (t.update?.updateAvailable && t.update.releaseUrl) {
    right.appendChild(
      compactButton("Review Release", () => {
        void ipcRenderer.invoke("codexpp:open-external", t.update!.releaseUrl);
      }),
    );
  }
  right.appendChild(
    switchControl(t.enabled, async (next) => {
      await ipcRenderer.invoke("codexpp:set-tweak-enabled", m.id, next);
      // The main process broadcasts a reload which will re-fetch the list
      // and re-render. We don't optimistically toggle to avoid drift.
    }),
  );
  header.appendChild(right);

  cell.appendChild(header);

  // If the tweak is enabled and registered settings sections, render those
  // bodies as nested rows beneath the header inside the same cell.
  if (t.enabled && sections.length > 0) {
    const nested = document.createElement("div");
    nested.className =
      "flex flex-col divide-y-[0.5px] divide-token-border border-t-[0.5px] border-token-border";
    for (const s of sections) {
      const body = document.createElement("div");
      body.className = "p-3";
      try {
        s.render(body);
      } catch (e) {
        body.textContent = `Error rendering tweak section: ${(e as Error).message}`;
      }
      nested.appendChild(body);
    }
    cell.appendChild(nested);
  }

  return cell;
}

function renderAuthor(author: TweakManifest["author"]): HTMLElement | null {
  if (!author) return null;
  const wrap = document.createElement("span");
  wrap.className = "inline-flex items-center gap-1";
  if (typeof author === "string") {
    wrap.textContent = `by ${author}`;
    return wrap;
  }
  wrap.appendChild(document.createTextNode("by "));
  if (author.url) {
    const a = document.createElement("a");
    a.href = author.url;
    a.target = "_blank";
    a.rel = "noreferrer";
    a.className = "inline-flex text-token-text-link-foreground hover:underline";
    a.textContent = author.name;
    wrap.appendChild(a);
  } else {
    const span = document.createElement("span");
    span.textContent = author.name;
    wrap.appendChild(span);
  }
  return wrap;
}

function openPublishTweakDialog(): void {
  const existing = document.querySelector<HTMLElement>("[data-codexpp-publish-dialog]");
  existing?.remove();

  const overlay = document.createElement("div");
  overlay.dataset.codexppPublishDialog = "true";
  overlay.className = "fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 p-4";

  const dialog = document.createElement("div");
  dialog.className =
    "flex w-full max-w-xl flex-col gap-4 rounded-lg border border-token-border bg-token-main-surface-primary p-4 shadow-xl";
  overlay.appendChild(dialog);

  const header = document.createElement("div");
  header.className = "flex items-start justify-between gap-3";
  const titleStack = document.createElement("div");
  titleStack.className = "flex min-w-0 flex-col gap-1";
  const title = document.createElement("div");
  title.className = "text-base font-medium text-token-text-primary";
  title.textContent = "Publish Tweak";
  const subtitle = document.createElement("div");
  subtitle.className = "text-sm text-token-text-secondary";
  subtitle.textContent = "Submit a GitHub repo for admin review. Codex++ records the exact commit admins must review and pin.";
  titleStack.appendChild(title);
  titleStack.appendChild(subtitle);
  header.appendChild(titleStack);
  header.appendChild(compactButton("Dismiss", () => overlay.remove()));
  dialog.appendChild(header);

  const repoInput = document.createElement("input");
  repoInput.type = "text";
  repoInput.placeholder = "owner/repo or https://github.com/owner/repo";
  repoInput.className =
    "h-10 rounded-lg border border-token-border bg-transparent px-3 text-sm text-token-text-primary focus:outline-none";
  dialog.appendChild(repoInput);

  const status = document.createElement("div");
  status.className = "min-h-5 text-sm text-token-text-secondary";
  status.textContent = "The manifest should include an iconUrl suitable for the store.";
  dialog.appendChild(status);

  const actions = document.createElement("div");
  actions.className = "flex items-center justify-end gap-2";
  const submit = compactButton("Open Review Issue", () => {
    void submitPublishTweak(repoInput, status);
  });
  actions.appendChild(submit);
  dialog.appendChild(actions);

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.remove();
  });
  document.body.appendChild(overlay);
  repoInput.focus();
}

async function submitPublishTweak(
  repoInput: HTMLInputElement,
  status: HTMLElement,
): Promise<void> {
  status.className = "min-h-5 text-sm text-token-text-secondary";
  status.textContent = "Resolving the repo commit to review.";
  try {
    const submission = await ipcRenderer.invoke(
      "codexpp:prepare-tweak-store-submission",
      repoInput.value,
    ) as TweakStorePublishSubmission;
    const url = buildTweakPublishIssueUrl(submission);
    await ipcRenderer.invoke("codexpp:open-external", url);
    status.textContent = `GitHub review issue opened for ${submission.commitSha.slice(0, 7)}.`;
  } catch (e) {
    status.className = "min-h-5 text-sm text-token-charts-red";
    status.textContent = String((e as Error).message ?? e);
  }
}

// ───────────────────────────────────────────────────────────── components ──

/** The full panel shell (toolbar + scroll + heading + sections wrap). */
function panelShell(
  title: string,
  subtitle?: string,
  options?: { wide?: boolean },
): {
  outer: HTMLElement;
  sectionsWrap: HTMLElement;
  subtitle?: HTMLElement;
  headerActions: HTMLElement;
  headerTitleActions: HTMLElement;
} {
  const outer = document.createElement("div");
  outer.className = "main-surface flex h-full min-h-0 flex-col";

  const toolbar = document.createElement("div");
  toolbar.className =
    "draggable flex items-center px-panel electron:h-toolbar extension:h-toolbar-sm";
  outer.appendChild(toolbar);

  const scroll = document.createElement("div");
  scroll.className = "flex-1 overflow-y-auto p-panel";
  outer.appendChild(scroll);

  const inner = document.createElement("div");
  inner.className =
    options?.wide
      ? "mx-auto flex w-full max-w-5xl flex-col electron:min-w-[calc(320px*var(--codex-window-zoom))]"
      : "mx-auto flex w-full flex-col max-w-2xl electron:min-w-[calc(320px*var(--codex-window-zoom))]";
  scroll.appendChild(inner);

  const headerWrap = document.createElement("div");
  headerWrap.className = "flex items-center justify-between gap-3 pb-panel";
  const headerInner = document.createElement("div");
  headerInner.className = "flex min-w-0 flex-1 flex-col gap-1.5 pb-panel";
  const titleLine = document.createElement("div");
  titleLine.className = "flex min-w-0 items-center gap-2";
  const heading = document.createElement("div");
  heading.className = "electron:heading-lg heading-base truncate";
  heading.textContent = title;
  titleLine.appendChild(heading);
  const headerTitleActions = document.createElement("div");
  headerTitleActions.className = "flex shrink-0 items-center gap-2";
  titleLine.appendChild(headerTitleActions);
  headerInner.appendChild(titleLine);
  let subtitleElement: HTMLElement | undefined;
  if (subtitle) {
    const sub = document.createElement("div");
    sub.className = "text-token-text-secondary text-sm";
    sub.textContent = subtitle;
    headerInner.appendChild(sub);
    subtitleElement = sub;
  }
  headerWrap.appendChild(headerInner);
  const headerActions = document.createElement("div");
  headerActions.className = "flex shrink-0 items-center gap-2";
  headerWrap.appendChild(headerActions);
  inner.appendChild(headerWrap);

  const sectionsWrap = document.createElement("div");
  sectionsWrap.className = "flex flex-col gap-[var(--padding-panel)]";
  inner.appendChild(sectionsWrap);

  return { outer, sectionsWrap, subtitle: subtitleElement, headerActions, headerTitleActions };
}

function sectionTitle(text: string, trailing?: HTMLElement): HTMLElement {
  const titleRow = document.createElement("div");
  titleRow.className =
    "flex h-toolbar items-center justify-between gap-2 px-0 py-0";
  const titleInner = document.createElement("div");
  titleInner.className = "flex min-w-0 flex-1 flex-col gap-1";
  const t = document.createElement("div");
  t.className = "text-base font-medium text-token-text-primary";
  t.textContent = text;
  titleInner.appendChild(t);
  titleRow.appendChild(titleInner);
  if (trailing) {
    const right = document.createElement("div");
    right.className = "flex items-center gap-2";
    right.appendChild(trailing);
    titleRow.appendChild(right);
  }
  return titleRow;
}

/**
 * Codex's "Open config.toml"-style trailing button: ghost border, muted
 * label, top-right diagonal arrow icon. Markup mirrors Configuration panel.
 */
function openInPlaceButton(label: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className =
    "border-token-border user-select-none no-drag cursor-interaction flex items-center gap-1 border whitespace-nowrap focus:outline-none disabled:cursor-not-allowed disabled:opacity-40 rounded-lg text-token-description-foreground enabled:hover:bg-token-list-hover-background data-[state=open]:bg-token-list-hover-background border-transparent h-token-button-composer px-2 py-0 text-base leading-[18px]";
  btn.textContent = label;
  appendSvgHtml(
    btn,
    `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" class="icon-2xs" aria-hidden="true">` +
    `<path d="M14.3349 13.3301V6.60645L5.47065 15.4707C5.21095 15.7304 4.78895 15.7304 4.52925 15.4707C4.26955 15.211 4.26955 14.789 4.52925 14.5293L13.3935 5.66504H6.66011C6.29284 5.66504 5.99507 5.36727 5.99507 5C5.99507 4.63273 6.29284 4.33496 6.66011 4.33496H14.9999L15.1337 4.34863C15.4369 4.41057 15.665 4.67857 15.665 5V13.3301C15.6649 13.6973 15.3672 13.9951 14.9999 13.9951C14.6327 13.9951 14.335 13.6973 14.3349 13.3301Z" fill="currentColor"></path>` +
    `</svg>`,
  );
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return btn;
}

function compactButton(label: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className =
    "border-token-border user-select-none no-drag cursor-interaction inline-flex h-8 items-center whitespace-nowrap rounded-lg border px-2 text-sm text-token-text-primary enabled:hover:bg-token-list-hover-background disabled:cursor-not-allowed disabled:opacity-40";
  btn.textContent = label;
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return btn;
}

function roundedCard(): HTMLElement {
  const card = document.createElement("div");
  card.className =
    "border-token-border flex flex-col divide-y-[0.5px] divide-token-border rounded-lg border";
  card.setAttribute(
    "style",
    "background-color: var(--color-background-panel, var(--color-token-bg-fog));",
  );
  return card;
}

function rowSimple(title: string | undefined, description?: string): HTMLElement {
  const row = document.createElement("div");
  row.className = "flex items-center justify-between gap-4 p-3";
  const left = document.createElement("div");
  left.className = "flex min-w-0 items-center gap-3";
  const stack = document.createElement("div");
  stack.className = "flex min-w-0 flex-col gap-1";
  if (title) {
    const t = document.createElement("div");
    t.className = "min-w-0 text-sm text-token-text-primary";
    t.textContent = title;
    stack.appendChild(t);
  }
  if (description) {
    const d = document.createElement("div");
    d.className = "text-token-text-secondary min-w-0 text-sm";
    d.textContent = description;
    stack.appendChild(d);
  }
  left.appendChild(stack);
  row.appendChild(left);
  return row;
}

/**
 * Codex-styled toggle switch. Markup mirrors the General > Permissions row
 * switch we captured: outer button (role=switch), inner pill, sliding knob.
 */
function switchControl(
  initial: boolean,
  onChange: (next: boolean) => void | Promise<void>,
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute("role", "switch");

  const pill = document.createElement("span");
  pill.setAttribute("aria-hidden", "true");
  const knob = document.createElement("span");
  knob.className =
    "rounded-full border border-control-thumb-on-accent bg-control-thumb-on-accent shadow-sm transition-transform duration-200 ease-out h-4 w-4";
  pill.appendChild(knob);

  const apply = (on: boolean): void => {
    btn.setAttribute("aria-checked", String(on));
    btn.dataset.state = on ? "checked" : "unchecked";
    btn.className =
      "inline-flex items-center text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:rounded-full cursor-interaction";
    pill.className = `relative inline-flex shrink-0 items-center rounded-full transition-colors duration-200 ease-out h-5 w-8 ${
      on ? "bg-chart-blue bg-token-charts-blue" : "bg-text/10 bg-token-foreground/20"
    }`;
    pill.dataset.state = on ? "checked" : "unchecked";
    knob.dataset.state = on ? "checked" : "unchecked";
    knob.style.transform = on ? "translateX(14px)" : "translateX(2px)";
  };
  apply(initial);

  btn.appendChild(pill);
  btn.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const next = btn.getAttribute("aria-checked") !== "true";
    apply(next);
    btn.disabled = true;
    try {
      await onChange(next);
    } finally {
      btn.disabled = false;
    }
  });
  return btn;
}

function dot(): HTMLElement {
  const s = document.createElement("span");
  s.className = "text-token-description-foreground";
  s.textContent = "·";
  return s;
}

async function resolveIconUrl(
  url: string,
  tweakDir: string,
): Promise<string | null> {
  if (/^(https?:|data:)/.test(url)) return url;
  // Relative path → ask main to read the file and return a data: URL.
  // Renderer is sandboxed so file:// won't load directly.
  const rel = url.startsWith("./") ? url.slice(2) : url;
  try {
    return (await ipcRenderer.invoke(
      "codexpp:read-tweak-asset",
      tweakDir,
      rel,
    )) as string;
  } catch (e) {
    plog("icon load failed", { url, tweakDir, err: String(e) });
    return null;
  }
}

// ─────────────────────────────────────────────────────── DOM heuristics ──

function findSidebarItemsGroup(
  root: ParentNode | null = settingsRoot,
  selector = "aside,nav,[role='navigation'],div",
): HTMLElement | null {
  if (!root) return null;
  const cached = cachedSidebarItemsGroup();
  if (cached && root.contains(cached)) return cached;

  const scope = root instanceof HTMLElement && root.matches(SETTINGS_DIALOG)
    ? root.querySelector<HTMLElement>(".settings-dialog-sidebar") ?? root
    : root;
  const candidates = Array.from(scope.querySelectorAll<HTMLElement>(selector));
  if (scope instanceof HTMLElement && scope.matches(selector)) candidates.unshift(scope);

  let best: HTMLElement | null = null;
  let bestScore = -1;
  let bestArea = Number.POSITIVE_INFINITY;

  for (const candidate of candidates) {
    if (candidate.dataset.codexpp) continue;
    if (!isSettingsSidebarCandidate(candidate)) continue;

    const labels = codexPpSettingsLabelsFrom(candidate);
    const score = codexPpSettingsLabelScore(labels);
    const rect = candidate.getBoundingClientRect();
    const area = rect.width * rect.height;
    const weighted = score.core * 100 + score.total;

    if (weighted > bestScore || (weighted === bestScore && area < bestArea)) {
      best = candidate;
      bestScore = weighted;
      bestArea = area;
    }
  }

  return best;
}

function cachedSidebarItemsGroup(): HTMLElement | null {
  const candidates = [
    state.sidebarRoot,
    state.navGroup?.parentElement ?? null,
    state.pagesGroup?.parentElement ?? null,
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    if (!candidate.isConnected) continue;
    if (isSettingsSidebarCandidate(candidate)) return candidate;
  }

  return null;
}

function removeMisplacedSettingsGroups(): void {
  const groups = settingsRoot!.querySelectorAll<HTMLElement>(
    "[data-codexpp='nav-group'], [data-codexpp='pages-group'], [data-codexpp='native-nav-header']",
  );
  for (const group of Array.from(groups)) {
    if (isCodexPpInjectedSettingsGroupPlacementValid(group)) continue;
    if (group === state.navGroup || group === state.pagesGroup || group === state.nativeNavHeader
      || state.sidebarRoot?.contains(group)) {
      clearSettingsUi();
      return;
    }
    resetCodexPpInjectedSettingsGroupState(group);
    group.remove();
  }
}

function isCodexPpInjectedSettingsGroupPlacementValid(group: HTMLElement): boolean {
  if (isForbiddenSettingsSidebarSurface(group)) return false;

  let node = group.parentElement;
  for (let depth = 0; node && depth < 4; depth++) {
    if (isForbiddenSettingsSidebarSurface(node)) return false;
    if (isSettingsSidebarCandidate(node)) return true;
    node = node.parentElement;
  }

  return false;
}

function resetCodexPpInjectedSettingsGroupState(group: HTMLElement): void {
  if (state.navGroup === group || (state.navGroup && group.contains(state.navGroup))) {
    state.navGroup = null;
    state.navButtons = null;
    state.codexPlusPlusUpdateButton = null;
  }
  if (state.pagesGroup === group || (state.pagesGroup && group.contains(state.pagesGroup))) {
    state.pagesGroup = null;
    state.pagesGroupKey = null;
    for (const p of state.pages.values()) p.navButton = null;
  }
  if (state.nativeNavHeader === group || (state.nativeNavHeader && group.contains(state.nativeNavHeader))) {
    state.nativeNavHeader = null;
  }
  if (state.sidebarRoot && state.sidebarRoot.contains(group)) {
    state.sidebarRoot = null;
  }
}

function findContentArea(): HTMLElement | null {
  const sidebar = findSidebarItemsGroup();
  if (!sidebar) return null;
  const dialog = sidebar.closest<HTMLElement>('.settings-dialog');
  const dialogSidebar = sidebar.closest<HTMLElement>('.settings-dialog-sidebar');
  if (dialog || dialogSidebar) {
    // 新版弹窗的内容面板位于整个侧栏旁，不能从侧栏内部滚动列表寻找兄弟节点。
    const row = dialogSidebar?.parentElement;
    const candidates = dialog && row && dialog.contains(row) && sidebar.closest('[role="dialog"]') === dialog
      ? Array.from(row.children)
        .filter((child): child is HTMLElement => child instanceof HTMLElement)
        .filter((child) => child.matches('[data-settings-panel]') &&
          child.closest('.settings-dialog') === dialog &&
          child.closest('[role="dialog"]') === dialog &&
          !child.contains(sidebar) && isVisibleSettingsContent(child, dialog))
      : [];
    if (candidates.length === 1) return candidates[0];
    plog("content area rejected", {
      reason: candidates.length ? "ambiguous settings dialog panels" : "no visible settings dialog panel",
    });
    return null;
  }
  const workspaceRow = sidebar.closest<HTMLElement>('[data-app-shell-workspace-row]');
  if (workspaceRow) {
    const surfaces = Array.from(
      workspaceRow.querySelectorAll<HTMLElement>('[data-app-shell-main-surface="default"]'),
    ).filter((surface) =>
      surface.closest('[data-app-shell-workspace-row]') === workspaceRow &&
      !surface.contains(sidebar) && !sidebar.contains(surface));
    const areas = surfaces.flatMap((surface) =>
      Array.from(surface.querySelectorAll<HTMLElement>('[data-app-shell-focus-area="main"]'))
        .filter((area) => area.closest('[data-app-shell-main-surface="default"]') === surface)
        .filter((area) => isVisibleSettingsContent(area, workspaceRow)));
    if (areas.length === 1) return areas[0];
    plog("content area rejected", {
      reason: areas.length === 0 ? "no visible native main in settings row" : "ambiguous native main in settings row",
    });
    return null;
  }

  const navRoot = sidebar.closest<HTMLElement>('nav, aside, [role="navigation"], .overflow-y-auto');
  const legacyRow = navRoot?.parentElement;
  if (!navRoot || !isSettingsSidebarCandidate(navRoot) || !legacyRow || legacyRow === document.body) {
    plog("content area rejected", { reason: "no identifiable legacy settings row" });
    return null;
  }
  const candidates = Array.from(legacyRow.children)
    .filter((child): child is HTMLElement => child instanceof HTMLElement && !child.contains(navRoot))
    .filter((child) => {
      const rect = child.getBoundingClientRect();
      return rect.width > 300 && rect.height > 200;
    })
    .filter((child) => isVisibleSettingsContent(child, legacyRow))
    .filter((child) => getComputedStyle(child).position !== "absolute");
  if (candidates.length === 1) return candidates[0];
  plog("content area rejected", {
    reason: candidates.length ? "ambiguous legacy siblings" : "no visible legacy content",
  });
  return null;
}

function isVisibleSettingsContent(node: HTMLElement, boundary: HTMLElement): boolean {
  if (!node.isConnected) return false;
  for (let current: HTMLElement | null = node; current; current = current.parentElement) {
    if (current.hidden || current.hasAttribute("inert") || current.getAttribute("aria-hidden") === "true") return false;
    const style = getComputedStyle(current);
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return false;
    if (current === boundary) break;
  }
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function maybeDumpDom(): void {
  try {
    const sidebar = findSidebarItemsGroup();
    if (sidebar && !state.sidebarDumped) {
      state.sidebarDumped = true;
      if (isSettingsDomDumpEnabled()) {
        const sbRoot = sidebar.parentElement ?? sidebar;
        plog(`codex sidebar HTML`, sbRoot.outerHTML.slice(0, 32000));
      }
    }
    const content = findContentArea();
    if (!content) {
      if (state.fingerprint !== location.href) {
        state.fingerprint = location.href;
        plog("dom probe (no content)", {
          url: location.href,
          sidebar: sidebar ? describe(sidebar) : null,
        });
      }
      return;
    }
    let panel: HTMLElement | null = null;
    for (const child of Array.from(content.children) as HTMLElement[]) {
      if (child.dataset.codexpp === "tweaks-panel") continue;
      if (child.style.display === "none") continue;
      panel = child;
      break;
    }
    const activeNav = sidebar
      ? Array.from(sidebar.querySelectorAll<HTMLElement>("button, a")).find(
          (b) =>
            b.getAttribute("aria-current") === "page" ||
            b.getAttribute("data-active") === "true" ||
            b.getAttribute("aria-selected") === "true" ||
            b.classList.contains("active"),
        )
      : null;
    const heading = panel?.querySelector<HTMLElement>(
      "h1, h2, h3, [class*='heading']",
    );
    const fingerprint = `${activeNav?.textContent ?? ""}|${heading?.textContent ?? ""}|${panel?.children.length ?? 0}`;
    if (state.fingerprint === fingerprint) return;
    state.fingerprint = fingerprint;
    plog("dom probe", {
      url: location.href,
      activeNav: activeNav?.textContent?.trim() ?? null,
      heading: heading?.textContent?.trim() ?? null,
      content: describe(content),
    });
    if (panel && isSettingsDomDumpEnabled()) {
      const html = panel.outerHTML;
      plog(
        `codex panel HTML (${activeNav?.textContent?.trim() ?? "?"})`,
        html.slice(0, 32000),
      );
    }
  } catch (e) {
    plog("dom probe failed", String(e));
  }
}

function isSettingsDomDumpEnabled(): boolean {
  return (window as Window & { __codexppDumpSettingsDom?: boolean }).__codexppDumpSettingsDom === true;
}

function describe(el: HTMLElement): Record<string, unknown> {
  return {
    tag: el.tagName,
    cls: el.className.slice(0, 120),
    id: el.id || undefined,
    children: el.children.length,
    rect: (() => {
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    })(),
  };
}

function tweaksPath(): string {
  return (
    (window as unknown as { __codexpp_tweaks_dir__?: string }).__codexpp_tweaks_dir__ ??
    "<user dir>/tweaks"
  );
}
