import { BadRequestException, Body, Controller, Post } from "@nestjs/common";
import { PUB_SUB_CHANNELS } from "./pub-sub.channels.js";
import {
  isPublishOrderCreatedDto,
  type PublishOrderCreatedDto,
} from "./publish-order-created.dto.js";
import { PubSubPublisherService } from "./pub-sub.publisher.service.js";

@Controller("pub-sub")
export class PubSubController {
  constructor(
    private readonly pubSubPublisherService: PubSubPublisherService,
  ) {}

  @Post("publish/order-created")
  async publishOrderCreated(@Body() body: unknown): Promise<{
    channel: typeof PUB_SUB_CHANNELS.ORDER_CREATED;
    message: string;
    subscribersCount: number;
  }> {
    if (!isPublishOrderCreatedDto(body)) {
      throw new BadRequestException("message must be a non-empty string");
    }

    const message: PublishOrderCreatedDto["message"] = body.message;
    const channel = PUB_SUB_CHANNELS.ORDER_CREATED;
    const subscribersCount = await this.pubSubPublisherService.publish(
      channel,
      message,
    );

    return { channel, message, subscribersCount };
  }
}
