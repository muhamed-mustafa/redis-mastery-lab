import { Module } from "@nestjs/common";
import { RedisModule } from "../redis/redis.module.js";
import { PubSubController } from "./pub-sub.controller.js";
import { PubSubPublisherService } from "./pub-sub.publisher.service.js";
import { PubSubService } from "./pub-sub.service.js";

@Module({
  imports: [RedisModule],
  controllers: [PubSubController],
  providers: [PubSubService, PubSubPublisherService],
  exports: [PubSubService, PubSubPublisherService],
})
export class PubSubModule {}
