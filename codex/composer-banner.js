// The Work adapter also serves embedded editors in review panes.
function AdaptiveEffortBanner({placement}) {
  if (placement !== "home" && placement !== "thread") return null;
  return l.jsx("div", {
    "data-codex-adaptive-banner": "",
    "aria-hidden": true,
    style: {
      boxSizing: "border-box",
      width: "100%",
      marginBottom: 7,
      padding: "6px 9px",
      borderRadius: 10,
      background: "color-mix(in srgb, currentColor 8%, transparent)",
      pointerEvents: "none",
      userSelect: "none",
    },
    children: l.jsx("div", {
      style: {
        background: "#08785e",
        color: "#fff",
        textAlign: "center",
        fontSize: 13,
        fontWeight: 700,
        lineHeight: "23px",
        letterSpacing: "0.22em",
      },
      children: "⬢  CODEX  ⬢",
    }),
  });
}
