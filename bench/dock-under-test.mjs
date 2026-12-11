// A dashboard started for measurement only: a temporary folder and port, a stand-in "claude" that keeps drawing a
// Claude Code style spinner, and an IPC channel the driver uses to ask for memory readings and heap snapshots.
// Run by bench/memory-workload.mjs with --expose-gc. Never touches the real dashboard's folder or port.
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import { createDock } from '../server/index.mjs';

const [stateDir, projectsRoot] = process.argv.slice(2);
// Redraws its spinner ten times a second, as Claude Code does while it works, and echoes what is typed.
const FAKE = 'const E=String.fromCharCode;let n=0;setInterval(()=>{n+=17;process.stdout.write(E(27)+"[2K"+E(13)+E(10043)+" Working"+E(8230)+" ("+Math.floor(n/170)+"s "+E(183)+" "+E(8595)+" "+n+" tokens)")},100);process.stdin.on("data",d=>process.stdout.write("got "+d.length));setInterval(()=>{},1000)';
const dock = createDock({ port: 0, stateDir, projectsRoot, cwd: os.tmpdir(), command: process.execPath, args: ['-e', FAKE], writeRuntime: true, stopLog: false });
const { port } = await dock.start();
process.send({ t: 'ready', port, pageToken: dock.pageToken, hookToken: dock.hookToken, dockSession: dock.dockSession });

process.on('message', m => {
  if (m.t === 'sample') {
    for (let i = 0; i < 3; i++) globalThis.gc?.();
    const mem = process.memoryUsage();
    process.send({ t: 'sample', at: Date.now(), rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, external: mem.external, arrayBuffers: mem.arrayBuffers, buffers: dock.bufferStats(), tabs: [...dock.tabSessions.entries()] });
  } else if (m.t === 'snapshot') {
    globalThis.gc?.();
    const file = v8.writeHeapSnapshot(path.join(m.dir, `heap-${m.label}.heapsnapshot`));
    process.send({ t: 'snapshot', file });
  } else if (m.t === 'stop') {
    dock.close().finally(() => process.exit(0));
  }
});
