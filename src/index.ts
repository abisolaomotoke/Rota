import "dotenv/config";
import express from "express";
import cors from "cors";
import { prisma } from "./lib/db.js";
import authRoutes from "./routes/auth.js";

const app = express();

app.use(cors());
app.use(express.json());
app.use("/auth", authRoutes);

// A test address. It asks the database a tiny question to check it is alive.
app.get("/health", async (_req, res) => {
    try {
        await prisma.$queryRaw`SELECT 1`;
        res.json({ status: "ok", database: "connected" });
    } catch {
        res.status(500).json({ status: "error", database: "not connected" });
    }
});

const port = Number(process.env.PORT) || 3000;

app.listen(port, () => {
    console.log(`Rota server running on port ${port}`);
});