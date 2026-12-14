import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { MongooseModule } from "@nestjs/mongoose";
import { AppController } from "./app.controller.js";
import { AppService } from "./app.service.js";
import { PaymentsModule } from "./payments/payments.module.js";
import { ProductsModule } from "./products/products.module.js";
import { PubSubModule } from "./pub-sub/pub-sub.module.js";
import { RateLimitingModule } from "./rate-limiting/rate-limiting.module.js";
import { StreamsModule } from "./streams/streams.module.js";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        uri: configService.getOrThrow<string>("MONGODB_URI"),
      }),
    }),
    ProductsModule,
    PubSubModule,
    RateLimitingModule,
    StreamsModule,
    PaymentsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
