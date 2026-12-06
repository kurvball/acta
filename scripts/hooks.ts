import { spawnSync } from 'node:child_process';

const inside = spawnSync('git', ['rev-parse', '--git-dir'], { stdio: 'ignore' }).status === 0;
if (inside) spawnSync('git', ['config', 'core.hooksPath', 'scripts/hooks'], { stdio: 'inherit' });
