# Window Badge

A small companion mod for Claude Code: a coral **✻ C L A U D E ✻** banner above the
prompt box, so a Claude window is easy to tell apart from
Codex or other agent windows at a glance. It changes nothing else.

## Install

```text
/plugin install window-badge --marketplace MECMwithShawn/auto-effort
```

Open a fresh session to see it. The banner steps aside while Claude Code shows a survey.

## Troubleshooting

If the banner is missing in one desktop session (seen after a desktop app
update), open a new session: an already-open session can keep running mods without
drawing their interface.

## Change the colour

Edit `CORAL` in `hooks/register.tsx`.
