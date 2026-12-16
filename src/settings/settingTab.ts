import { App, Plugin, PluginSettingTab, Setting } from 'obsidian'
import { dataviewStatus, hostSupport, pickLocale } from '../provider/hostSupport'
import { agentSkillNames } from '../provider/agentSkills'
import { unavailableReason } from '../provider/availability'
import { TOOL_NAMES } from '../provider/protocol'
import { getLanguage } from 'obsidian'

type Text = { ko: string; en: string }
const T: Record<string, Text> = {
  host: { ko: 'Verbex 지원', en: 'Verbex support' },
  hostYes: { ko: '예: Verbex가 host-capabilities-v1을 알립니다.', en: 'Yes: Verbex advertises host-capabilities-v1.' },
  hostNo: {
    ko: '아니요: Verbex가 없거나 업데이트가 필요합니다. 이 상태에서는 도구가 노출되지 않습니다.',
    en: 'No: Verbex is missing or needs an update. No tools are exposed in this state.',
  },
  dataview: { ko: 'Dataview', en: 'Dataview' },
  dvOff: { ko: '꺼짐: 설정의 커뮤니티 플러그인에서 켜십시오.', en: 'Not enabled: turn it on in Settings → Community plugins.' },
  dvOn: { ko: '켜짐', en: 'Enabled' },
  dvWait: { ko: '켜짐, 색인 준비 중', en: 'Enabled, index not ready yet' },
  toolOk: { ko: '사용 가능', en: 'Available' },
  toolNo: { ko: '지금 쓸 수 없음: ', en: 'Not available right now: ' },
  skills: { ko: 'Verbex에 제공하는 Skill', en: 'Skills offered to Verbex' },
  readOnly: {
    ko: '읽기 전용입니다. DQL만 실행하며 DataviewJS와 인라인 쿼리는 실행하지 않습니다. 결과의 모든 행은 출처 노트와 함께 Verbex에 전달되어 AI 비공개 노트가 섞이면 결과 전체가 거절됩니다.',
    en: 'Read-only. Only DQL runs; DataviewJS and inline queries never do. Every result row is reported to Verbex with its source note, so a result that includes an AI-private note is refused as a whole.',
  },
}

export class BridgeSettingTab extends PluginSettingTab {
  constructor(app: App, plugin: Plugin) {
    super(app, plugin)
  }

  override display(): void {
    const { containerEl } = this
    containerEl.empty()
    let locale: 'ko' | 'en' = 'en'
    try {
      locale = pickLocale(getLanguage())
    } catch {
      /* default */
    }
    const t = (text: Text) => text[locale]
    containerEl.createEl('p', { text: t(T.readOnly) })
    new Setting(containerEl).setName(t(T.host)).setDesc(hostSupport(this.app) === 'supported' ? t(T.hostYes) : t(T.hostNo))
    const status = dataviewStatus(this.app)
    const version = status.state === 'missing' || !status.version ? '' : ` ${status.version}`
    new Setting(containerEl)
      .setName(t(T.dataview))
      .setDesc(
        status.state === 'missing'
          ? t(T.dvOff)
          : `${status.state === 'ready' || (status.state === 'not_ready' && status.missing?.length) ? t(T.dvOn) : t(T.dvWait)}${version}`,
      )
    for (const tool of TOOL_NAMES) {
      const reason = unavailableReason(tool, status, locale)
      new Setting(containerEl).setName(tool).setDesc(reason ? `${t(T.toolNo)}${reason}` : t(T.toolOk))
    }
    new Setting(containerEl).setName(t(T.skills)).setDesc(agentSkillNames(locale).join(', ') || '-')
  }
}
