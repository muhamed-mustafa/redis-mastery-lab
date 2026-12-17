import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import { RedisService } from "../redis/redis.service.js";
import {
  OutboxEvent,
  OutboxEventDocument,
  OutboxEventStatus,
} from "../payments/schemas/outbox-event.schema.js";

const STREAM_NAME = "payments:events";
const BATCH_SIZE = 10;

@Injectable()
export class OutboxPublisherService {
  constructor(
    @InjectModel(OutboxEvent.name)
    private readonly outboxEventModel: Model<OutboxEventDocument>,
    private readonly redisService: RedisService,
  ) {}

  async publishPending(): Promise<number> {
    const events = await this.outboxEventModel
      .find({ status: OutboxEventStatus.Pending })
      .sort({ createdAt: 1 })
      .limit(BATCH_SIZE)
      .exec();

    let publishedCount = 0;

    for (const event of events) {
      try {
        await this.redisService.getClient().xAdd(STREAM_NAME, "*", {
          eventId: event.eventId,
          eventType: event.eventType,
          aggregateId: event.aggregateId,
          payload: JSON.stringify(event.payload),
        });

        const result = await this.outboxEventModel
          .updateOne(
            { _id: event._id, status: OutboxEventStatus.Pending },
            {
              $set: {
                status: OutboxEventStatus.Published,
                publishedAt: new Date(),
              },
            },
          )
          .exec();

        publishedCount += result.modifiedCount;
      } catch (error) {
        console.error("Failed to publish outbox event:", event.eventId, error);
      }
    }

    return publishedCount;
  }
}
