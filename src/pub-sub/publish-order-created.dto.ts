export class PublishOrderCreatedDto {
  message!: string;
}

export function isPublishOrderCreatedDto(
  value: unknown,
): value is PublishOrderCreatedDto {
  return (
    typeof value === "object" &&
    value !== null &&
    "message" in value &&
    typeof value.message === "string" &&
    value.message.trim().length > 0
  );
}
