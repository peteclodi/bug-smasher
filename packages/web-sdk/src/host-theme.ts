export enum ResolvedWidgetTheme {
  Light = 'light',
  Dark = 'dark',
}

export enum HostThemeValueKind {
  Color = 'color',
  Font = 'font',
  Length = 'length',
}

export interface WidgetHostColors {
  bg?: string;
  bgElevated?: string;
  surface?: string;
  surfaceHover?: string;
  border?: string;
  borderStrong?: string;
  text?: string;
  textSecondary?: string;
  textMuted?: string;
  accent?: string;
  accentHover?: string;
  accentText?: string;
  danger?: string;
  success?: string;
}

export interface WidgetHostFonts {
  sans?: string;
  mono?: string;
  baseSize?: string;
}

export interface WidgetHostSpacing {
  panelX?: string;
  panelY?: string;
  section?: string;
  group?: string;
  field?: string;
  radius?: string;
}

/**
 * Public host-theming contract strictly restricted to colors, fonts, and spacing.
 * Overall widget structure and layout remain encapsulated inside Bug Smasher.
 */
export interface WidgetHostTheme {
  colors?: WidgetHostColors;
  fonts?: WidgetHostFonts;
  spacing?: WidgetHostSpacing;
}

interface ThemeVarMapping {
  readonly cssVar: string;
  readonly kind: HostThemeValueKind;
}

export const HOST_THEME_CSS_VAR_MAP: {
  readonly colors: Readonly<Record<keyof WidgetHostColors, ThemeVarMapping>>;
  readonly fonts: Readonly<Record<keyof WidgetHostFonts, ThemeVarMapping>>;
  readonly spacing: Readonly<Record<keyof WidgetHostSpacing, ThemeVarMapping>>;
} = {
  colors: {
    bg: { cssVar: '--bug-smasher-color-bg', kind: HostThemeValueKind.Color },
    bgElevated: { cssVar: '--bug-smasher-color-bg-elevated', kind: HostThemeValueKind.Color },
    surface: { cssVar: '--bug-smasher-color-surface', kind: HostThemeValueKind.Color },
    surfaceHover: { cssVar: '--bug-smasher-color-surface-hover', kind: HostThemeValueKind.Color },
    border: { cssVar: '--bug-smasher-color-border', kind: HostThemeValueKind.Color },
    borderStrong: { cssVar: '--bug-smasher-color-border-strong', kind: HostThemeValueKind.Color },
    text: { cssVar: '--bug-smasher-color-text', kind: HostThemeValueKind.Color },
    textSecondary: {
      cssVar: '--bug-smasher-color-text-secondary',
      kind: HostThemeValueKind.Color,
    },
    textMuted: { cssVar: '--bug-smasher-color-text-muted', kind: HostThemeValueKind.Color },
    accent: { cssVar: '--bug-smasher-color-accent', kind: HostThemeValueKind.Color },
    accentHover: { cssVar: '--bug-smasher-color-accent-hover', kind: HostThemeValueKind.Color },
    accentText: { cssVar: '--bug-smasher-color-accent-text', kind: HostThemeValueKind.Color },
    danger: { cssVar: '--bug-smasher-color-danger', kind: HostThemeValueKind.Color },
    success: { cssVar: '--bug-smasher-color-success', kind: HostThemeValueKind.Color },
  },
  fonts: {
    sans: { cssVar: '--bug-smasher-font-family', kind: HostThemeValueKind.Font },
    mono: { cssVar: '--bug-smasher-font-mono', kind: HostThemeValueKind.Font },
    baseSize: { cssVar: '--bug-smasher-font-size', kind: HostThemeValueKind.Length },
  },
  spacing: {
    panelX: { cssVar: '--bug-smasher-space-panel-x', kind: HostThemeValueKind.Length },
    panelY: { cssVar: '--bug-smasher-space-panel-y', kind: HostThemeValueKind.Length },
    section: { cssVar: '--bug-smasher-space-section', kind: HostThemeValueKind.Length },
    group: { cssVar: '--bug-smasher-space-group', kind: HostThemeValueKind.Length },
    field: { cssVar: '--bug-smasher-space-field', kind: HostThemeValueKind.Length },
    radius: { cssVar: '--bug-smasher-radius', kind: HostThemeValueKind.Length },
  },
};

const MAX_THEME_VALUE_LENGTH = 200;
const FORBIDDEN_CSS_PATTERN = /[;{}\\\n\r]|url\s*\(|@import|expression\s*\(|\/\*/i;
const SAFE_LENGTH_PATTERN = /^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em|ch|%))$/i;
const SAFE_HEX_COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const SAFE_COLOR_FUNC_PATTERN =
  /^(?:rgba?|hsla?|oklch|oklab|lab|lch|color|color-mix|light-dark)\([a-z0-9#%,.\s/+()\-_]+\)$/i;
const SAFE_VAR_PATTERN = /^var\(\s*--[a-z0-9_-]+(?:\s*,\s*[^()]+)?\s*\)$/i;
const SAFE_COLOR_KEYWORD_PATTERN =
  /^(?:transparent|currentcolor|black|white|silver|gray|grey|red|maroon|yellow|olive|lime|green|aqua|cyan|teal|blue|navy|fuchsia|magenta|purple|orange|rebeccapurple|canvas|canvastext|slategray|slategrey|darkslategray|darkslategrey|lightgray|lightgrey|darkgray|darkgrey|whitesmoke|ghostwhite|aliceblue|ivory|mintcream|seashell|linen|snow|indigo|violet|crimson|coral|tomato|gold|amber|emerald|sky|rose|zinc|neutral|stone)$/i;
const SAFE_FONT_PATTERN = /^[a-z0-9\s,'"_()\-+.]+$/i;
const GENERIC_ONLY_FONT_SET = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'ui-rounded',
  'times',
  'times new roman',
]);

const THEME_ATTRIBUTES: readonly string[] = ['data-theme', 'data-color-scheme', 'data-bs-theme'];
const DARK_CLASSES: readonly string[] = ['dark', 'theme-dark', 'dark-theme'];
const LIGHT_CLASSES: readonly string[] = ['light', 'theme-light', 'light-theme'];

function hasBalancedParens(value: string): boolean {
  let depth = 0;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth < 0) {
        return false;
      }
    }
  }
  return depth === 0;
}

export function sanitizeHostThemeValue(kind: HostThemeValueKind, raw: string): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_THEME_VALUE_LENGTH) {
    return null;
  }
  if (FORBIDDEN_CSS_PATTERN.test(trimmed)) {
    return null;
  }
  if (!hasBalancedParens(trimmed)) {
    return null;
  }

  switch (kind) {
    case HostThemeValueKind.Length:
      return SAFE_LENGTH_PATTERN.test(trimmed) ? trimmed : null;
    case HostThemeValueKind.Color:
      if (
        SAFE_HEX_COLOR_PATTERN.test(trimmed) ||
        SAFE_COLOR_FUNC_PATTERN.test(trimmed) ||
        SAFE_VAR_PATTERN.test(trimmed) ||
        SAFE_COLOR_KEYWORD_PATTERN.test(trimmed)
      ) {
        return trimmed;
      }
      return null;
    case HostThemeValueKind.Font:
      if (!SAFE_FONT_PATTERN.test(trimmed)) {
        return null;
      }
      return trimmed;
  }
}

export function buildHostThemeCss(
  theme: WidgetHostTheme | null | undefined,
  inheritedFontFamily?: string | null,
): string {
  const declarations: string[] = [];

  if (theme?.colors) {
    for (const key of Object.keys(HOST_THEME_CSS_VAR_MAP.colors) as Array<keyof WidgetHostColors>) {
      const raw = theme.colors[key];
      if (raw === undefined) {
        continue;
      }
      const mapping = HOST_THEME_CSS_VAR_MAP.colors[key];
      const safe = sanitizeHostThemeValue(mapping.kind, raw);
      if (safe !== null) {
        declarations.push(`  ${mapping.cssVar}: ${safe};`);
      }
    }
  }

  let hasExplicitSansFont = false;
  if (theme?.fonts) {
    for (const key of Object.keys(HOST_THEME_CSS_VAR_MAP.fonts) as Array<keyof WidgetHostFonts>) {
      const raw = theme.fonts[key];
      if (raw === undefined) {
        continue;
      }
      const mapping = HOST_THEME_CSS_VAR_MAP.fonts[key];
      const safe = sanitizeHostThemeValue(mapping.kind, raw);
      if (safe !== null) {
        declarations.push(`  ${mapping.cssVar}: ${safe};`);
        if (key === 'sans') {
          hasExplicitSansFont = true;
        }
      }
    }
  }

  if (!hasExplicitSansFont && inheritedFontFamily) {
    const safeFont = sanitizeHostThemeValue(HostThemeValueKind.Font, inheritedFontFamily);
    if (safeFont !== null) {
      declarations.push(`  ${HOST_THEME_CSS_VAR_MAP.fonts.sans.cssVar}: ${safeFont};`);
    }
  }

  if (theme?.spacing) {
    for (const key of Object.keys(HOST_THEME_CSS_VAR_MAP.spacing) as Array<
      keyof WidgetHostSpacing
    >) {
      const raw = theme.spacing[key];
      if (raw === undefined) {
        continue;
      }
      const mapping = HOST_THEME_CSS_VAR_MAP.spacing[key];
      const safe = sanitizeHostThemeValue(mapping.kind, raw);
      if (safe !== null) {
        declarations.push(`  ${mapping.cssVar}: ${safe};`);
      }
    }
  }

  if (declarations.length === 0) {
    return '';
  }

  return `:host {\n${declarations.join('\n')}\n}\n`;
}

function parseThemeAttribute(element: Element | null): ResolvedWidgetTheme | null {
  if (!element) {
    return null;
  }
  for (const attr of THEME_ATTRIBUTES) {
    const value = element.getAttribute(attr)?.trim().toLowerCase();
    if (value === 'dark') {
      return ResolvedWidgetTheme.Dark;
    }
    if (value === 'light') {
      return ResolvedWidgetTheme.Light;
    }
  }
  return null;
}

function parseThemeClass(element: Element | null): ResolvedWidgetTheme | null {
  if (!element) {
    return null;
  }
  for (const cls of DARK_CLASSES) {
    if (element.classList.contains(cls)) {
      return ResolvedWidgetTheme.Dark;
    }
  }
  for (const cls of LIGHT_CLASSES) {
    if (element.classList.contains(cls)) {
      return ResolvedWidgetTheme.Light;
    }
  }
  return null;
}

function parseRgbLuminance(raw: string): number | null {
  const match = raw
    .trim()
    .match(/^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i);
  if (!match) {
    return null;
  }
  const alpha = match[4] !== undefined ? Number(match[4]) : 1;
  if (!Number.isFinite(alpha) || alpha < 0.5) {
    return null;
  }
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  if (![r, g, b].every((c) => Number.isFinite(c) && c >= 0 && c <= 255)) {
    return null;
  }
  const linear = [r, g, b].map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
}

export function detectHostResolvedTheme(doc: Document, win?: Window | null): ResolvedWidgetTheme {
  const htmlEl = doc.documentElement ?? null;
  const bodyEl = doc.body ?? null;

  const attrTheme = parseThemeAttribute(htmlEl) ?? parseThemeAttribute(bodyEl);
  if (attrTheme) {
    return attrTheme;
  }

  const classTheme = parseThemeClass(htmlEl) ?? parseThemeClass(bodyEl);
  if (classTheme) {
    return classTheme;
  }

  const metaColorScheme = doc.querySelector('meta[name="color-scheme"]');
  const metaContent = metaColorScheme?.getAttribute('content')?.trim().toLowerCase();
  if (metaContent === 'dark') {
    return ResolvedWidgetTheme.Dark;
  }
  if (metaContent === 'light') {
    return ResolvedWidgetTheme.Light;
  }

  const view = win ?? doc.defaultView ?? null;
  if (view && typeof view.getComputedStyle === 'function') {
    if (htmlEl) {
      const computedScheme = view.getComputedStyle(htmlEl).colorScheme?.trim().toLowerCase();
      if (computedScheme === 'dark') {
        return ResolvedWidgetTheme.Dark;
      }
      if (computedScheme === 'light') {
        return ResolvedWidgetTheme.Light;
      }
    }

    for (const candidate of [bodyEl, htmlEl]) {
      if (!candidate) {
        continue;
      }
      const bg = view.getComputedStyle(candidate).backgroundColor;
      if (!bg) {
        continue;
      }
      const luminance = parseRgbLuminance(bg);
      if (luminance === null) {
        continue;
      }
      if (luminance < 0.35) {
        return ResolvedWidgetTheme.Dark;
      }
      if (luminance > 0.65) {
        return ResolvedWidgetTheme.Light;
      }
    }
  }

  if (view && typeof view.matchMedia === 'function') {
    try {
      return view.matchMedia('(prefers-color-scheme: dark)').matches
        ? ResolvedWidgetTheme.Dark
        : ResolvedWidgetTheme.Light;
    } catch {
      // Ignore matchMedia errors in restricted test environments.
    }
  }

  return ResolvedWidgetTheme.Light;
}

export function detectHostFontFamily(doc: Document, win?: Window | null): string | null {
  const view = win ?? doc.defaultView ?? null;
  if (!view || typeof view.getComputedStyle !== 'function') {
    return null;
  }
  for (const candidate of [doc.body, doc.documentElement]) {
    if (!candidate) {
      continue;
    }
    const fontFamily = view.getComputedStyle(candidate).fontFamily?.trim();
    if (!fontFamily) {
      continue;
    }
    const firstFamily = fontFamily
      .split(',')[0]
      ?.trim()
      .replace(/^["']|["']$/g, '')
      .toLowerCase();
    if (!firstFamily || GENERIC_ONLY_FONT_SET.has(firstFamily)) {
      continue;
    }
    const safe = sanitizeHostThemeValue(HostThemeValueKind.Font, fontFamily);
    if (safe) {
      return safe;
    }
  }
  return null;
}
