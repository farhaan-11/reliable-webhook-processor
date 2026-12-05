import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class WorkerService {
  private readonly log = new Logger('Worker');
  private readonly workerId = process.env.WORKER_ID ?? 'worker-unknown';
  private readonly pollMs = Number(process.env.POLL_INTERVAL_MS ?? 1000);
  private running = false;

  // runs the poll loop until stop() flips the flag.
  async start(): Promise<void> {
    this.running = true;
    this.log.log(`${this.workerId} started, polling every ${this.pollMs}ms`);

    while (this.running) {
      // Part 3 me claim + handler call aayega, abhi khali
      await new Promise((r) => setTimeout(r, this.pollMs));
    }

    this.log.log(`${this.workerId} stopped`);
  }

  stop(): void {
    this.running = false;
  }
}
