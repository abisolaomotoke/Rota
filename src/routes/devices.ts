import { Router } from "express";
import type { Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/db.js";
import { requireAuth, type AuthedRequest } from "../middleware/auth.js";

const router = Router();

router.use(requireAuth);

// Expo push tokens look like ExponentPushToken[xxxx] or ExpoPushToken[xxxx]
const expoTokenPattern = /^Expo(nent)?PushToken\[[^\]]+\]$/;

const registerBody = z
    .object({
        deviceId: z.string().min(1).max(100),
        pushToken: z.string().max(200).regex(expoTokenPattern),
        platform: z.enum(["android", "ios"]),
    })
    .strict();

const deviceParams = z.object({
    deviceId: z.string().min(1).max(100),
});

// Save a phone's push token after login. If this phone is already saved, update it.
router.post("/devices", async (req: AuthedRequest, res: Response) => {
    const parsed = registerBody.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ error: "Invalid details" });
    }
    const { deviceId, pushToken, platform } = parsed.data;
    const userId = req.userId!;

    // One token belongs to one phone. If another user held it, remove that row
    // first, so the old user stops getting this phone's notifications.
    // The same transaction keeps the remove and the save together.
    const device = await prisma.$transaction(async (tx) => {
        await tx.deviceToken.deleteMany({
            where: {
                pushToken,
                NOT: { userId, deviceId },
            },
        });

        return tx.deviceToken.upsert({
            where: { userId_deviceId: { userId, deviceId } },
            update: { pushToken, platform, lastSeenAt: new Date() },
            create: { userId, deviceId, pushToken, platform },
        });
    });

    res.status(201).json({
        id: device.id,
        deviceId: device.deviceId,
        platform: device.platform,
    });
});

// Remove a phone's token when the user logs out on that phone.
router.delete("/devices/:deviceId", async (req: AuthedRequest, res: Response) => {
    const parsed = deviceParams.safeParse(req.params);
    if (!parsed.success) {
        return res.status(400).json({ error: "Invalid details" });
    }

    // deleteMany never crashes if the row is missing, so logging out twice is safe.
    // The userId filter means you can only delete your own devices.
    await prisma.deviceToken.deleteMany({
        where: { userId: req.userId!, deviceId: parsed.data.deviceId },
    });

    res.status(204).send();
});

export default router;