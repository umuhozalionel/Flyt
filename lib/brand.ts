// Step 8: the yellow and black theme. The colours live as CSS variables in app/globals.css; these copies are only for
// places that cannot read CSS variables (MapLibre paint, the web app manifest, theme-color meta tags).
// tests/theme.test.ts checks they match globals.css.
export const brand = {
  primary: "#FFC800",
  onPrimary: "#0A0A0A",
  light: { background: "#FAFAF7", mapLand: "#EFEFEA" },
  dark: { background: "#0A0A0A", mapLand: "#1A1A1A" },
  /** Route line: yellow with a dark outline, in light and dark. */
  route: "#FFC800",
  routeCasing: "#0A0A0A",
} as const
