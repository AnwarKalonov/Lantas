# Lantas prototypes

Three static design previews of the Lantas debugging UI. They are standalone HTML files with
inline CSS and a small chart script. No server, no build step, no network.

Open one directly:

```bash
open prototypes/a-paper-light.html
open prototypes/b-ink-dark.html
open prototypes/c-trace-focus.html
```

| File | Direction | What it shows |
| --- | --- | --- |
| `a-paper-light.html` | Lantas paper light | Runs list with stat cards and sparklines, then the selected run page: loss chart, findings, where the time goes, events. |
| `b-ink-dark.html` | Lantas ink dark | The run page on the night palette, Findings tab active: finding cards, the code fix diff, and a RECOVERED verify panel. |
| `c-trace-focus.html` | Trace focus (editorial) | Top navigation, a large serif conclusion headline, a mono readout, one wide loss trace with annotations, evidence / cause / try first, and the earlier-runs table. |

All mock data is plausible ML training data for the same story (a diverging run whose learning
rate is too high). The prototype footer uses the real Lantas lockup from
`lantasapp.vercel.app` (`assets/lockup-ink.png`, `assets/lockup-light.png`).

The live app in `pulse/app/static/` follows prototype A's direction (paper light by default,
ink dark through the Theme button in the sidebar).
