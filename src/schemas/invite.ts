import { z } from "zod";

// Rules for creating an invite
export const createInviteSchema = z.object({
    email: z.string().trim().toLowerCase().email(),
    role: z.enum(["MANAGER", "STAFF"]),
});

// Rules for accepting an invite
export const acceptInviteSchema = z.object({
    token: z.string().min(1).max(200),
});