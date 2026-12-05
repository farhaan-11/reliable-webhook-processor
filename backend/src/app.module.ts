import { Module } from '@nestjs/common';
import { DatabaseModule } from './db/database.module.js';
import { EventsController } from './controllers/events.controller.js';
import { EventsService } from './services/events.service.js';
import { HandlerService } from './services/handler.service.js';
import { WorkerService } from './services/worker.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [EventsController],
  providers: [EventsService, HandlerService, WorkerService],
})
export class AppModule {}
