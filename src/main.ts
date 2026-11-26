import { Notice, Plugin, TFile, getLanguage } from 'obsidian'
import { createBridgeRuntime, type BridgeRuntime } from './provider/provider'
import { dataviewStatus, hostSupport, pickLocale, verbexNeedsUpdate } from './provider/hostSupport'
import { AGENT_CAPABILITY_PROVIDER, PROVIDERS_CHANGED_EVENT } from './provider/protocol'
import { BridgeSettingTab } from './settings/settingTab'

const NEEDS_NEWER_VERBEX = {
  en: 'Verbex Dataview Bridge needs a newer Verbex.',
  ko: 'Verbex Dataview Bridge가 동작하려면 Verbex를 업데이트해야 합니다.',
}

export function obsidianLocale(): 'ko' | 'en' {
  try {
    return pickLocale(getLanguage())
  } catch {
    try {
      return pickLocale(window.localStorage.getItem('language'))
    } catch {
      return 'en'
    }
  }
}

export default class VerbexDataviewBridge extends Plugin {
  private runtime?: BridgeRuntime
  private lastSupported = false
  private noticeShown = false
  private noticeTimer?: number

  override async onload(): Promise<void> {
    const app = this.app
    this.runtime = createBridgeRuntime(
      {
        hostSupported: () => hostSupport(app) === 'supported',
        dataview: () => dataviewStatus(app),
        locale: obsidianLocale,
        noteExists: (path) => {
          const file = app.vault.getAbstractFileByPath(path)
          return !!file && 'extension' in file && (file as TFile).extension.toLowerCase() === 'md'
        },
        readNote: async (path) => {
          const file = app.vault.getAbstractFileByPath(path)
          if (!(file instanceof TFile)) throw new Error('not a file')
          return app.vault.cachedRead(file)
        },
      },
      this.manifest.version,
    )
    // A plain data property on the plugin instance: the host reads it without running plugin code.
    Object.defineProperty(this, AGENT_CAPABILITY_PROVIDER, {
      value: this.runtime.provider,
      configurable: true,
      enumerable: false,
      writable: false,
    })
    this.addSettingTab(new BridgeSettingTab(app, this))
    this.lastSupported = this.runtime.syncHostMembers()
    // Verbex may load after this plugin and announce itself later: stay in step with its scans.
    this.registerEvent(
      (app.workspace as unknown as { on(name: string, callback: () => void): ReturnType<typeof app.workspace.on> }).on(
        PROVIDERS_CHANGED_EVENT,
        () => this.syncHost(false),
      ),
    )
    app.workspace.onLayoutReady(() => {
      this.syncHost(true)
      // Wait a moment so a Verbex that is still starting is not mistaken for an old one.
      this.noticeTimer = window.setTimeout(() => this.maybeNotice(), 3000)
    })
  }

  private syncHost(forceEvent: boolean): void {
    const supported = this.runtime?.syncHostMembers() ?? false
    if (supported !== this.lastSupported || forceEvent) {
      this.lastSupported = supported
      this.app.workspace.trigger(PROVIDERS_CHANGED_EVENT)
    }
  }

  private maybeNotice(): void {
    this.noticeTimer = undefined
    if (this.noticeShown || !verbexNeedsUpdate(this.app)) return
    this.noticeShown = true
    new Notice(NEEDS_NEWER_VERBEX[obsidianLocale()])
  }

  override onunload(): void {
    if (this.noticeTimer !== undefined) window.clearTimeout(this.noticeTimer)
    this.runtime?.dispose()
    this.runtime = undefined
    Reflect.deleteProperty(this, AGENT_CAPABILITY_PROVIDER)
    this.app.workspace.trigger(PROVIDERS_CHANGED_EVENT)
  }
}
