import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import type { RedisClientType } from "redis";
import { PaymentEventProcessor } from "../payments/payment-event-processor.service.js";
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

  constructor(
    private readonly redisService: RedisService,
    private readonly paymentEventProcessor: PaymentEventProcessor,
  ) {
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
          await this.processAndAcknowledge(message, false);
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
          await this.processAndAcknowledge(message, true);
        }
      }

      nextId = result.nextId;
    } while (nextId !== RECOVERY_START_ID);
  }

  private async processAndAcknowledge(
    message: { id: string; message: Record<string, string> },
    recovered: boolean,
  ): Promise<void> {
    let result: "processed" | "duplicate";

    try {
      const event = parsePaymentEvent(message.message);
      result = await this.paymentEventProcessor.process(event);
    } catch (error) {
      console.error(
        "Payment event failed; leaving message unacknowledged:",
        message.id,
        error,
      );
      return;
    }

    try {
      await this.consumer.xAck(STREAM_NAME, CONSUMER_GROUP, message.id);
    } catch (error) {
      console.error("Could not acknowledge payment event:", message.id, error);
      return;
    }

    if (result === "processed") {
      console.log(
        recovered ? "Processed recovered payment event:" : "Processed payment event:",
        message.id,
      );
      return;
    }

    console.log(
      recovered
        ? "Acknowledged recovered duplicate payment event:"
        : "Acknowledged duplicate payment event:",
      message.id,
    );
  }
}

function parsePaymentEvent(fields: Record<string, string>): unknown {
  if (typeof fields !== "object" || fields === null) {
    throw new Error("Payment event fields must be an object.");
  }

  const { eventId, eventType, aggregateId, payload: serializedPayload } = fields;
  if (
    typeof eventId !== "string" ||
    eventId.trim() === "" ||
    typeof eventType !== "string" ||
    eventType.trim() === "" ||
    typeof aggregateId !== "string" ||
    aggregateId.trim() === "" ||
    typeof serializedPayload !== "string" ||
    serializedPayload.trim() === ""
  ) {
    throw new Error("Payment event is missing required Redis fields.");
  }

  let payload: unknown;
  try {
    payload = JSON.parse(serializedPayload);
  } catch (error) {
    throw new Error("Payment event payload must be valid JSON.", {
      cause: error,
    });
  }

  return { eventId, eventType, aggregateId, payload };
}
