# orbital-shell-chrome

The Chrome extension (Manifest V3) shell, built on the TypeScript shell.

Part of [Almadar](https://almadar.io)'s Orbital compiler, which turns a `.lolo`/`.orb` program into a full-stack app. The `orb` CLI (npm `@almadar/orb`) bundles this crate; you only need this repo to read, build or change it.

Depends on [`orbital-core`](https://github.com/almadar-io/orbital-core), [`orbital-shell-typescript`](https://github.com/almadar-io/orbital-shell-typescript).

## Layout

- `src/` — the crate.
- `templates/chrome-shell/` — the project scaffold the shell copies into every generated app.

## Build and test

The crate reads the Almadar language data (patterns, operators, themes, vocabularies) from the installed npm packages, so install those first:

```bash
npm install --no-save --no-package-lock @almadar/core@^10 @almadar/std@^16 @almadar/lolo-ar@^1 @almadar/lolo-sl@^1
cargo test
```

## License

[Functional Source License 1.1, Apache 2.0 future license](LICENSE) (FSL-1.1-ALv2): free for any use except a competing product or service; each release becomes Apache 2.0 two years after it ships.
