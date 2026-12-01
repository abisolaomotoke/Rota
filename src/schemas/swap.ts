import { z } from "zod";

// Asking for a swap needs no extra details.
// The shift id comes from the web address.
export const createSwapSchema = z.object({});

// A manager's decision. When approving, the manager can name
// the colleague who takes the shift (assignTo).
export const decideSwapSchema = z.object({
    decision: z.enum(["APPROVED", "REJECTED"]),
    assignTo: z.string().min(1).optional(),
});