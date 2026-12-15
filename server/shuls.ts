import { z } from "zod";

const shulsSchema = z.array(z.object({
  name: z.string().trim().min(1),
  position: z.tuple([
    z.number().min(-90).max(90),
    z.number().min(-180).max(180),
  ]),
})).min(1);

export function readShuls(value: string | undefined) {
  if (!value) return;
  try {
    return shulsSchema.safeParse(JSON.parse(value)).data;
  } catch {
    return undefined;
  }
}
