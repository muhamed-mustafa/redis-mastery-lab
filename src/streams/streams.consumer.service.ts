import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import type { RedisClientType } from "redis";
import { RedisService } from "../redis/redis.service.js";

const STREAM_NAME = "payments:events";
const CONSUMER_GROUP = "payment-workers";
const CONSUMER_NAME = "worker-1";
const READ_COUNT = 10;
const READ_BLOCK_MS = 5_000;
const RECOVERY_MIN_IDLE_MS = 60_000;
const RECOVERY_COUNT = 10;
const RECOVERY_START_ID = "0-0";

@Injectable()
export class StreamsConsumerService implements OnModuleInit, OnModuleDestroy {
  private readonly consumer: RedisClientType;
  private isStopping = false;
  private worker: Promise<void> | undefined;

  constructor(private readonly redisService: RedisService) {
    this.consumer = this.redisService.getClient().duplicate();
  }

  async onModuleInit(): Promise<void> {
    this.consumer.on("error", (error: Error) => {
      console.error("Redis Streams Consumer Error:", error);
    });

    await this.consumer.connect();

    try {
      await this.consumer.xGroupCreate(STREAM_NAME, CONSUMER_GROUP, "0", {
        MKSTREAM: true,
      });
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("BUSYGROUP")) {
        throw error;
      }
    }

    this.worker = this.consume().catch((error: unknown) => {
      console.error("Redis Streams Consumer Error:", error);
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.isStopping = true;

    await this.worker;

    if (this.consumer.isOpen) {
      await this.consumer.quit();
    }
  }

  private async consume(): Promise<void> {
    while (!this.isStopping) {
      await this.recoverPendingMessages();

      if (this.isStopping) {
        break;
      }

      const streams = await this.consumer.xReadGroup(
        CONSUMER_GROUP,
        CONSUMER_NAME,
        { key: STREAM_NAME, id: ">" },
        { COUNT: READ_COUNT, BLOCK: READ_BLOCK_MS },
      );

      if (!streams) {
        continue;
      }

      for (const stream of streams) {
        for (const message of stream.messages) {
          console.log("Received payment event:", message.id, message.message);
        }
      }
    }
  }

  private async recoverPendingMessages(): Promise<void> {
    let nextId = RECOVERY_START_ID;

    do {
      const result = await this.consumer.xAutoClaim(
        STREAM_NAME,
        CONSUMER_GROUP,
        CONSUMER_NAME,
        RECOVERY_MIN_IDLE_MS,
        nextId,
        { COUNT: RECOVERY_COUNT },
      );

      for (const message of result.messages) {
        if (message) {
          console.log(
            "Recovered pending payment event:",
            message.id,
            message.message,
          );
        }
      }

      nextId = result.nextId;
    } while (nextId !== RECOVERY_START_ID);
  }
}
