# Pinpoint

A Chrome extension that turns "change this button" into a precise prompt for an AI coding tool. Click any element on a page, say what should change, and copy a prompt that touches only that element.

## What you need

- Google Chrome (or another Chromium browser with side panels)
- Optional: an Anthropic API key from [console.anthropic.com](https://console.anthropic.com), for the **Generate with AI** button. API use is paid.

## Install

There is nothing to build.

1. Download the code: `git clone https://github.com/adriankamenistak/pinpoint.git`
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Reload any tabs that were already open.

## Use

1. Click the Pinpoint icon in the toolbar to open the side panel.
2. Click **Pick element**, then click something on the page. `Esc` cancels.
3. Write what should change and pick who the prompt is for: an app builder chat (Lovable, Bolt, v0) or a coding agent (Claude Code, Cursor).
4. Click **Copy prompt**.

This works without an API key. To let AI write the prompt, open **AI connection**, paste your key and click **Save key**, then use **Generate with AI**. The key is stored in your browser and sent only to `api.anthropic.com`.

## Development

After changing a file, click the reload icon on the extension's card in `chrome://extensions`.

The pages in `dev/` run parts of the extension with fake Chrome APIs. Start a server in the repo folder:

```
python -m http.server 8123 --bind 127.0.0.1
```

Then open <http://127.0.0.1:8123/dev/test.html> or <http://127.0.0.1:8123/dev/sidepanel-test.html>.
