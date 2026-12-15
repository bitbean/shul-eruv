import { z } from "zod";

export const shulNamesPath = "private/shulNames";
export const shulPosition = z.tuple([
  z.number().min(-90).max(90),
  z.number().min(-180).max(180),
]);
export const shulName = z.string().trim().min(1).max(120)
  .regex(/^[^\r\n]+(?:\n[^\r\n]+)?$/)
  .transform(name => name.split("\n").map(line => line.trim()).join("\n"));
const shulsSchema = z.array(z.object({
  name: z.string().trim().min(1),
  position: shulPosition,
})).min(1);

export function readShuls(value: string | undefined, names: Record<string, string> = {}) {
  if (!value) return;
  try {
    const items = shulsSchema.parse(JSON.parse(value));
    // Coordinates identify a pin even if the configured list is reordered.
    return items.map(item => ({ ...item, name: names[item.position.join(",")] ?? item.name }));
  } catch {
    return undefined;
  }
}
