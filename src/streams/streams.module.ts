import { Module } from "@nestjs/common";
import { RedisModule } from "../redis/redis.module.js";
import { StreamsConsumerService } from "./streams.consumer.service.js";

@Module({
  imports: [RedisModule],
  providers: [StreamsConsumerService],
  exports: [StreamsConsumerService],
})
export class StreamsModule {}
