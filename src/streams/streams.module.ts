import { Module } from "@nestjs/common";
import { PaymentsModule } from "../payments/payments.module.js";
import { RedisModule } from "../redis/redis.module.js";
import { StreamsConsumerService } from "./streams.consumer.service.js";
import { OutboxPublisherService } from "./outbox-publisher.service.js";

@Module({
  imports: [PaymentsModule, RedisModule],
  providers: [StreamsConsumerService, OutboxPublisherService],
  exports: [StreamsConsumerService, OutboxPublisherService],
})
export class StreamsModule {}
