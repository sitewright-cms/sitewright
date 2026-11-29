// The capture scenes, one function per media slot (or per group of slots that share a set-up).
//
//   CAPTURE_BASE=http://dind.local:<port> node scenes.mjs <scene>…   (no names: all of them)
//
// Every scene starts from a fresh, signed-in browser context and saves nothing it changes in the editor, so the
// scenes are independent and can be re-run in any order. Editor scenes run at 1600×1000 CSS px (the main tab bar
// wraps at 1440), at 1.5× (2400×1500), so a zoomed-in video stays sharp.
import { browser } from './scenes/common.mjs';
import { scenes as hero } from './scenes/hero.mjs';
import { scenes as editor } from './scenes/editor.mjs';
import { scenes as data } from './scenes/data.mjs';
import { scenes as live } from './scenes/live.mjs';
import { scenes as agents } from './scenes/agents.mjs';

const scenes = { ...hero, ...editor, ...data, ...live, ...agents };
const wanted = process.argv.slice(2);
for (const name of wanted.length ? wanted : Object.keys(scenes)) {
  if (!scenes[name]) throw new Error(`no scene "${name}"`);
  console.log(`▶ ${name}`);
  await scenes[name]();
}
await browser.close();
