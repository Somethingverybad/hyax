import LiquidGlass from "liquid-glass-react";

/** A quiet refractive surface for the desktop chat title. Its host owns the click target. */
export default function DesktopGlassSurface() {
  return (
    <LiquidGlass
      className="desktop-liquid-glass"
      style={{ position: "absolute", top: "50%", left: "50%", width: "100%", height: "100%", pointerEvents: "none" }}
      mode="shader"
      displacementScale={22}
      blurAmount={0.025}
      saturation={115}
      aberrationIntensity={0.35}
      elasticity={0}
      cornerRadius={23}
      padding="0"
    >
      <span className="desktop-liquid-glass-fill" />
    </LiquidGlass>
  );
}
