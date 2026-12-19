import "dotenv/config";
import express from "express";
import cors from "cors";
import { prisma } from "./lib/db.js";
import authRoutes from "./routes/auth.js";
import passwordResetRoutes from "./routes/passwordReset.js";
import magicLinkRoutes from "./routes/magicLink.js";
import { requireAuth, type AuthedRequest } from "./middleware/auth.js";
import { restrictedGuard } from "./middleware/restricted.js";
import { trackWrites } from "./lib/dbRouter.js";
import { requestLog } from "./middleware/requestLog.js";
import teamRoutes from "./routes/teams.js";
import shiftRoutes from "./routes/shifts.js";
import swapRoutes from "./routes/swaps.js";
import mySwapRoutes from "./routes/mySwaps.js";
import inviteRoutes from "./routes/invites.js";
import billingRoutes from "./routes/billing.js";
import planChangeRoutes from "./routes/planChange.js";
import renewRoutes from "./routes/renew.js";
import webhookRoutes from "./routes/webhooks.js";
import feedRoutes from "./routes/feed.js";
import settingsRoutes from "./routes/settings.js";
import deviceRoutes from "./routes/devices.js";
import { startNotificationWorker } from "./workers/notifications.js";
import { startPaymentWorker } from "./workers/payments.js";
import { startRenewalWorker } from "./workers/renewals.js";
startNotificationWorker();

const app = express();
app.use(requestLog);

app.use(cors());
app.use(express.json());
app.use(trackWrites);

// Open to everyone, no login. It must stay ABOVE every route that needs a login,
// because Express reads routes in order and a login check would stop it.
app.get("/health", async (_req, res) => {
    try {
        await prisma.$queryRaw`SELECT 1`;
        res.json({ status: "ok", database: "connected" });
    } catch {
        res.status(500).json({ status: "error", database: "not connected" });
    }
});
app.use("/auth", authRoutes);
app.use("/auth", passwordResetRoutes);
app.use("/auth", magicLinkRoutes);
app.use("/teams", teamRoutes);
app.use("/teams/:teamId/shifts", restrictedGuard);
app.use("/teams/:teamId/swap-requests", restrictedGuard);
app.use("/teams/:teamId/invites", restrictedGuard);
app.use("/teams/:teamId/shifts", shiftRoutes);
app.use("/teams/:teamId", swapRoutes);
app.use("/teams/:teamId", mySwapRoutes);
app.use("/", inviteRoutes);
app.use("/", billingRoutes);
app.use("/", planChangeRoutes);
app.use("/", renewRoutes);
app.use("/", webhookRoutes);
app.use("/", feedRoutes);
app.use("/", settingsRoutes);
app.use("/", deviceRoutes);
app.get("/me", requireAuth, (req: AuthedRequest, res) => {
    res.json({ userId: req.userId });
});


const port = Number(process.env.PORT) || 3000;

app.listen(port, () => {
    console.log(`Rota server running on port ${port}`);
});
startPaymentWorker();
startRenewalWorker();