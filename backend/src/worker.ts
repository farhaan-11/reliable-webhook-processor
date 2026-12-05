import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { WorkerService } from './services/worker.service.js';

async function bootstrap() {
  // standalone context = DI + services, no HTTP port
  const app = await NestFactory.createApplicationContext(AppModule);
  const worker = app.get(WorkerService);

  // docker stop sends SIGTERM, Ctrl+C sends SIGINT
  process.on('SIGTERM', () => worker.stop());
  process.on('SIGINT', () => worker.stop());

  await worker.start();   // returns once stop() flips the flag
  await app.close();
}

await bootstrap();
