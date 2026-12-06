import { IsInt, IsOptional, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';

// I validate the query params on GET /events.
// Both fields are optional; defaults kick in when the caller leaves them off.
export class ListEventsDto {
  // @Type converts the "1" string from the URL into a real number before validation runs.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  // I cap limit at 100 so a careless ?limit=99999 can't blow up the DB.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}
