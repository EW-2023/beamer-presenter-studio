import { rebuildNow, storage } from './deck.mjs';
import { reserveCache } from './revision-cache.mjs';

try {
  await reserveCache(storage);
  const deck = await rebuildNow();
  console.log('Published ' + deck.frames.length + ' frames across ' + deck.count + ' PDF pages.');
} catch (error) {
  console.error(error.stderr?.trim() || error.stdout?.trim() || error.message);
  process.exitCode = 1;
}
