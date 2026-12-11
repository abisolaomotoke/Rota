import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { requireAuth } from "../middleware/auth.js";

type AuthedRequest = Request & { userId?: string };

const router = Router();

router.use(requireAuth);

function isRealTimeZone(value: string) {
    try {
        new Intl.DateTimeFormat("en", { timeZone: value });
        return true;
    } catch {
        return false;
    }
}

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const settingsBody = z
    .object({
        timeZone: z.string().max(64).refine(isRealTimeZone).optional(),
        quietStart: hhmm.optional(),
        quietEnd: hhmm.optional(),
        notifyShiftChanges: z.boolean().optional(),
        notifySwaps: z.boolean().optional(),
        notifyBilling: z.boolean().optional(),
        language: z.enum(["en", "fr", "yo", "ha", "ig"]).optional(),
        theme: z.enum(["system", "light", "dark"]).optional(),
    })
    .strict()
    .refine((body) => Object.keys(body).length > 0);

// Load the settings. A new user gets the default row created here.
router.get("/settings", async (req: AuthedRequest, res: Response) => {
    const settings = await prisma.userSettings.upsert({
        where: { userId: req.userId! },
        update: {},
        create: { userId: req.userId! },
    });
    res.json(settings);
});

// Change settings. The server sets the time, never the phone.
router.patch("/settings", async (req: AuthedRequest, res: Response) => {
    const parsed = settingsBody.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Invalid details" });
    }
    const b = parsed.data;
    const now = new Date();

    const data = {
        ...(b.timeZone !== undefined && { timeZone: b.timeZone, timeZoneUpdatedAt: now }),
        ...((b.quietStart !== undefined || b.quietEnd !== undefined) && {
            ...(b.quietStart !== undefined && { quietStart: b.quietStart }),
            ...(b.quietEnd !== undefined && { quietEnd: b.quietEnd }),
            quietHoursUpdatedAt: now,
        }),
        ...((b.notifyShiftChanges !== undefined ||
            b.notifySwaps !== undefined ||
            b.notifyBilling !== undefined) && {
            ...(b.notifyShiftChanges !== undefined && { notifyShiftChanges: b.notifyShiftChanges }),
            ...(b.notifySwaps !== undefined && { notifySwaps: b.notifySwaps }),
            ...(b.notifyBilling !== undefined && { notifyBilling: b.notifyBilling }),
            notificationsUpdatedAt: now,
        }),
        ...(b.language !== undefined && { language: b.language, languageUpdatedAt: now }),
        ...(b.theme !== undefined && { theme: b.theme, themeUpdatedAt: now }),
    };

    const settings = await prisma.userSettings.upsert({
        where: { userId: req.userId! },
        update: data,
        create: { userId: req.userId!, ...data },
    });
    res.json(settings);
});

export default router;