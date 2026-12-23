# Pinpoint

Click an element on a web page, say what should change, see it live, then send it to Claude Code or Cursor.

## Set up

1. In `brave://extensions` (or `chrome://extensions`), turn on Developer mode, choose **Load unpacked** and pick the `extension` folder.
2. In the panel, open **AI connection** and save an Anthropic API key.
3. Install the helper:

   ```powershell
   npm install --prefix C:\Users\Adrian\Projects\Pinpoint\helper
   ```

4. Connect it to Claude Code:

   ```powershell
   claude mcp add --scope user pinpoint -- node C:\Users\Adrian\Projects\Pinpoint\helper\index.js
   ```

   Or to Cursor, in `~/.cursor/mcp.json`:

   ```json
   { "mcpServers": { "pinpoint": { "command": "node", "args": ["C:\\Users\\Adrian\\Projects\\Pinpoint\\helper\\index.js"] } } }
   ```

5. Start a new Claude Code or Cursor session.

## Use

Pick an element, describe the change, press **Send**. Then type `apply pinpoint` in Claude Code or Cursor, in the project the page belongs to.

Sent changes are stored in `~/.pinpoint/queue`. The helper accepts them only from this extension's ID, which depends on the folder path. If you move the folder, update `ORIGIN` in `helper/index.js`.

## Test

- `npm test` in `helper`
- Serve this folder (`python -m http.server 8123`), open `dev/test.html` and `dev/sidepanel-test.html`, and run `__test()` in the console.
