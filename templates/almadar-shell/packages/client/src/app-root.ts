/** The app's own origin root: `client.json`, the program, the language data and `themes.css` are fetched from here, whichever origin the shell's assets are served from. */
export const APP_ROOT = new URL('/', window.location.origin).href;
