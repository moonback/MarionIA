/// <reference types="vite/client" />

interface Window {
  marionDiagnostics?: {
    write(entry: {
      diagnosticId: string;
      elapsedMs: number;
      event: string;
      details: Record<string, unknown>;
    }): void;
  };
}
