# Server Dash Frontend

The Server Dash web frontend has been rewritten into a modular multi-file architecture located in [`controller/static/`](../controller/static/), which is embedded into the `controller` binary via `rust-embed` (`controller/src/static_files.rs`).

- **HTML**: `index.html`, `login.html`, `setup.html`
- **CSS**: `css/theme.css`, `css/layout.css`, `css/components.css`, `css/explorer.css`
- **JS (ES Modules)**: `js/main.js`, `js/api.js`, `js/auth-page.js`, `js/state.js`, `js/ui.js`, `js/shell.js`, and `js/views/{overview,console,performance,files,mods,startup,create-server,mesh}.js`

For live disk development without recompiling `controller`, run `controller` with `CONTROLLER_STATIC_DIR=controller/static`.
