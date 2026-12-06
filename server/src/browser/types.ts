export type BrowserTabStatus = 'idle' | 'loading' | 'ready' | 'error' | 'closed';

export type BrowserTab = {
  id: string;
  sessionId: string;
  url: string;
  title: string;
  status: BrowserTabStatus;
  createdAt: string;
  updatedAt: string;
  error?: string;
};

export type BrowserSession = {
  id: string;
  partition: string;
  createdAt: string;
  tabs: BrowserTab[];
};

export type BrowserNavigationResult = { url: string; title?: string };
export type BrowserHostTabUpdate = Partial<Pick<BrowserTab, 'url' | 'title' | 'status' | 'error'>>;

export interface BrowserHost {
  createTab(tabId: string, partition: string): Promise<void>;
  navigate(tabId: string, url: string, signal: AbortSignal): Promise<BrowserNavigationResult>;
  back(tabId: string, signal: AbortSignal): Promise<BrowserNavigationResult>;
  forward(tabId: string, signal: AbortSignal): Promise<BrowserNavigationResult>;
  reload(tabId: string, signal: AbortSignal): Promise<BrowserNavigationResult>;
  switchTab?(tabId: string): void;
  setOnTabUpdated?(listener: (tabId: string, update: BrowserHostTabUpdate) => void): void;
  closeTab(tabId: string): Promise<void>;
  dispose(): Promise<void>;
}

export type BrowserManagerOptions = {
  maxTabsPerSession?: number;
  navigationTimeoutMs?: number;
  now?: () => Date;
  createId?: () => string;
};

export type BrowserState = {
  sessions: BrowserSession[];
  activeSessionId: string | null;
  activeTabId: string | null;
};
