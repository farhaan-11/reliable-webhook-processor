import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // I validate every incoming body against the DTO decorators.
  // whitelist strips unknown fields; transform turns plain JSON into the DTO class
  // so @ValidateNested on the nested data object actually runs.
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    transform: true,
  }));

  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
