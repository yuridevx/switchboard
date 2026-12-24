// Тема: цвет есть только у состояния; всё остальное — тихая шкала «чернил».
import { createTheme, type CSSVariablesResolver, defaultVariantColorsResolver, type MantineColorsTuple, useMantineColorScheme, type VariantColorsResolver } from "@mantine/core";
import { IconMoon, IconSun } from "@tabler/icons-react";
import { useCallback } from "react";

const ink: MantineColorsTuple = ["#f1f5f3", "#e1e8e5", "#c3d0cb", "#a2b6ae", "#869f96", "#738f85", "#5f7a71", "#3f564e", "#22332d", "#16201d"];

/** Залитая кнопка основного цвета: фон и текст — переменными темы, чтобы в тёмной теме на светлой плашке стоял тёмный текст. */
const variantColorResolver: VariantColorsResolver = (input) => {
  const base = defaultVariantColorsResolver(input);
  const primary = !input.color || input.color === "ink";
  if (input.variant === "filled" && primary) return { ...base, background: "var(--fill-bg)", hover: "var(--fill-bg-hover)", color: "var(--fill-fg)", border: "none" };
  // прочие залитые — красные «Убрать», «Откатить»: оттенок один в обеих темах, иначе в тёмной белое слово стоит на бледно-розовом
  if (input.variant === "filled") return { ...base, background: `var(--mantine-color-${input.color}-9)`, hover: `var(--mantine-color-${input.color}-8)`, color: "var(--mantine-color-white)" };
  return base;
};

const theme = createTheme({
  fontFamily: "Onest Variable, system-ui, -apple-system, Segoe UI, sans-serif",
  fontFamilyMonospace: "JetBrains Mono Variable, ui-monospace, Cascadia Mono, Consolas, monospace",
  headings: { fontFamily: "Onest Variable, system-ui, sans-serif", fontWeight: "600" },
  colors: { ink },
  primaryColor: "ink",
  primaryShade: { light: 9, dark: 1 },
  variantColorResolver,
  defaultRadius: "sm",
  cursorType: "pointer",
  fontSizes: { xs: "12px", sm: "13.5px", md: "15px", lg: "17px", xl: "20px" },
  components: {
    Tooltip: { defaultProps: { openDelay: 400, withArrow: false } },
    Modal: { defaultProps: { centered: true, overlayProps: { backgroundOpacity: 0.35, blur: 2 } } },
    Badge: { defaultProps: { variant: "light", radius: "sm" }, styles: { label: { textTransform: "none", fontWeight: 500 } } },
    // отмеченный — контуром: у залитого в тёмной теме белое слово стоит на белой плашке
    Chip: { defaultProps: { variant: "outline" } },
    Tabs: { defaultProps: { keepMounted: false } },
  },
});

/** Цвета библиотеки — токены styles.css: своих чисел у темы нет. Правило в стилях страницы слабее правил библиотеки, поэтому переменные отдаёт она сама. */
const tokens = {
  "--mantine-color-body": "var(--bg)", "--mantine-color-dimmed": "var(--muted)", "--mantine-color-placeholder": "var(--muted)", "--mantine-color-error": "var(--st-failed)",
  "--mantine-color-default": "var(--surface)", "--mantine-color-default-hover": "var(--surface-2)", "--mantine-color-default-border": "var(--line)", "--mantine-color-disabled": "var(--surface-2)",
  // слова цветом состояния: оттенки библиотеки бледнее, чем нужно тексту
  "--mantine-color-orange-text": "var(--st-waiting-text)", "--mantine-color-orange-outline": "var(--st-waiting-text)", "--mantine-color-orange-light-color": "var(--st-waiting-text)", "--mantine-color-teal-light-color": "var(--st-idle-text)",
};
/** В тёмной теме меню, таблицы, переключатели и поля берут цвет ступенями её серой шкалы: рамка, под курсором, поверхность, фон. */
const dark = { ...tokens, "--mantine-color-dark-4": "var(--line)", "--mantine-color-dark-5": "var(--surface-2)", "--mantine-color-dark-6": "var(--surface)", "--mantine-color-dark-7": "var(--bg)" };
const cssVariablesResolver: CSSVariablesResolver = () => ({ variables: {}, light: tokens, dark });

/** Вид страницы — один на все её корни. */
export const look = { theme, cssVariablesResolver, defaultColorScheme: "auto" } as const;

/** Светлая или тёмная: слово и значок другой и смена — у всех трёх переключателей одни. */
export function useScheme() {
  const { colorScheme, setColorScheme } = useMantineColorScheme(), dark = colorScheme === "dark";
  return { word: dark ? "Светлая тема" : "Тёмная тема", Icon: dark ? IconSun : IconMoon, flip: useCallback(() => setColorScheme(dark ? "light" : "dark"), [dark, setColorScheme]) };
}
