// Finishes recorded takes again — OpenScreen, the web encode, the poster — without recording them anew (a new
// look in openscreen.mjs, say). Needs each take's OUT/work/<slot>-source.mp4 and <slot>-take.json (record() keeps them).
//
//   DISPLAY=:97 node refinish.mjs <slot>…
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { finish, OUT } from './lib.mjs';

const slots = process.argv.slice(2);
if (!slots.length) throw new Error('name the slots to finish again');
for (const slot of slots) {
  const take = join(OUT, 'work', `${slot}-take.json`);
  if (!existsSync(take)) throw new Error(`${slot}: no saved take (record it once with this version of lib.mjs)`);
  console.log(`▶ ${slot}`);
  await finish(slot, JSON.parse(readFileSync(take, 'utf8')));
}
