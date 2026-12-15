import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  Post,
} from "@nestjs/common";
import {
  isCreatePaymentDto,
  type CreatePaymentDto,
} from "./dto/create-payment.dto.js";
import { PaymentsService } from "./payments.service.js";
import type { PaymentDocument } from "./schemas/payment.schema.js";

@Controller("payments")
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post()
  async createPayment(
    @Body() body: unknown,
    @Headers("idempotency-key") idempotencyKey?: string,
  ): Promise<PaymentDocument> {
    if (!isCreatePaymentDto(body)) {
      throw new BadRequestException(
        "amount must be a number greater than zero",
      );
    }

    if (!idempotencyKey || idempotencyKey.trim().length === 0) {
      throw new BadRequestException("Idempotency-Key header is required");
    }

    const amount: CreatePaymentDto["amount"] = body.amount;
    return this.paymentsService.createPayment(amount, idempotencyKey);
  }
}
