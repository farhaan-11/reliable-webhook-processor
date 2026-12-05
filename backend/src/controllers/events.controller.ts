import { Controller, Post, Body, HttpCode, Logger } from '@nestjs/common';
import { EventsService } from '../services/events.service.js';
import { WebhookDto } from '../dto/webhook.dto.js';

@Controller('webhooks')
export class EventsController {
  private readonly logger = new Logger(EventsController.name);

  constructor(private readonly events: EventsService) {}

  // I save the event, log whether it was new or a duplicate, and always answer 202.
  @Post()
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
}
