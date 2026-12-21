import { z } from "zod";

export const shulNamesPath = "private/shulNames";
export const shulPosition = z.tuple([
  z.number().min(-90).max(90),
  z.number().min(-180).max(180),
]);
export const shulName = z.string().trim().min(1).max(120)
  .regex(/^[^\r\n]+(?:\n[^\r\n]+)?$/)
  .transform(name => name.split("\n").map(line => line.trim()).join("\n"));
export const shulsSchema = z.array(z.object({
  name: z.string().trim().min(1),
  position: shulPosition,
}));
