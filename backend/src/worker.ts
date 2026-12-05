// I am the worker entry point. Phase 3 me iska real polling loop aayega.
// Abhi stub hai — bas container alive rakhta hai smoke test ke liye.

const workerId = process.env.WORKER_ID ?? 'worker-unknown';

console.log(`[${workerId}] worker started, waiting for Phase 3 implementation`);

// I keep the process alive so Docker doesn't restart it in a loop.
setInterval(() => {
  console.log(`[${workerId}] still alive`);
}, 30000);
