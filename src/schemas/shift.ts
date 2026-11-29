import { z } from "zod";

// Rules for creating a shift
export const createShiftSchema = z
    .object({
        startsAt: z.coerce.date(),
        endsAt: z.coerce.date(),
        assignedTo: z.string().min(1).optional(),
    })
    .refine((data) => data.endsAt > data.startsAt, {
        message: "End time must be after start time",
    });