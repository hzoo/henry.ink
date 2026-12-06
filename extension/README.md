# Browser Extension

Shows Bluesky, Are.na, and Margin discussions for your current tab in the browser sidebar.

## Install

- [Chrome & Chromium](https://chromewebstore.google.com/detail/bluesky-sidebar/lbbbgodnfjcndohnhdjkomcckekjpjni)
- [Firefox](https://addons.mozilla.org/en-US/firefox/addon/bluesky-sidebar/)

For local unpacked installs, build below and load `extension/.output/chrome-mv3` (`chrome://extensions/` → Developer Mode → Load unpacked) or `extension/.output/firefox-mv2` (`about:debugging#/runtime/this-firefox`).

## Development

No `.env` or API tokens needed (uses deployed public services and checked-in OAuth metadata).

```sh
bun run dev       # Chrome dev
bun run dev:ff    # Firefox dev
bun run build     # Chrome production build
bun run build:ff  # Firefox production build
```

## Privacy

Automatic discovery searches Bluesky for the active tab URL from your browser. Use [henry.ink](https://henry.ink), switch to manual mode in settings, or use a VPN if you want to avoid automatic lookups.
