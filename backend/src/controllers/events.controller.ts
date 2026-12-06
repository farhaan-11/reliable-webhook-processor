import { Controller, Post, Get, Body, Query, HttpCode, Logger } from '@nestjs/common';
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
}
