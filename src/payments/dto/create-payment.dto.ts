export class CreatePaymentDto {
  amount!: number;
}

export function isCreatePaymentDto(value: unknown): value is CreatePaymentDto {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    Object.keys(candidate).every((key) => key === "amount") &&
    typeof candidate.amount === "number" &&
    Number.isFinite(candidate.amount) &&
    candidate.amount > 0
  );
}
