import { Module } from '@nestjs/common';
import { DatabaseModule } from './db/database.module.js';
import { EventsController } from './controllers/events.controller.js';
import { EventsService } from './services/events.service.js';

@Module({
  imports: [DatabaseModule],
  controllers: [EventsController],
  providers: [EventsService],
})
export class AppModule {}
