import { readFileSync } from 'node:fs';
import config from './playwright.config.ts';
import { applyShardSelection, parseShardSelection } from './scripts/ci/browser-shards.ts';

const selectionPath = process.env.BROWSER_SHARD_SELECTION;
if (!selectionPath) throw new Error('BROWSER_SHARD_SELECTION must point at the shard file list');
const selection: unknown = JSON.parse(readFileSync(selectionPath, 'utf8'));

export default applyShardSelection(config, parseShardSelection(selection));
