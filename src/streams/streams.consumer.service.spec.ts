import { afterEach, describe, expect, it, vi } from "vitest";
import { RedisService } from "../redis/redis.service.js";
import { StreamsConsumerService } from "./streams.consumer.service.js";

describe("StreamsConsumerService pending recovery", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("follows XAUTOCLAIM cursors and logs recovered messages", async () => {
    const redisService = new RedisService();
    const service = new StreamsConsumerService(redisService);
    const xAutoClaim = vi
      .spyOn(service["consumer"], "xAutoClaim")
      .mockResolvedValueOnce({
        nextId: "5-0",
        messages: [
          { id: "1-0", message: new Map([["paymentId", "p-test"]]) },
        ],
        deletedMessages: [],
      })
      .mockResolvedValueOnce({
        nextId: "0-0",
        messages: [],
        deletedMessages: [],
      });
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await service["recoverPendingMessages"]();

    expect(xAutoClaim).toHaveBeenNthCalledWith(
      1,
      "payments:events",
      "payment-workers",
      "worker-1",
      60_000,
      "0-0",
      { COUNT: 10 },
    );
    expect(xAutoClaim).toHaveBeenNthCalledWith(
      2,
      "payments:events",
      "payment-workers",
      "worker-1",
      60_000,
      "5-0",
      { COUNT: 10 },
    );
    expect(log).toHaveBeenCalledWith(
      "Recovered pending payment event:",
      "1-0",
      new Map([["paymentId", "p-test"]]),
    );

    await service.onModuleDestroy();
    await redisService.onModuleDestroy();
  });
});
