const palette = {
  ink: '#1D1D1F',
  muted: '#585861',
  accent: '#005FC7',
  'accent-hover': '#004FA8',
  'accent-soft': '#E7F1FE',
  line: '#D9D9E0',
  'line-soft': '#E7E7ED',
  paper: '#EFEFF4',
  surface: '#FFFFFF',
  'surface-hover': '#F4F4F8',
  'control-track': '#E3E3EB',
  'status-success': '#237804',
  'status-warning': '#874d00',
  'status-error': '#b42318',
}

const fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif'
const fontSize = 15
const borderRadius = 12
const controlHeight = 40

export const antTheme = {
  token: {
    colorPrimary: palette.accent,
    colorLink: palette.accent,
    colorLinkHover: palette['accent-hover'],
    colorLinkActive: palette['accent-hover'],
    colorText: palette.ink,
    colorTextSecondary: palette.muted,
    colorTextDescription: palette.muted,
    colorTextPlaceholder: palette.muted,
    colorBgLayout: palette.paper,
    colorBgContainer: palette.surface,
    colorBgElevated: palette.surface,
    colorBorder: palette.line,
    colorBorderSecondary: palette['line-soft'],
    colorFillSecondary: palette['surface-hover'],
    colorSuccess: palette['status-success'],
    colorWarning: palette['status-warning'],
    colorError: palette['status-error'],
    fontFamily,
    fontSize,
    borderRadius,
    borderRadiusLG: 18,
    controlHeight,
    controlHeightSM: 32,
    controlHeightLG: 48,
    motionDurationFast: '0.14s',
    motionDurationMid: '0.18s',
    motionDurationSlow: '0.26s',
  },
  components: {
    Button: {
      fontWeight: 550,
      defaultShadow: 'none',
      primaryShadow: 'none',
      dangerShadow: 'none',
    },
  },
}

export function applyThemeVariables(style) {
  for (const [name, value] of Object.entries(palette)) {
    style.setProperty(`--cp-${name}`, value)
  }
  style.setProperty('--cp-sans', fontFamily)
  style.setProperty('--cp-type-body', `${fontSize}px`)
  style.setProperty('--cp-radius-panel', `${borderRadius}px`)
  style.setProperty('--cp-control-height', `${controlHeight}px`)
}
