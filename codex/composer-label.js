// Loaded inside the build-pinned Work composer module (React=s, JSX runtime=l).
function AdaptiveEffortLabel({threadId}) {
  const [effort, setEffort] = s.useState(null);
  s.useEffect(() => {
    let alive = true, timer;
    async function refresh() {
      let value = null;
      try { value = await window.adaptiveEffort?.read(threadId); } catch {}
      if (alive) {
        setEffort(value ?? null);
        timer = setTimeout(refresh, 1000);
      }
    }
    refresh();
    return () => { alive = false; clearTimeout(timer); };
  }, [threadId]);
  return effort ? l.jsx("div", {className:"text-token-description text-xs",style:{textAlign:"right",padding:"2px 8px"},children:"Auto effort: " + effort}) : null;
}
