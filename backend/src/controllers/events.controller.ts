import {
  Controller,
  Post,
  Get,
  Body,
  Query,
  Param,
  HttpCode,
  Logger,
} from '@nestjs/common';
import { EventsService } from '../services/events.service.js';
import { WebhookDto } from '../dto/webhook.dto.js';
import { ListEventsDto } from '../dto/list-events.dto.js';

// I handle both webhook ingestion and the ops-page reads.
// The controller has no prefix; each method carries its own route so /webhooks and /events stay independent.
@Controller()
export class EventsController {
  private readonly logger = new Logger(EventsController.name);

  constructor(private readonly events: EventsService) {}

  // I save the event, log whether it was new or a duplicate, and always answer 202.
  @Post('webhooks')
  @HttpCode(202)
  async receive(@Body() body: WebhookDto) {
    const isNew = await this.events.save(body);

    if (isNew) {
      this.logger.log(`new event ${body.eventId}`);
    } else {
      this.logger.log(`duplicate ${body.eventId}, ignored`);
    }

    return { status: 'accepted' };
  }

  // I return one page of events for the ops UI, newest first, with a total for pagination.
  @Get('events')
  async list(@Query() query: ListEventsDto) {
    return this.events.list(query);
  }

  // I return the attempt history for one event. 404 when the event does not exist.
  @Get('events/:eventId/attempts')
  async attempts(@Param('eventId') eventId: string) {
    return this.events.listAttempts(eventId);
  }

  // I reset a permanently_failed event back to pending for the workers to pick up.
  // 404 if missing, 409 if the event is in any other state.
  @Post('events/:eventId/retry')
  @HttpCode(200)
  async retry(@Param('eventId') eventId: string) {
    await this.events.retry(eventId);
    this.logger.log(`manual retry queued for ${eventId}`);
    return { status: 'retry_queued' };
  }
}
