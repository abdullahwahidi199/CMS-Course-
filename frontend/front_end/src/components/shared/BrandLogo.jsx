import { BRAND } from "../../brand";
import { useTheme } from "../../theme/useTheme";

const variants = {
  horizontal: { width: 307, height: 68, displayWidth: 160, minimumWidth: 120 },
  primary: { width: 300, height: 166, displayWidth: 208, minimumWidth: 160 },
  symbol: { width: 64, height: 64, displayWidth: 32, minimumWidth: 24 },
};

export default function BrandLogo({ variant = "horizontal", appearance = "auto", width, className = "", decorative = false, fetchPriority = "auto" }) {
  const { isDark } = useTheme();
  const kind = Object.hasOwn(variants, variant) ? variant : "horizontal";
  const dimensions = variants[kind];
  const tone = appearance === "auto" ? (isDark ? "dark" : "light") : appearance;
  const prefix = kind === "symbol" ? "symbol" : `logo-${kind}`;
  const displayWidth = Math.max(width ?? dimensions.displayWidth, dimensions.minimumWidth);
  return <img
    src={`${BRAND.assets.root}/${prefix}-${tone}.svg`}
    alt={decorative ? "" : BRAND.name}
    width={displayWidth}
    height={Math.round(displayWidth * dimensions.height / dimensions.width)}
    className={`block h-auto max-w-full shrink-0 object-contain ${className}`}
    decoding="async"
    fetchPriority={fetchPriority}
    draggable={false}
  />;
}
