export const CHAT_SETTINGS_STORAGE_KEY = 'querylogik-chat-settings'

export const DEFAULT_CHAT_SETTINGS = {
  fontFamily: 'system',
  fontSize: 13,
  chartSize: 'comfortable',
  collapseSqlQueries: false,
  idleTimeoutEnabled: true,
  idleTimeoutMinutes: 60
}

export const CHAT_FONT_OPTIONS = [
  { id: 'system', label: 'System Default', stack: 'var(--font-sans)' },
  { id: 'inter', label: 'Inter', stack: "'Inter', var(--font-sans)" },
  { id: 'avenir', label: 'Avenir Next', stack: "'Avenir Next', 'Avenir', var(--font-sans)" },
  { id: 'helvetica', label: 'Helvetica Neue', stack: "'Helvetica Neue', Helvetica, var(--font-sans)" }
]

export const CHAT_FONT_SIZE_MIN = 11
export const CHAT_FONT_SIZE_MAX = 18

export const CHAT_CHART_SIZE_OPTIONS = [
  { id: 'compact', label: 'Compact', height: 220, radialSize: 300 },
  { id: 'comfortable', label: 'Comfortable', height: 340, radialSize: 380 },
  { id: 'expanded', label: 'Expanded', height: 520, radialSize: 460 }
]

function clampFontSize(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return DEFAULT_CHAT_SETTINGS.fontSize
  return Math.min(CHAT_FONT_SIZE_MAX, Math.max(CHAT_FONT_SIZE_MIN, Math.round(parsed)))
}

export function validateChatSettings(settings) {
  const fontOption = CHAT_FONT_OPTIONS.find(option => option.id === settings?.fontFamily)
  const chartSizeOption = CHAT_CHART_SIZE_OPTIONS.find(option => option.id === settings?.chartSize)
  return {
    fontFamily: fontOption ? fontOption.id : DEFAULT_CHAT_SETTINGS.fontFamily,
    fontSize: clampFontSize(settings?.fontSize),
    chartSize: chartSizeOption ? chartSizeOption.id : DEFAULT_CHAT_SETTINGS.chartSize,
    collapseSqlQueries: settings?.collapseSqlQueries === true,
    idleTimeoutEnabled: typeof settings?.idleTimeoutEnabled === 'boolean' ? settings.idleTimeoutEnabled : true,
    idleTimeoutMinutes: Number.isFinite(Number(settings?.idleTimeoutMinutes)) && Number(settings?.idleTimeoutMinutes) > 0
      ? Math.min(1440, Math.max(1, Math.round(Number(settings.idleTimeoutMinutes)))) : 60
  }
}

export function loadChatSettings() {
  try {
    const raw = localStorage.getItem(CHAT_SETTINGS_STORAGE_KEY)
    if (!raw) return DEFAULT_CHAT_SETTINGS
    return validateChatSettings(JSON.parse(raw))
  } catch {
    return DEFAULT_CHAT_SETTINGS
  }
}

export function saveChatSettings(settings) {
  const validated = validateChatSettings(settings)
  localStorage.setItem(CHAT_SETTINGS_STORAGE_KEY, JSON.stringify(validated))
  return validated
}

export function resolveChatFontFamily(fontFamilyId) {
  return CHAT_FONT_OPTIONS.find(option => option.id === fontFamilyId)?.stack || CHAT_FONT_OPTIONS[0].stack
}

export function buildChatTypographyStyle(baseFontSize, chartSizeId = DEFAULT_CHAT_SETTINGS.chartSize) {
  const fontSize = clampFontSize(baseFontSize)
  const chartSize = CHAT_CHART_SIZE_OPTIONS.find(option => option.id === chartSizeId) || CHAT_CHART_SIZE_OPTIONS[1]
  const scale = fontSize / DEFAULT_CHAT_SETTINGS.fontSize
  const scaled = (baseline, min = 9) => `${Math.max(min, Math.round(baseline * scale))}px`

  return {
    '--chat-font-size': `${fontSize}px`,
    '--chat-fs-table': scaled(12),
    '--chat-fs-meta': scaled(11),
    '--chat-fs-caption': scaled(10),
    '--chat-chart-height': `${chartSize.height}px`,
    '--chat-chart-radial-size': `${chartSize.radialSize}px`
  }
}
