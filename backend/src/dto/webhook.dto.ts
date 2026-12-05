import { IsString, IsNotEmpty, IsOptional, IsObject, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

// I validate the nested "data" object inside the webhook body.
export class WebhookDataDto {
  @IsString()
  @IsNotEmpty()
  orderId!: string;

  @IsString()
  @IsNotEmpty()
  customerId!: string;

  // Optional on purpose; the PDF allows any string and defaults to "ok" when absent.
  @IsOptional()
  @IsString()
  simulate?: string;
}

// I validate the incoming POST /webhooks body.
export class WebhookDto {
  @IsString()
  @IsNotEmpty()
  eventId!: string;

  @IsString()
  @IsNotEmpty()
  type!: string;

  // @Type is required for @ValidateNested to actually run on the nested object.
  @IsObject()
  @ValidateNested()
  @Type(() => WebhookDataDto)
  data!: WebhookDataDto;
}
