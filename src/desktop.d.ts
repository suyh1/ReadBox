interface RenderSettings {
  hardwareRequested: boolean
  gpuCompositing: boolean | null
  forceSoftware: boolean
  restartRequired: boolean
}

interface Window {
  readbox?: {
    dataDirectory(): Promise<string>
    storageStats(): Promise<{ used: number; free: number }>
    openDirectory(): Promise<void>
    protectedStorage(): Promise<boolean>
    restart(software?: boolean): Promise<void>
    onOpenFiles(callback: (files: File[]) => void): () => void
    migrateData(): Promise<void>
    onWindowActivity(callback: (active: boolean) => void): () => void
    shortcut(): Promise<{ key: string; active: boolean }>
    setShortcut(key: string): Promise<{ key: string; active: boolean }>
    davSettings(): Promise<import('../desktop/webdav.mjs').DavConfig | null>
    saveDavSettings(config: import('../desktop/webdav.mjs').DavConfig | null): Promise<void>
    requestProgress: typeof import('../desktop/webdav.mjs').requestProgress
    requestMarks: typeof import('../desktop/webdav.mjs').requestMarks
    probeDirectory: typeof import('../desktop/webdav.mjs').probeDirectory
    rendering(): Promise<RenderSettings>
    setHardwareAcceleration(enabled: boolean): Promise<RenderSettings>
  }
}
